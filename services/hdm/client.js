const net = require("net");
const {
    OP_CODES,
    RESPONSE_HEADER_LEN,
    getErrorInfo,
    encodeRequestFrame,
    parseResponseHeader,
} = require("./protocol");
const {
    derivePasswordKey,
    encrypt3DesEcb,
    decrypt3DesEcb,
} = require("./crypto");

class HdmError extends Error {
    constructor(code, message, options = {}) {
        const info = getErrorInfo(code);
        super(message || info.messageHy);
        this.name = "HdmError";
        this.code = code;
        this.messageHy = info.messageHy;
        this.disconnectRequired = info.disconnectRequired;
        this.cause = options.cause;
    }
}

function redactObject(obj) {
    if (!obj || typeof obj !== "object") return obj;
    const clone = Array.isArray(obj) ? [...obj] : { ...obj };
    for (const k of ["password", "pin", "key"]) {
        if (k in clone) clone[k] = "[REDACTED]";
    }
    return clone;
}

class HdmClient {
    /**
     * @param {object} [options]
     */
    constructor(options = {}) {
        this.enabled =
            options.enabled !== undefined
                ? Boolean(options.enabled)
                : process.env.HDM_ENABLED === "true";
        this.host = options.host || process.env.HDM_HOST || "127.0.0.1";
        this.port = Number(options.port || process.env.HDM_PORT || 10240);
        this.password =
            options.password !== undefined
                ? options.password
                : process.env.HDM_PASSWORD || "";
        this.cashierId = Number(
            options.cashierId !== undefined
                ? options.cashierId
                : process.env.HDM_CASHIER_ID || 1
        );
        this.cashierPin =
            options.cashierPin !== undefined
                ? String(options.cashierPin)
                : String(process.env.HDM_CASHIER_PIN || "");
        this.printMode = options.printMode || process.env.HDM_PRINT_MODE || "P";
        this.timeoutMs = Number(options.timeoutMs || process.env.HDM_TIMEOUT_MS || 60000);
        this.onLog = typeof options.onLog === "function" ? options.onLog : null;

        this.sessionKey = null; // Buffer(24)
        this.seq = 0;
        this.lastConnectedAt = null;
        this._queue = Promise.resolve();
    }

    _enqueue(fn) {
        const run = this._queue.then(fn, fn);
        this._queue = run.catch(() => {});
        return run;
    }

    _resetSession() {
        this.sessionKey = null;
        this.seq = 0;
    }

    async _emitLog(entry) {
        if (!this.onLog) return;
        try {
            await this.onLog(entry);
        } catch {
            // Never fail an HDM operation because of audit logging
        }
    }

