const express = require("express");
const router = express.Router();
const db = require("../db");
const { searchAdgCodes, loadAdgCodes } = require("../utils/adgCodes");
const { buildReportPayload } = require("../services/hdm/receiptBuilder");
const {
    hdmClient,
    printFiscalForOrder,
    processReturn,
    uploadHeaderLogo,
    loadHdmConfig,
    getPublicHdmConfig,
    saveHdmConfig,
    testHdmConnection,
} = require("../services/hdm/service");

// Distinct ԱՏԳԱԱ codes currently used in product_fiscal_meta
router.get("/adg/used", async (req, res) => {
    try {
        const [rows] = await db.query(
            `SELECT adg_code, COUNT(*) AS product_count
             FROM product_fiscal_meta
             WHERE adg_code IS NOT NULL AND adg_code <> ''
             GROUP BY adg_code
             ORDER BY product_count DESC`
        );
        const { map } = loadAdgCodes();
        res.json(
            rows.map(r => {
                const info = map.get(String(r.adg_code));
                return {
                    code: r.adg_code,
                    name: info ? info.name : "",
                    count: Number(r.product_count),
                };
            })
        );
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Search ԱՏԳԱԱ / ԱԴԳՏ classifier codes
router.get("/adg", (req, res) => {
    try {
        const q = req.query.q || "";
        const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));
        res.json(searchAdgCodes(q, limit));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Get / Save HDM config (never exposes raw password or PIN)
router.get("/config", async (req, res) => {
    try {
        res.json(await getPublicHdmConfig());
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.put("/config", async (req, res) => {
    try {
        const updated = await saveHdmConfig(req.body || {});
        res.json({ message: "Կարգավորումները պահպանվեցին", config: updated });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Full connection test: Op 1 (operators/depts) -> Op 2 (login) -> Op 12 (time)
router.post("/test-connection", async (req, res) => {
    try {
        const result = await testHdmConnection();
        res.json(result);
    } catch (err) {
        res.status(500).json({ ok: false, error: err.message, code: err.code || null });
    }
});

// Get HDM client status (+ optional live device time check via ?ping=1)
router.get("/status", async (req, res) => {
    const status = hdmClient.getStatus();
    if (req.query.ping === "1" && status.enabled) {
        try {
            const timeRes = await hdmClient.getTime();
            return res.json({ ...status, reachable: true, deviceTime: timeRes.dt });
        } catch (err) {
            return res.json({ ...status, reachable: false, error: err.message });
        }
    }
    res.json(status);
});

// Get operators, departments, and payment systems
router.get("/meta", async (req, res) => {
    try {
        await loadHdmConfig();
        const meta = await hdmClient.getOperatorsAndDeps();
        const metaList = (meta && meta.list) ? meta.list : (meta || {});
        let paymentSystems = [];
        try {
            const ps = await hdmClient.getPaymentSystems();
            paymentSystems = ps.PaymentSystems || [];
        } catch {
            // Optional if session cannot be opened yet
        }
        res.json({ operators: metaList.c || [], departments: metaList.d || [], paymentSystems });
    } catch (err) {
        res.status(500).json({ error: err.message, code: err.code || null });
    }
});

// Operator login / logout
router.post("/login", async (req, res) => {
    try {
        const { cashierId, pin } = req.body || {};
        await hdmClient.login(cashierId, pin);
        res.json({ message: "ՀԴՄ սեսիան հաստատվեց", status: hdmClient.getStatus() });
    } catch (err) {
        res.status(500).json({ error: err.message, code: err.code || null });
    }
});

router.post("/logout", async (req, res) => {
    try {
        await hdmClient.logout();
        res.json({ message: "ՀԴՄ սեսիան փակվեց", status: hdmClient.getStatus() });
    } catch (err) {
        res.status(500).json({ error: err.message, code: err.code || null });
    }
});

// Sync HDM device (Op 14)
router.post("/sync", async (req, res) => {
    try {
        await hdmClient.sync();
        res.json({ message: "ՀԴՄ-ն համաժամանակեցվեց" });
    } catch (err) {
        res.status(500).json({ error: err.message, code: err.code || null });
    }
});

// Recent orders with sidecar fiscal status
router.get("/orders", async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT o.id, o.created_at, o.total, o.discount,
                   COALESCE(f.fiscal_status, 'none') AS fiscal_status,
                   COALESCE(f.stock_deducted, 1) AS stock_deducted,
                   f.payment_method, f.paid_cash, f.paid_card,
                   f.hdm_rseq, f.hdm_crn, f.hdm_fiscal, f.hdm_error_code, f.hdm_error_message
            FROM orders o
            LEFT JOIN order_fiscal_receipts f ON o.id = f.order_id
            ORDER BY o.created_at DESC
            LIMIT 50
        `);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Print or retry fiscal receipt for an order (Op 4)
router.post("/orders/:orderId/print", async (req, res) => {
    try {
        const result = await printFiscalForOrder(req.params.orderId);
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message, code: err.code || null });
    }
});

// Reprint last receipt (Op 5)
router.post("/reprint-last", async (req, res) => {
    try {
        await hdmClient.reprintLast();
        res.json({ message: "Վերջին կտրոնի կրկնօրինակը տպվեց" });
    } catch (err) {
        res.status(500).json({ error: err.message, code: err.code || null });
    }
});

// Lookup returnable receipt (Op 10)
router.get("/receipt/:crn/:receiptId", async (req, res) => {
    try {
        const receipt = await hdmClient.getReceipt(req.params.crn, req.params.receiptId);
        res.json(receipt);
    } catch (err) {
        res.status(500).json({ error: err.message, code: err.code || null });
    }
});

// Process full or partial return (Op 6)
router.post("/returns", async (req, res) => {
    try {
        const result = await processReturn(req.body || {});
        res.json({ message: "Վերադարձի կտրոնը տպվեց", ...result });
    } catch (err) {
        res.status(500).json({ error: err.message, code: err.code || null });
    }
});

// Cash In / Cash Out (Op 11)
router.post("/cash-io", async (req, res) => {
    try {
        const { amount, isCashIn, description } = req.body || {};
        await hdmClient.cashIo({ amount, isCashIn, description });
        res.json({ message: isCashIn ? "Կանխիկի մուտքը կատարվեց" : "Կանխիկի ելքը կատարվեց" });
    } catch (err) {
        res.status(500).json({ error: err.message, code: err.code || null });
    }
});

// Print X or Z report on HDM (Op 9)
router.post("/reports/print", async (req, res) => {
    try {
        const payload = buildReportPayload(req.body || {});
        await hdmClient.printReport(payload);
        res.json({
            message: Number(payload.reportType) === 2 ? "Z հաշվետվությունը տպվեց" : "X հաշվետվությունը տպվեց",
        });
    } catch (err) {
        res.status(500).json({ error: err.message, code: err.code || null });
    }
});

// Configure header/footer (Op 7) or logo (Op 8)
router.post("/header-footer", async (req, res) => {
    try {
        const { headers = [], footers = [] } = req.body || {};
        await hdmClient.setHeaderFooter(headers, footers);
        res.json({ message: "Էջագլուխն ու էջատակը թարմացվեցին" });
    } catch (err) {
        res.status(500).json({ error: err.message, code: err.code || null });
    }
});

router.post("/logo", async (req, res) => {
    try {
        const { headerLogo } = req.body || {};
        await uploadHeaderLogo(headerLogo || null);
        res.json({ message: "Լոգոն թարմացվեց" });
    } catch (err) {
        res.status(500).json({ error: err.message, code: err.code || null });
    }
});

// Recent HDM audit logs
router.get("/logs", async (req, res) => {
    try {
        const [rows] = await db.query(
            "SELECT * FROM hdm_logs ORDER BY created_at DESC LIMIT 100"
        );
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;

