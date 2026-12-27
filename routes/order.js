const express = require("express");
const router = express.Router();
const db = require("../db");
const { v4: uuidv4 } = require("uuid");
const { round2, deriveDefaultProductCode } = require("../services/hdm/receiptBuilder");
const { printFiscalForOrder } = require("../services/hdm/service");

// GET all orders (with items and sidecar fiscal receipt)
router.get("/", async (req, res) => {
    try {
        const [orders] = await db.query(`
            SELECT o.*,
                   f.fiscal_status, f.payment_method, f.paid_cash, f.paid_card,
                   f.hdm_rseq, f.hdm_crn, f.hdm_fiscal, f.hdm_qr, f.hdm_change,
                   f.hdm_error_code, f.hdm_error_message
            FROM orders o
            LEFT JOIN order_fiscal_receipts f ON o.id = f.order_id
            ORDER BY o.created_at DESC
        `);

        // fetch items for each order
        for (let order of orders) {
            const [items] = await db.query("SELECT * FROM order_items WHERE order_id = ?", [order.id]);
            order.items = items;
        }

        res.json(orders);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET order by ID
router.get("/:id", async (req, res) => {
    try {
        const { id } = req.params;
        const [orders] = await db.query(`
            SELECT o.*,
                   f.fiscal_status, f.payment_method, f.paid_cash, f.paid_card,
                   f.hdm_rseq, f.hdm_crn, f.hdm_fiscal, f.hdm_qr, f.hdm_change,
                   f.hdm_error_code, f.hdm_error_message
            FROM orders o
            LEFT JOIN order_fiscal_receipts f ON o.id = f.order_id
            WHERE o.id = ?
        `, [id]);
        if (orders.length === 0) return res.status(404).json({ error: "Order not found" });

        const [items] = await db.query("SELECT * FROM order_items WHERE order_id = ?", [id]);

        res.json({ ...orders[0], items });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.post("/", async (req, res) => {
    const stream = req.query.stream === "1";
    const sendEvent = (event, data) => {
        if (!stream) return;
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const conn = await db.getConnection();
    let orderId = null;
    const hdmEnabledByEnv = process.env.HDM_ENABLED === "true";
    const {
        items,
        discount = 0,
        discount_percent = 0,
        discount_amount,
        payment_method = "cash",
        paid_cash,
        paid_card,
        partner_tin = null,
        use_ext_pos,
        payment_system = null,
        print_fiscal,
        deduct_stock = true,
        hdm_mode = 2,
    } = req.body;

    const shouldPrintFiscal = print_fiscal !== undefined ? Boolean(print_fiscal) : hdmEnabledByEnv;
    const shouldDeductStock = Boolean(deduct_stock);

    if (stream) {
        res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
        });
        if (typeof res.flushHeaders === "function") res.flushHeaders();
        sendEvent("step", { step: "save_order", status: "active" });
    }

    try {
        if (!items || !Array.isArray(items) || items.length === 0) {
            if (stream) {
                sendEvent("step", { step: "save_order", status: "error", detail: "Order must have at least one item" });
                sendEvent("complete", { error: "Order must have at least one item" });
                return res.end();
            }
            return res.status(400).json({ error: "Order must have at least one item" });
        }

        // Calculate totals server-side with 2-decimal half-up rounding
        let grossTotal = 0;
        let totalWholesale = 0;
        items.forEach(i => {
            const qty = Number(i.quantity) || 0;
            const price = Number(i.price) || 0;
            const lineSubtotal = i.subtotal != null ? Number(i.subtotal) : round2(qty * price);
            grossTotal += lineSubtotal;
            totalWholesale += (Number(i.wholesale) || 0) * qty;
        });
        grossTotal = round2(grossTotal);

        const pct = Number(discount_percent) || 0;
        let discountAmount = 0;
        if (pct > 0) {
            discountAmount = round2((grossTotal * pct) / 100);
        } else if (discount_amount != null) {
            discountAmount = round2(Number(discount_amount) || 0);
        } else {
            discountAmount = round2(Number(discount) || 0);
        }
        discountAmount = Math.max(0, Math.min(grossTotal, discountAmount));

        const total = round2(grossTotal - discountAmount);
        const profit = round2(total - totalWholesale);

        const paidCash = paid_cash != null ? round2(paid_cash) : (payment_method === "card" ? 0 : total);
        const paidCard = paid_card != null ? round2(paid_card) : (payment_method === "card" ? total : 0);
        const useExtPosVal =
            use_ext_pos !== undefined
                ? (use_ext_pos ? 1 : 0)
                : paidCard > 0
                    ? 0
                    : (process.env.HDM_USE_EXT_POS === "true" ? 1 : 0);
        const paymentSystemVal =
            payment_system != null
                ? Number(payment_system)
                : paidCard > 0 && useExtPosVal === 0
                    ? Number(process.env.HDM_DEFAULT_PAYMENT_SYSTEM || 1)
                    : null;

        orderId = uuidv4();
        const defaultAdg = process.env.HDM_DEFAULT_ADG_CODE || null;
        const defaultUnit = process.env.HDM_DEFAULT_UNIT || "հատ";
        const defaultDep = Number(process.env.HDM_DEFAULT_DEP || 1);

        await conn.beginTransaction();

        // Insert order (stores dram discountAmount in orders.discount)
        await conn.query(
            "INSERT INTO orders (id, discount, total, profit) VALUES (?, ?, ?, ?)",
            [orderId, discountAmount, total, profit]
        );

        // Insert sidecar fiscal receipt record
        await conn.query(
            `INSERT INTO order_fiscal_receipts (
                id, order_id, discount_percent, discount_amount,
                payment_method, paid_cash, paid_card, partner_tin,
                use_ext_pos, payment_system, fiscal_status, hdm_mode, stock_deducted
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                uuidv4(),
                orderId,
                pct,
                discountAmount,
                ["cash", "card", "mixed", "prepayment"].includes(payment_method) ? payment_method : "cash",
                paidCash,
                paidCard,
                partner_tin || null,
                useExtPosVal,
                paymentSystemVal,
                shouldPrintFiscal ? "pending" : "none",
                Number(hdm_mode || 2),
                shouldDeductStock ? 1 : 0,
            ]
        );

        // Insert items + deduct stock + insert sidecar order_item_fiscal
        for (let idx = 0; idx < items.length; idx++) {
            const i = items[idx];
            const itemId = uuidv4();

            const [rows] = await conn.query(
                `SELECT inst.quantity, inst.product_id, p.name AS product_name,
                        pfm.product_code, pfm.adg_code, pfm.unit, pfm.dep_id
                 FROM instances inst
                 LEFT JOIN products p ON inst.product_id = p.id
                 LEFT JOIN product_fiscal_meta pfm ON p.id = pfm.product_id
                 WHERE inst.id = ?`,
                [i.instance_id]
            );
            if (rows.length === 0) throw new Error(`Instance ${i.instance_id} not found`);

            const instRow = rows[0];
            if (shouldDeductStock) {
                const currentQty = parseFloat(instRow.quantity);
                if (i.quantity > currentQty) {
                    throw new Error(`Not enough stock for instance ${i.instance_id}`);
                }

                const newQty = currentQty - i.quantity;
                await conn.query(
                    "UPDATE instances SET quantity = ? WHERE id = ?",
                    [newQty, i.instance_id]
                );
            }

            await conn.query(
                "INSERT INTO order_items (id, order_id, instance_id, quantity, price, subtotal) VALUES (?, ?, ?, ?, ?, ?)",
                [itemId, orderId, i.instance_id, i.quantity, i.price, i.subtotal]
            );

            await conn.query(
                `INSERT INTO order_item_fiscal (
                    order_item_id, order_id, rpid, product_id, product_code,
                    product_name, adg_code, unit, dep_id, discount_percent, discount_amount
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    itemId,
                    orderId,
                    idx,
                    instRow.product_id || null,
                    instRow.product_code || deriveDefaultProductCode(instRow.product_id),
                    instRow.product_name || i.name || null,
                    instRow.adg_code || defaultAdg,
                    instRow.unit || defaultUnit,
                    defaultDep,
                    pct,
                    0,
                ]
            );
        }

        await conn.commit();
        sendEvent("step", { step: "save_order", status: "done" });
    } catch (err) {
        await conn.rollback();
        console.error("❌ Order creation failed:", err.message);
        if (stream) {
            sendEvent("step", { step: "save_order", status: "error", detail: err.message });
            sendEvent("complete", { error: err.message });
            return res.end();
        }
        return res.status(500).json({ error: err.message });
    } finally {
        conn.release();
    }

    // Print fiscal receipt OUTSIDE the MySQL transaction so locks are never held across TCP I/O
    if (!shouldPrintFiscal) {
        const payload = { message: "Order created", orderId, fiscal: { status: "none" } };
        if (stream) {
            sendEvent("complete", payload);
            return res.end();
        }
        return res.status(201).json(payload);
    }

    try {
        const fiscalRes = await printFiscalForOrder(orderId, {
            onProgress: evt => sendEvent("step", evt),
        });
        const payload = { message: "Order created", orderId, fiscal: fiscalRes };
        if (stream) {
            sendEvent("complete", payload);
            return res.end();
        }
        return res.status(201).json(payload);
    } catch (fiscalErr) {
        const payload = {
            message: "Order created (HDM print failed)",
            orderId,
            fiscal: { status: "failed", error: fiscalErr.message },
        };
        if (stream) {
            sendEvent("complete", payload);
            return res.end();
        }
        return res.status(201).json(payload);
    }
});

// DELETE order
router.delete("/:id", async (req, res) => {
    try {
        const { id } = req.params;

        // delete items first
        await db.query("DELETE FROM order_items WHERE order_id = ?", [id]);
        const [result] = await db.query("DELETE FROM orders WHERE id = ?", [id]);

        if (result.affectedRows === 0) return res.status(404).json({ error: "Order not found" });

        res.json({ message: "Order deleted" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