    /**
     * Send a single framed & encrypted request over TCP and parse the response.
     * @param {number} opCode
     * @param {object} bodyObj
     * @param {Buffer} key24
     * @param {string|null} [orderId=null]
     * @returns {Promise<{ statusCode: number, appVersion: string, body: any }>}
     */
    _sendRaw(opCode, bodyObj, key24, orderId = null, onProgress = null) {
        const startedAt = Date.now();
        const emitProgress = (step, status, detail = null) => {
            if (typeof onProgress === "function") {
                try { onProgress({ step, status, detail }); } catch {}
            }
        };
        const hasCardTerminal =
            opCode === OP_CODES.PRINT_RECEIPT &&
            bodyObj &&
            Number(bodyObj.paidAmountCard || 0) > 0 &&
            bodyObj.useExtPOS === false;

        const effectiveTimeoutMs = hasCardTerminal
            ? Math.max(this.timeoutMs, 120000)
            : [OP_CODES.PRINT_RECEIPT, OP_CODES.PRINT_RETURN, OP_CODES.PRINT_REPORT].includes(opCode)
                ? Math.max(this.timeoutMs, 60000)
                : this.timeoutMs;

        return new Promise((resolve, reject) => {
            const plainBuf = Buffer.from(JSON.stringify(bodyObj || {}), "utf8");
            const encPayload = encrypt3DesEcb(plainBuf, key24);
            const frame = encodeRequestFrame(opCode, encPayload);

            emitProgress("hdm_connect", "active");
            const socket = net.createConnection({ host: this.host, port: this.port });
            let settled = false;
            let rxBuffer = Buffer.alloc(0);

            const finish = (err, result) => {
                if (settled) return;
                settled = true;
                socket.destroy();
                const durationMs = Date.now() - startedAt;

                this._emitLog({
                    orderId,
                    opCode,
                    seq: bodyObj && bodyObj.seq !== undefined ? bodyObj.seq : null,
                    statusCode: err ? err.code || null : result.statusCode,
                    requestSummary: redactObject(bodyObj),
                    responseSummary: result && result.body ? redactObject(result.body) : null,
                    errorMessage: err ? err.message : null,
                    durationMs,
                });

                if (err) reject(err);
                else resolve(result);
            };

            socket.setTimeout(effectiveTimeoutMs);

            socket.on("connect", () => {
                emitProgress("hdm_connect", "done");
                emitProgress("hdm_send", "active");
                socket.write(frame, () => {
                    emitProgress("hdm_send", "done");
                    if (hasCardTerminal) {
                        emitProgress("hdm_card", "active");
                    } else if (opCode === OP_CODES.PRINT_RECEIPT) {
                        emitProgress("hdm_response", "active");
                    }
                });
            });

            socket.on("data", chunk => {
                rxBuffer = Buffer.concat([rxBuffer, chunk]);
                if (rxBuffer.length < RESPONSE_HEADER_LEN) return;

                let header;
                try {
                    header = parseResponseHeader(rxBuffer.subarray(0, RESPONSE_HEADER_LEN));
                } catch (e) {
                    return finish(e);
                }

                const totalLen = RESPONSE_HEADER_LEN + header.payloadLength;
                if (rxBuffer.length < totalLen) return;

                if (hasCardTerminal) {
                    emitProgress("hdm_card", header.statusCode === 200 ? "done" : "error");
                }
                if (opCode === OP_CODES.PRINT_RECEIPT) {
                    emitProgress("hdm_response", "active");
                }

                const encResp = rxBuffer.subarray(RESPONSE_HEADER_LEN, totalLen);
                let respBody = null;
                if (encResp.length > 0) {
                    try {
                        const decStr = decrypt3DesEcb(encResp, key24).toString("utf8").trim();
                        respBody = decStr ? JSON.parse(decStr) : null;
                    } catch (e) {
                        return finish(new Error(`Failed to decrypt/parse HDM response: ${e.message}`));
                    }
                }

                if (header.statusCode !== 200) {
                    if (opCode === OP_CODES.PRINT_RECEIPT) {
                        emitProgress("hdm_response", "error");
                    }
                    return finish(new HdmError(header.statusCode));
                }

                this.lastConnectedAt = new Date().toISOString();
                if (opCode === OP_CODES.PRINT_RECEIPT) {
                    emitProgress("hdm_response", "done");
                }
                finish(null, {
                    statusCode: header.statusCode,
                    appVersion: header.appVersion,
                    body: respBody,
                });
            });

            socket.on("timeout", () => {
                emitProgress(hasCardTerminal ? "hdm_card" : "hdm_response", "error");
                finish(new Error(`HDM TCP timeout after ${effectiveTimeoutMs}ms`));
            });

            socket.on("error", err => {
                emitProgress("hdm_connect", "error");
                finish(new Error(`HDM TCP error (${this.host}:${this.port}): ${err.message}`));
            });

            socket.on("close", hadError => {
                if (!settled && !hadError) {
                    finish(new Error("HDM TCP connection closed before full response"));
                }
            });
        });
    }

