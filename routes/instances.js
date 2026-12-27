const express = require("express");
const router = express.Router();
const db = require("../db");
const { v4: uuidv4 } = require("uuid");

// GET all instances
router.get("/", async (req, res) => {
    try {
        const defaultUnit = process.env.HDM_DEFAULT_UNIT || "հատ";
        const defaultDep = Number(process.env.HDM_DEFAULT_DEP || 1);
        const [rows] = await db.query(`
            SELECT i.id, i.product_id, i.quantity, i.wholesale, i.retail,
                   p.name AS product_name,
                   m.product_code,
                   m.adg_code,
                   COALESCE(m.unit, ?) AS unit,
                   COALESCE(m.dep_id, ?) AS dep_id
            FROM instances i
            JOIN products p ON i.product_id = p.id
            LEFT JOIN product_fiscal_meta m ON p.id = m.product_id
            ORDER BY product_name
        `, [defaultUnit, defaultDep]);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET instance by ID
router.get("/:id", async (req, res) => {
    try {
        const { id } = req.params;
        const [results] = await db.query("SELECT * FROM instances WHERE id = ?", [id]);

        if (results.length === 0) {
            return res.status(404).json({ error: "Instance not found" });
        }
        res.json(results[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// CREATE instance
router.post("/", async (req, res) => {
    const conn = await db.getConnection();
    try {
        const { product_id, vendor_id, quantity, wholesale, retail } = req.body;

        if (!product_id || !vendor_id || quantity == null || wholesale == null) {
            return res.status(400).json({
                error: "product_id, vendor_id, quantity, and wholesale are required"
            });
        }

        const instanceId = uuidv4();
        const deptId = uuidv4();
        const total = parseFloat(quantity) * parseFloat(wholesale);

        await conn.beginTransaction();

        // 1. Create instance
        await conn.query(
            "INSERT INTO instances (id, product_id, quantity, wholesale, retail) VALUES (?, ?, ?, ?, ?)",
            [instanceId, product_id, quantity, wholesale, retail || null]
        );

        // 2. Create dept record
        await conn.query(
            "INSERT INTO dept (id, vendor_id, product_id, wholesale, quantity, total) VALUES (?, ?, ?, ?, ?, ?)",
            [deptId, vendor_id, product_id, wholesale, quantity, total]
        );

        await conn.commit();
        res.status(201).json({
            message: "Instance and dept created successfully",
            instanceId,
            deptId,
            total
        });
    } catch (err) {
        await conn.rollback();
        res.status(500).json({ error: err.message });
    } finally {
        conn.release();
    }
});

// UPDATE instance
router.put("/:id", async (req, res) => {
    try {
        const { id } = req.params;
        const { product_id, quantity, wholesale, retail } = req.body;

        const qtyNum = Number(quantity);
        const wholesaleNum = Number(wholesale);
        const retailNum = (retail === "" || retail == null) ? null : Number(retail);

        if (
            !product_id ||
            quantity === "" || quantity == null || Number.isNaN(qtyNum) ||
            wholesale === "" || wholesale == null || Number.isNaN(wholesaleNum) ||
            (retailNum !== null && Number.isNaN(retailNum))
        ) {
            return res.status(400).json({
                error: "product_id, valid quantity, and valid wholesale are required"
            });
        }

        const [result] = await db.query(
            "UPDATE instances SET product_id = ?, quantity = ?, wholesale = ?, retail = ? WHERE id = ?",
            [product_id, qtyNum, wholesaleNum, retailNum, id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ error: "Instance not found" });
        }
        res.json({ message: "Instance updated successfully" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE instance
router.delete("/:id", async (req, res) => {
    try {
        const { id } = req.params;
        const [result] = await db.query("DELETE FROM instances WHERE id = ?", [id]);

        if (result.affectedRows === 0) {
            return res.status(404).json({ error: "Instance not found" });
        }
        res.json({ message: "Instance deleted successfully" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
