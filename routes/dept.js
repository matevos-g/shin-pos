const express = require("express");
const router = express.Router();
const db = require("../db");
const { v4: uuidv4 } = require("uuid");

// GET all depts
router.get("/", async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT d.*, v.name AS vendor_name, p.name AS product_name
            FROM dept d
            JOIN vendors v ON d.vendor_id = v.id
            JOIN products p ON d.product_id = p.id
            ORDER BY d.created_at DESC
        `);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET all depts for a vendor
router.get("/vendor/:vendor_id", async (req, res) => {
    try {
        const { vendor_id } = req.params;
        const [rows] = await db.query(`
            SELECT d.*, p.name AS product_name
            FROM dept d
            JOIN products p ON d.product_id = p.id
            WHERE d.vendor_id = ? AND d.paid = 0
            ORDER BY d.created_at DESC
        `, [vendor_id]);

        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// PAY a dept (partial payments allowed)
router.post("/:id/payments", async (req, res) => {
    const conn = await db.getConnection();
    try {
        const { id } = req.params;
        const { amount } = req.body;

        if (!amount || amount <= 0) {
            return res.status(400).json({ error: "Positive amount required" });
        }

        await conn.beginTransaction();

        // 1. Get dept
        const [rows] = await conn.query("SELECT * FROM dept WHERE id = ?", [id]);
        if (rows.length === 0) throw new Error("Dept not found");
        const dept = rows[0];

        // 2. Prevent overpayment
        if (amount > parseFloat(dept.total)) {
            throw new Error("Payment exceeds remaining balance");
        }

        // 3. Insert payment record
        const paymentId = uuidv4();
        await conn.query(
            "INSERT INTO dept_payments (id, dept_id, amount) VALUES (?, ?, ?)",
            [paymentId, id, amount]
        );

        // 4. Deduct from dept.total
        const newTotal = parseFloat(dept.total) - amount;
        await conn.query(
            "UPDATE dept SET total = ?, paid = ?, paid_at = IF(? = 0, NOW(), NULL) WHERE id = ?",
            [newTotal, newTotal === 0 ? 1 : 0, newTotal, id]
        );

        await conn.commit();
        res.json({
            message: "Payment recorded",
            paymentId,
            remaining: newTotal
        });
    } catch (err) {
        await conn.rollback();
        res.status(500).json({ error: err.message });
    } finally {
        conn.release();
    }
});


// Get all payments for a dept
router.get("/:id/payments", async (req, res) => {
    try {
        const { id } = req.params;
        const [rows] = await db.query("SELECT * FROM dept_payments WHERE dept_id = ? ORDER BY created_at DESC", [id]);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});


// GET dept by ID
router.get("/:id", async (req, res) => {
    try {
        const { id } = req.params;
        const [rows] = await db.query(
            `SELECT d.*, v.name AS vendor_name, p.name AS product_name
             FROM dept d
             JOIN vendors v ON d.vendor_id = v.id
             JOIN products p ON d.product_id = p.id
             WHERE d.id = ?`,
            [id]
        );
        if (rows.length === 0) return res.status(404).json({ error: "Dept not found" });
        res.json(rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// CREATE dept manually (not usually used, but possible)
router.post("/", async (req, res) => {
    try {
        const { vendor_id, product_id, wholesale, quantity } = req.body;
        if (!vendor_id || !product_id || !wholesale || !quantity) {
            return res.status(400).json({ error: "vendor_id, product_id, wholesale, quantity are required" });
        }

        const id = uuidv4();
        await db.query(
            "INSERT INTO dept (id, vendor_id, product_id, wholesale, quantity) VALUES (?, ?, ?, ?, ?)",
            [id, vendor_id, product_id, wholesale, quantity]
        );
        res.status(201).json({ message: "Dept created successfully", id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// UPDATE dept (e.g. mark as paid)
router.put("/:id", async (req, res) => {
    try {
        const { id } = req.params;
        const { paid } = req.body;

        if (paid === undefined) {
            return res.status(400).json({ error: "paid is required" });
        }

        await db.query(
            "UPDATE dept SET paid = ?, paid_at = IF(? = 1, NOW(), NULL) WHERE id = ?",
            [paid, paid, id]
        );
        res.json({ message: "Dept updated successfully" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE dept (careful!)
router.delete("/:id", async (req, res) => {
    try {
        const { id } = req.params;
        const [result] = await db.query("DELETE FROM dept WHERE id = ?", [id]);
        if (result.affectedRows === 0) return res.status(404).json({ error: "Dept not found" });
        res.json({ message: "Dept deleted successfully" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