    async _loginInternal(cashierId = this.cashierId, pin = this.cashierPin) {
        const key1 = derivePasswordKey(this.password);
        const res = await this._sendRaw(
            OP_CODES.LOGIN,
            {
                password: this.password,
                cashier: Number(cashierId),
                pin: String(pin),
            },
            key1
        );
        if (!res.body || !res.body.key) {
            throw new Error("HDM login response missing session key");
        }
        this.sessionKey = Buffer.from(res.body.key, "base64");
        if (this.sessionKey.length !== 24) {
            this._resetSession();
            throw new Error("HDM login returned invalid session key length");
        }
        this.seq = 0;
        this.cashierId = Number(cashierId);
        this.cashierPin = String(pin);
        return res.body;
    }

    async _ensureSession() {
        if (!this.sessionKey) {
            await this._loginInternal();
        }
    }

    async _sendAuthenticatedInternal(opCode, payload = {}, options = {}) {
        const allowSyncRetry = options.allowSyncRetry !== false;
        const orderId = options.orderId || null;
        const onProgress = options.onProgress || null;

        await this._ensureSession();
        this.seq += 1;
        const body = { ...payload, seq: this.seq };

        try {
            return await this._sendRaw(opCode, body, this.sessionKey, orderId, onProgress);
        } catch (err) {
            if (err instanceof HdmError) {
                if (err.disconnectRequired) {
                    this._resetSession();
                }
                // Error 155: HDM requires sync. Re-login, run Op 14 (SYNC), and retry once.
                if (err.code === 155 && allowSyncRetry && opCode !== OP_CODES.SYNC) {
                    await this._loginInternal();
                    this.seq += 1;
                    await this._sendRaw(OP_CODES.SYNC, { seq: this.seq }, this.sessionKey, orderId);
                    this.seq += 1;
                    return await this._sendRaw(
                        opCode,
                        { ...payload, seq: this.seq },
                        this.sessionKey,
                        orderId,
                        onProgress
                    );
                }
            } else {
                // Network error: session state on device may be stale
                this._resetSession();
            }
            throw err;
        }
    }

    updateConfig(cfg = {}) {
        let shouldReset = false;
        if (cfg.enabled !== undefined) this.enabled = Boolean(cfg.enabled);
        if (cfg.host && cfg.host !== this.host) {
            this.host = String(cfg.host).trim();
            shouldReset = true;
        }
        if (cfg.port !== undefined && Number(cfg.port) !== this.port) {
            this.port = Number(cfg.port);
            shouldReset = true;
        }
        if (cfg.password !== undefined && cfg.password !== "" && cfg.password !== this.password) {
            this.password = String(cfg.password);
            shouldReset = true;
        }
        if (cfg.cashierId !== undefined && Number(cfg.cashierId) !== this.cashierId) {
            this.cashierId = Number(cfg.cashierId);
            shouldReset = true;
        }
        if (cfg.cashierPin !== undefined && cfg.cashierPin !== "" && String(cfg.cashierPin) !== this.cashierPin) {
            this.cashierPin = String(cfg.cashierPin);
            shouldReset = true;
        }
        if (cfg.printMode) this.printMode = String(cfg.printMode).toUpperCase();
        if (cfg.timeoutMs !== undefined) this.timeoutMs = Number(cfg.timeoutMs);

        if (shouldReset) {
            this._resetSession();
        }
    }

    getStatus() {
        return {
            enabled: this.enabled,
            host: this.host,
            port: this.port,
            printMode: this.printMode,
            cashierId: this.cashierId,
            sessionActive: Boolean(this.sessionKey),
            seq: this.seq,
            lastConnectedAt: this.lastConnectedAt,
        };
    }

    getOperatorsAndDeps() {
        return this._enqueue(async () => {
            const key1 = derivePasswordKey(this.password);
            const res = await this._sendRaw(
                OP_CODES.GET_OPERATORS_AND_DEPS,
                { password: this.password },
                key1
            );
            return res.body;
        });
    }

