const express = require("express");
const router = express.Router();
const db = require("../db");
const { v4: uuidv4 } = require("uuid");

// GET all orders (with items)
router.get("/", async (req, res) => {
    try {
        const [orders] = await db.query("SELECT * FROM orders ORDER BY created_at DESC");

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
        const [orders] = await db.query("SELECT * FROM orders WHERE id = ?", [id]);
        if (orders.length === 0) return res.status(404).json({ error: "Order not found" });

        const [items] = await db.query("SELECT * FROM order_items WHERE order_id = ?", [id]);

        res.json({ ...orders[0], items });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.post("/", async (req, res) => {
    const conn = await db.getConnection();
    try {
        const { items, discount = 0 } = req.body;
        if (!items || !Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ error: "Order must have at least one item" });
        }

        // Calculate totals
        let total = 0;
        let profit = 0;
        items.forEach(i => {
            total += i.subtotal;
            profit += (i.subtotal - (i.wholesale || 0) * i.quantity);
        });
        total -= discount;

        const orderId = uuidv4();

        await conn.beginTransaction();

        // Insert order
        await conn.query(
            "INSERT INTO orders (id, discount, total, profit) VALUES (?, ?, ?, ?)",
            [orderId, discount, total, profit]
        );

        // Insert items + deduct stock
        for (let i of items) {
            const itemId = uuidv4();

            // 1. Check current stock
            const [rows] = await conn.query(
                "SELECT quantity FROM instances WHERE id = ?",
                [i.instance_id]
            );
            if (rows.length === 0) throw new Error(`Instance ${i.instance_id} not found`);

            const currentQty = parseFloat(rows[0].quantity);

            if (i.quantity > currentQty) {
                throw new Error(`Not enough stock for instance ${i.instance_id}`);
            }

            // 2. Deduct stock (but do NOT delete instance)
            const newQty = currentQty - i.quantity;
            await conn.query(
                "UPDATE instances SET quantity = ? WHERE id = ?",
                [newQty, i.instance_id]
            );

            // 3. Insert order item
            await conn.query(
                "INSERT INTO order_items (id, order_id, instance_id, quantity, price, subtotal) VALUES (?, ?, ?, ?, ?, ?)",
                [itemId, orderId, i.instance_id, i.quantity, i.price, i.subtotal]
            );
        }

        await conn.commit();
        res.status(201).json({ message: "Order created", orderId });
    } catch (err) {
        await conn.rollback();
        console.error("❌ Order creation failed:", err.message);
        res.status(500).json({ error: err.message });
    } finally {
        conn.release();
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
