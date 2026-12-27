const { v4: uuidv4 } = require("uuid");
const db = require("../../db");
const { HdmClient, HdmError } = require("./client");
const { getHdmLogoBase64 } = require("./logo");
const {
    round2,
    deriveDefaultProductCode,
    buildSalePayload,
    buildReturnPayload,
} = require("./receiptBuilder");

let logoUploadedInSession = false;

async function ensureHeaderLogo() {
    if (logoUploadedInSession) return;
    try {
        await hdmClient.setLogo(getHdmLogoBase64());
        logoUploadedInSession = true;
    } catch {
        // Non-fatal: do not block receipt printing if logo upload fails
    }
}

async function uploadHeaderLogo(customBase64 = null) {
    const b64 = customBase64 || getHdmLogoBase64();
    await hdmClient.setLogo(b64);
    logoUploadedInSession = true;
    return { uploaded: true };
}

async function persistHdmLog(entry) {
    try {
        await db.query(
            `INSERT INTO hdm_logs (id, order_id, op_code, seq, status_code, request_summary, response_summary, error_message, duration_ms)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                uuidv4(),
                entry.orderId || null,
                entry.opCode,
                entry.seq ?? null,
                entry.statusCode ?? null,
                entry.requestSummary ? JSON.stringify(entry.requestSummary) : null,
                entry.responseSummary ? JSON.stringify(entry.responseSummary) : null,
                entry.errorMessage ? String(entry.errorMessage).slice(0, 255) : null,
                entry.durationMs ?? null,
            ]
        );
    } catch (err) {
        console.error("[HDM] Failed to write hdm_logs:", err.message);
    }
}

const hdmClient = new HdmClient({ onLog: persistHdmLog });

/**
 * Print (or retry) a fiscal receipt for an existing order using its sidecar tables.
 * @param {string} orderId
 * @param {{ onProgress?: (evt: {step: string, status: string, detail?: any}) => void }} [options]
 * @returns {Promise<object>}
 */
async function printFiscalForOrder(orderId, options = {}) {
    const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;
    const emitProgress = (step, status, detail = null) => {
        if (onProgress) {
            try { onProgress({ step, status, detail }); } catch {}
        }
    };
    const [orders] = await db.query(
        `SELECT o.*,
                f.id AS fiscal_row_id,
                f.discount_percent, f.discount_amount, f.payment_method,
                f.paid_cash, f.paid_card, f.partial_amount, f.prepayment_amount,
                f.partner_tin, f.use_ext_pos, f.payment_system, f.rrn, f.terminal_id,
                f.fiscal_status, f.hdm_mode
         FROM orders o
         LEFT JOIN order_fiscal_receipts f ON o.id = f.order_id
         WHERE o.id = ?`,
        [orderId]
    );

    if (orders.length === 0) {
        throw new Error("Order not found");
    }

    const order = orders[0];
    if (order.fiscal_status === "printed") {
        throw new Error("Այս պատվերի ՀԴՄ կտրոնը արդեն տպված է");
    }

    const [items] = await db.query(
        `SELECT oi.*,
                oif.rpid, oif.product_code AS snap_code, oif.product_name AS snap_name,
                oif.adg_code AS snap_adg, oif.unit AS snap_unit, oif.dep_id AS snap_dep,
                oif.discount_percent AS item_disc_pct, oif.discount_amount AS item_disc_amt,
                i.product_id AS inst_product_id,
                p.name AS prod_name,
                pfm.product_code AS meta_code, pfm.adg_code AS meta_adg,
                pfm.unit AS meta_unit, pfm.dep_id AS meta_dep
         FROM order_items oi
         LEFT JOIN order_item_fiscal oif ON oi.id = oif.order_item_id
         LEFT JOIN instances i ON oi.instance_id = i.id
         LEFT JOIN products p ON COALESCE(oif.product_id, oi.product_id, i.product_id) = p.id
         LEFT JOIN product_fiscal_meta pfm ON p.id = pfm.product_id
         WHERE oi.order_id = ?
         ORDER BY COALESCE(oif.rpid, 0) ASC`,
        [orderId]
    );

    const defaultAdg = process.env.HDM_DEFAULT_ADG_CODE || "";
    const defaultUnit = process.env.HDM_DEFAULT_UNIT || "հատ";
    const defaultDep = Number(process.env.HDM_DEFAULT_DEP || 1);

    const mode = Number(order.hdm_mode || 2);
    const total = round2(order.total);
    let paidCash = round2(order.paid_cash || 0);
    let paidCard = round2(order.paid_card || 0);
    if (paidCash === 0 && paidCard === 0) {
        paidCash = total;
    }

    const discountPct = Number(order.discount_percent || 0);
    const discountAmt = round2(order.discount_amount ?? order.discount ?? 0);

    const mappedItems = items.map(it => {
        const productId = it.product_id || it.inst_product_id;
        const itemObj = {
            productId,
            productCode: it.snap_code || it.meta_code || deriveDefaultProductCode(productId),
            productName: it.snap_name || it.product_name || it.prod_name || "Ապրանք",
            adgCode: it.snap_adg || it.meta_adg || defaultAdg,
            unit: it.snap_unit || it.meta_unit || defaultUnit,
            dep: defaultDep,
            qty: Number(it.quantity),
            price: round2(it.price),
        };

        if (discountPct > 0) {
            itemObj.discount = discountPct;
            itemObj.discountType = 1;
        } else if (discountAmt > 0 && items.length === 1) {
            itemObj.discount = discountAmt;
            itemObj.discountType = 4;
        } else if (Number(it.item_disc_pct || 0) > 0) {
            itemObj.discount = Number(it.item_disc_pct);
            itemObj.discountType = 1;
        }
        return itemObj;
    });

    const useExtPOS =
        order.use_ext_pos != null
            ? Boolean(order.use_ext_pos)
            : paidCard > 0
                ? false
                : process.env.HDM_USE_EXT_POS === "true";

    const payload = buildSalePayload({
        mode,
        dep: defaultDep,
        paidAmount: paidCash,
        paidAmountCard: paidCard,
        partialAmount: Number(order.partial_amount || 0),
        prePaymentAmount: Number(order.prepayment_amount || 0),
        partnerTin: order.partner_tin || null,
        useExtPOS,
        PaymentSystem: order.payment_system || (paidCard > 0 && !useExtPOS ? Number(process.env.HDM_DEFAULT_PAYMENT_SYSTEM || 1) : null),
        rrn: order.rrn || null,
        terminalId: order.terminal_id || null,
        items: mappedItems,
    });

    const fiscalRowId = order.fiscal_row_id || uuidv4();
    if (!order.fiscal_row_id) {
        await db.query(
            `INSERT INTO order_fiscal_receipts (id, order_id, paid_cash, paid_card, fiscal_status, hdm_mode)
             VALUES (?, ?, ?, ?, 'pending', ?)`,
            [fiscalRowId, orderId, paidCash, paidCard, mode]
        );
    }

    try {
        emitProgress("hdm_connect", "active");
        await ensureHeaderLogo();
        const res = await hdmClient.printReceipt(payload, orderId, { onProgress });
        await db.query(
            `UPDATE order_fiscal_receipts
             SET fiscal_status = 'printed',
                 hdm_mode = ?,
                 hdm_rseq = ?,
                 hdm_crn = ?,
                 hdm_sn = ?,
                 hdm_tin = ?,
                 hdm_taxpayer = ?,
                 hdm_address = ?,
                 hdm_fiscal = ?,
                 hdm_verification_number = ?,
                 hdm_qr = ?,
                 hdm_time = ?,
                 hdm_change = ?,
                 hdm_error_code = NULL,
                 hdm_error_message = NULL
             WHERE order_id = ?`,
            [
                mode,
                res.rseq ?? null,
                res.crn ?? null,
                res.sn ?? null,
                res.tin ?? null,
                res.taxpayer ?? null,
                res.address ?? null,
                res.fiscal ?? null,
                res.verificationNumber != null ? String(res.verificationNumber) : null,
                res.qr ?? null,
                res.time ?? null,
                res.change != null ? round2(res.change) : 0,
                orderId,
            ]
        );
        emitProgress("hdm_response", "done");
        return { status: "printed", ...res };
    } catch (err) {
        emitProgress("hdm_response", "error", err.message);
        const errCode = err instanceof HdmError ? err.code : null;
        const errMsg = String(err.message || "HDM print failed").slice(0, 255);
        await db.query(
            `UPDATE order_fiscal_receipts
             SET fiscal_status = 'failed',
                 hdm_error_code = ?,
                 hdm_error_message = ?
             WHERE order_id = ?`,
            [errCode, errMsg, orderId]
        );
        throw err;
    }
}

/**
 * Issue a fiscal return receipt (Op 6), persist in hdm_returns, and optionally restore stock.
 */
async function processReturn({
    orderId = null,
    crn,
    returnTicketId,
    cashAmountForReturn,
    cardAmountForReturn,
    prePaymentAmountForReturn,
    returnItemList,
    restoreStock = false,
}) {
    const payload = buildReturnPayload({
        crn,
        returnTicketId,
        cashAmountForReturn,
        cardAmountForReturn,
        prePaymentAmountForReturn,
        returnItemList,
    });

    const res = await hdmClient.printReturn(payload, orderId);

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();

        let wasStockDeducted = true;
        if (orderId) {
            const [fiscalRows] = await conn.query(
                "SELECT stock_deducted FROM order_fiscal_receipts WHERE order_id = ?",
                [orderId]
            );
            if (fiscalRows.length > 0) {
                wasStockDeducted = Number(fiscalRows[0].stock_deducted) !== 0;
            }
        }
        const effectiveRestoreStock = Boolean(restoreStock && wasStockDeducted);

        const returnId = uuidv4();
        await conn.query(
            `INSERT INTO hdm_returns (
                id, order_id, original_crn, original_rseq,
                return_rseq, return_fiscal, return_verification_number, return_qr,
                cash_returned, card_returned, prepayment_returned,
                items_json, stock_restored, hdm_time
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                returnId,
                orderId,
                String(crn),
                Number(returnTicketId),
                res.rseq ?? null,
                res.fiscal ?? null,
                res.verificationNumber != null ? String(res.verificationNumber) : null,
                res.qr ?? null,
                round2(cashAmountForReturn || 0),
                round2(cardAmountForReturn || 0),
                round2(prePaymentAmountForReturn || 0),
                returnItemList ? JSON.stringify(returnItemList) : null,
                effectiveRestoreStock ? 1 : 0,
                res.rtime ?? res.time ?? null,
            ]
        );

        const isFullReturn = !Array.isArray(returnItemList) || returnItemList.length === 0;
        if (orderId && isFullReturn) {
            await conn.query(
                "UPDATE order_fiscal_receipts SET fiscal_status = 'returned' WHERE order_id = ?",
                [orderId]
            );
        }

        if (effectiveRestoreStock && orderId) {
            const [orderItems] = await conn.query(
                `SELECT oi.instance_id, oi.quantity, oif.rpid
                 FROM order_items oi
                 LEFT JOIN order_item_fiscal oif ON oi.id = oif.order_item_id
                 WHERE oi.order_id = ?`,
                [orderId]
            );

            if (isFullReturn) {
                for (const oi of orderItems) {
                    await conn.query(
                        "UPDATE instances SET quantity = quantity + ? WHERE id = ?",
                        [Number(oi.quantity), oi.instance_id]
                    );
                }
            } else {
                for (const ret of returnItemList) {
                    const match = orderItems.find(oi => Number(oi.rpid) === Number(ret.rpid));
                    if (match) {
                        await conn.query(
                            "UPDATE instances SET quantity = quantity + ? WHERE id = ?",
                            [Number(ret.quantity), match.instance_id]
                        );
                    }
                }
            }
        }

        await conn.commit();
        return { returnId, ...res };
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}

async function loadHdmConfig() {
    try {
        const [rows] = await db.query("SELECT * FROM hdm_settings WHERE id = 1");
        if (rows.length > 0) {
            const s = rows[0];
            hdmClient.updateConfig({
                enabled: Boolean(s.enabled),
                host: s.host,
                port: s.port,
                password: s.password || undefined,
                cashierId: s.cashier_id,
                cashierPin: s.cashier_pin || undefined,
                printMode: s.print_mode,
                timeoutMs: s.timeout_ms,
            });
            if (s.default_dep != null) process.env.HDM_DEFAULT_DEP = String(s.default_dep);
            if (s.default_adg_code != null) process.env.HDM_DEFAULT_ADG_CODE = String(s.default_adg_code);
            if (s.default_unit != null) process.env.HDM_DEFAULT_UNIT = String(s.default_unit);
            if (s.use_ext_pos != null) process.env.HDM_USE_EXT_POS = s.use_ext_pos ? "true" : "false";
            if (s.default_payment_system != null) process.env.HDM_DEFAULT_PAYMENT_SYSTEM = String(s.default_payment_system);
        }
    } catch {
        // Non-fatal if hdm_settings table is not yet created
    }
}

async function getPublicHdmConfig() {
    await loadHdmConfig();
    return {
        enabled: hdmClient.enabled,
        host: hdmClient.host,
        port: hdmClient.port,
        hasPassword: Boolean(hdmClient.password),
        cashierId: hdmClient.cashierId,
        hasPin: Boolean(hdmClient.cashierPin),
        printMode: hdmClient.printMode,
        defaultDep: Number(process.env.HDM_DEFAULT_DEP || 1),
        defaultAdgCode: process.env.HDM_DEFAULT_ADG_CODE || "",
        defaultUnit: process.env.HDM_DEFAULT_UNIT || "հատ",
        useExtPos: process.env.HDM_USE_EXT_POS === "true",
        defaultPaymentSystem: Number(process.env.HDM_DEFAULT_PAYMENT_SYSTEM || 1),
        timeoutMs: hdmClient.timeoutMs,
    };
}

async function saveHdmConfig(patch = {}) {
    const current = await getPublicHdmConfig();
    const enabled = patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled;
    const host = patch.host ? String(patch.host).trim() : current.host;
    const port = patch.port !== undefined ? Number(patch.port) : current.port;
    const password = patch.password ? String(patch.password) : hdmClient.password;
    const cashierId = patch.cashierId !== undefined ? Number(patch.cashierId) : current.cashierId;
    const cashierPin = patch.cashierPin ? String(patch.cashierPin) : hdmClient.cashierPin;
    const printMode = patch.printMode ? String(patch.printMode).toUpperCase() : current.printMode;
    const defaultDep = patch.defaultDep !== undefined ? Number(patch.defaultDep) : current.defaultDep;
    const defaultAdgCode = patch.defaultAdgCode !== undefined ? String(patch.defaultAdgCode).trim() : current.defaultAdgCode;
    const defaultUnit = patch.defaultUnit ? String(patch.defaultUnit).trim() : current.defaultUnit;
    const useExtPos = patch.useExtPos !== undefined ? Boolean(patch.useExtPos) : current.useExtPos;
    const defaultPaymentSystem = patch.defaultPaymentSystem !== undefined ? Number(patch.defaultPaymentSystem) : current.defaultPaymentSystem;
    const timeoutMs = patch.timeoutMs !== undefined ? Number(patch.timeoutMs) : current.timeoutMs;

    await db.query(
        `INSERT INTO hdm_settings (
            id, enabled, host, port, password, cashier_id, cashier_pin,
            print_mode, default_dep, default_adg_code, default_unit,
            use_ext_pos, default_payment_system, timeout_ms
        ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
            enabled = VALUES(enabled),
            host = VALUES(host),
            port = VALUES(port),
            password = VALUES(password),
            cashier_id = VALUES(cashier_id),
            cashier_pin = VALUES(cashier_pin),
            print_mode = VALUES(print_mode),
            default_dep = VALUES(default_dep),
            default_adg_code = VALUES(default_adg_code),
            default_unit = VALUES(default_unit),
            use_ext_pos = VALUES(use_ext_pos),
            default_payment_system = VALUES(default_payment_system),
            timeout_ms = VALUES(timeout_ms)`,
        [
            enabled ? 1 : 0,
            host,
            port,
            password,
            cashierId,
            cashierPin,
            printMode,
            defaultDep,
            defaultAdgCode || null,
            defaultUnit,
            useExtPos ? 1 : 0,
            defaultPaymentSystem,
            timeoutMs,
        ]
    );

    logoUploadedInSession = false;
    hdmClient.updateConfig({
        enabled,
        host,
        port,
        password,
        cashierId,
        cashierPin,
        printMode,
        timeoutMs,
    });
    process.env.HDM_DEFAULT_DEP = String(defaultDep);
    process.env.HDM_DEFAULT_ADG_CODE = defaultAdgCode;
    process.env.HDM_DEFAULT_UNIT = defaultUnit;
    process.env.HDM_USE_EXT_POS = useExtPos ? "true" : "false";
    process.env.HDM_DEFAULT_PAYMENT_SYSTEM = String(defaultPaymentSystem);

    return getPublicHdmConfig();
}

async function testHdmConnection() {
    await loadHdmConfig();
    const meta = await hdmClient.getOperatorsAndDeps();
    const metaList = (meta && meta.list) ? meta.list : (meta || {});
    await hdmClient.login();
    const timeRes = await hdmClient.getTime();
    return {
        ok: true,
        operators: metaList.c || [],
        departments: metaList.d || [],
        deviceTime: timeRes.dt,
        status: hdmClient.getStatus(),
    };
}

loadHdmConfig();

module.exports = {
    hdmClient,
    printFiscalForOrder,
    processReturn,
    uploadHeaderLogo,
    loadHdmConfig,
    getPublicHdmConfig,
    saveHdmConfig,
    testHdmConnection,
};