    login(cashierId = this.cashierId, pin = this.cashierPin) {
        return this._enqueue(() => this._loginInternal(cashierId, pin));
    }

    logout() {
        return this._enqueue(async () => {
            if (!this.sessionKey) return { ok: true };
            try {
                await this._sendAuthenticatedInternal(OP_CODES.LOGOUT, {}, { allowSyncRetry: false });
            } finally {
                this._resetSession();
            }
            return { ok: true };
        });
    }

    printReceipt(payload, orderId = null, options = {}) {
        return this._enqueue(async () => {
            const res = await this._sendAuthenticatedInternal(OP_CODES.PRINT_RECEIPT, payload, {
                orderId,
                onProgress: options.onProgress || null,
            });
            return res.body;
        });
    }

    reprintLast() {
        return this._enqueue(async () => {
            const res = await this._sendAuthenticatedInternal(OP_CODES.REPRINT_LAST, {});
            return res.body;
        });
    }

    getReceipt(crn, receiptId) {
        return this._enqueue(async () => {
            const res = await this._sendAuthenticatedInternal(OP_CODES.GET_RECEIPT, {
                crn: String(crn),
                receiptId: String(receiptId),
            });
            return res.body;
        });
    }

    printReturn(payload, orderId = null) {
        return this._enqueue(async () => {
            const res = await this._sendAuthenticatedInternal(OP_CODES.PRINT_RETURN, payload, {
                orderId,
            });
            return res.body;
        });
    }

    setHeaderFooter(headers = [], footers = []) {
        return this._enqueue(async () => {
            const res = await this._sendAuthenticatedInternal(OP_CODES.SET_HEADER_FOOTER, {
                headers,
                footers,
            });
            return res.body;
        });
    }

    setLogo(headerLogoBase64) {
        return this._enqueue(async () => {
            const res = await this._sendAuthenticatedInternal(OP_CODES.SET_LOGO, {
                headerLogo: headerLogoBase64,
            });
            return res.body;
        });
    }

    printReport(payload) {
        return this._enqueue(async () => {
            const res = await this._sendAuthenticatedInternal(OP_CODES.PRINT_REPORT, payload);
            return res.body;
        });
    }

    cashIo({ amount, isCashIn, cashierId = this.cashierId, description = "" }) {
        return this._enqueue(async () => {
            const res = await this._sendAuthenticatedInternal(OP_CODES.CASH_IO, {
                amount: Number(amount),
                isCashIn: Boolean(isCashIn),
                cashierId: Number(cashierId),
                description: String(description || ""),
            });
            return res.body;
        });
    }

    getTime() {
        return this._enqueue(async () => {
            const res = await this._sendAuthenticatedInternal(OP_CODES.GET_TIME, {});
            return res.body;
        });
    }

    printTemplate() {
        return this._enqueue(async () => {
            const res = await this._sendAuthenticatedInternal(OP_CODES.PRINT_TEMPLATE, {});
            return res.body;
        });
    }

    sync() {
        return this._enqueue(async () => {
            const res = await this._sendAuthenticatedInternal(OP_CODES.SYNC, {}, { allowSyncRetry: false });
            return res.body;
        });
    }

    getPaymentSystems() {
        return this._enqueue(async () => {
            const res = await this._sendAuthenticatedInternal(OP_CODES.GET_PAYMENT_SYSTEMS, {});
            return res.body;
        });
    }

    checkEmark(eMark) {
        return this._enqueue(async () => {
            const res = await this._sendAuthenticatedInternal(OP_CODES.CHECK_EMARK, {
                eMark: String(eMark),
            });
            return res.body;
        });
    }
}

let defaultClient = null;
function getHdmClient() {
    if (!defaultClient) {
        defaultClient = new HdmClient();
    }
    return defaultClient;
}

module.exports = {
    HdmClient,
    HdmError,
    getHdmClient,
};

