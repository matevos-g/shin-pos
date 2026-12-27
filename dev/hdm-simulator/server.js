require("dotenv").config();
const net = require("net");
const {
    REQUEST_HEADER_LEN,
    PROTOCOL_VERSION,
    OP_CODES,
    parseRequestHeader,
    encodeResponseFrame,
} = require("../../services/hdm/protocol");
const {
    derivePasswordKey,
    encrypt3DesEcb,
    decrypt3DesEcb,
} = require("../../services/hdm/crypto");
const { SimulatorState } = require("./state");
const { handleRequest } = require("./handlers");
const { createInspectorServer } = require("./inspector");

function startSimulator(options = {}) {
    const tcpHost = options.tcpHost || process.env.HDM_SIM_HOST || "127.0.0.1";
    const tcpPort = options.tcpPort !== undefined ? options.tcpPort : Number(process.env.HDM_PORT || 10240);
    const httpHost = options.httpHost || "127.0.0.1";
    const httpPort = options.httpPort !== undefined ? options.httpPort : Number(process.env.HDM_SIM_HTTP_PORT || 3001);

    const simState = new SimulatorState(options.statePath);
    if (options.password) {
        simState.data.device.password = options.password;
        simState.save();
    }

    const tcpServer = net.createServer(socket => {
        let buffer = Buffer.alloc(0);

        socket.on("data", async chunk => {
            buffer = Buffer.concat([buffer, chunk]);

            while (buffer.length >= REQUEST_HEADER_LEN) {
                const header = parseRequestHeader(buffer.subarray(0, REQUEST_HEADER_LEN));
                const totalLen = REQUEST_HEADER_LEN + header.payloadLength;
                if (buffer.length < totalLen) break;

                const encryptedPayload = buffer.subarray(REQUEST_HEADER_LEN, totalLen);
                buffer = buffer.subarray(totalLen);

                if (simState.data.faults.forceDisconnect) {
                    socket.destroy();
                    return;
                }

                if (simState.data.faults.latencyMs > 0) {
                    await new Promise(r => setTimeout(r, simState.data.faults.latencyMs));
                }

                if (!header.magicOk) {
                    socket.write(encodeResponseFrame(103, Buffer.alloc(0)));
                    socket.destroy();
                    return;
                }
                if (header.protocolVersion !== PROTOCOL_VERSION) {
                    socket.write(encodeResponseFrame(402, Buffer.alloc(0)));
                    socket.destroy();
                    return;
                }

                const usesPasswordKey =
                    header.opCode === OP_CODES.GET_OPERATORS_AND_DEPS ||
                    header.opCode === OP_CODES.LOGIN;

                let key24;
                try {
                    key24 = usesPasswordKey
                        ? derivePasswordKey(simState.data.device.password)
                        : Buffer.from(simState.data.session.keyBase64 || "", "base64");
                    if (key24.length !== 24) throw new Error("Missing or invalid session key");
                } catch {
                    socket.write(encodeResponseFrame(usesPasswordKey ? 101 : 102, Buffer.alloc(0)));
                    if (usesPasswordKey) socket.destroy();
                    continue;
                }

                let requestObj = {};
                try {
                    const plainBuf = decrypt3DesEcb(encryptedPayload, key24);
                    const jsonStr = plainBuf.toString("utf8").trim();
                    requestObj = jsonStr ? JSON.parse(jsonStr) : {};
                } catch {
                    const errCode = usesPasswordKey ? 101 : 102;
                    socket.write(encodeResponseFrame(errCode, Buffer.alloc(0)));
                    if (usesPasswordKey) socket.destroy();
                    continue;
                }

                const result = handleRequest(simState, header.opCode, requestObj);

                let encResp = Buffer.alloc(0);
                if (result.body !== null && result.body !== undefined) {
                    const respJson = JSON.stringify(result.body);
                    encResp = encrypt3DesEcb(Buffer.from(respJson, "utf8"), key24);
                }

                simState.appendLog({
                    opCode: header.opCode,
                    seq: requestObj.seq ?? null,
                    statusCode: result.statusCode,
                    requestSummary: {
                        mode: requestObj.mode,
                        cashier: requestObj.cashier,
                        itemCount: Array.isArray(requestObj.items) ? requestObj.items.length : undefined,
                    },
                });

                socket.write(encodeResponseFrame(result.statusCode, encResp));

                if (result.resetSession) {
                    simState.data.session = { active: false, cashierId: null, keyBase64: null, lastSeq: null };
                    simState.save();
                    socket.destroy();
                    return;
                }
            }
        });

        socket.on("error", () => {});
    });

    const inspectorServer = createInspectorServer(simState);

    return new Promise((resolve, reject) => {
        tcpServer.on("error", reject);
        tcpServer.listen(tcpPort, tcpHost, () => {
            const actualTcpPort = tcpServer.address().port;
            inspectorServer.listen(httpPort, httpHost, () => {
                const actualHttpPort = inspectorServer.address().port;
                resolve({
                    simState,
                    tcpServer,
                    inspectorServer,
                    tcpPort: actualTcpPort,
                    httpPort: actualHttpPort,
                    close: () =>
                        Promise.all([
                            new Promise(r => tcpServer.close(r)),
                            new Promise(r => inspectorServer.close(r)),
                        ]),
                });
            });
        });
    });
}

if (require.main === module) {
    startSimulator()
        .then(sim => {
            console.log(`✅ HDM Simulator TCP listening on 127.0.0.1:${sim.tcpPort}`);
            console.log(`🖥️  HDM Simulator Inspector UI: http://127.0.0.1:${sim.httpPort}`);
        })
        .catch(err => {
            console.error("❌ Failed to start HDM Simulator:", err);
            process.exit(1);
        });
}

module.exports = { startSimulator };

