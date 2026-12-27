// routes/products.js
const express = require("express");
const router = express.Router();
const db = require("../db");
const { v4: uuidv4 } = require("uuid");
const { deriveDefaultProductCode } = require("../services/hdm/receiptBuilder");
const { classifyProductAdg } = require("../utils/assignAdgCodes");

function normalizeFiscalFields(body, productId) {
    const defaultUnit = process.env.HDM_DEFAULT_UNIT || "հատ";
    const defaultDep = Number(process.env.HDM_DEFAULT_DEP || 1);
    const autoAdg = body.name ? classifyProductAdg(body.name).code : (process.env.HDM_DEFAULT_ADG_CODE || null);

    const productCode = body.product_code ? String(body.product_code).trim().slice(0, 50) : deriveDefaultProductCode(productId);
    const adgCode = body.adg_code ? String(body.adg_code).trim().slice(0, 20) : autoAdg;
    const unit = body.unit ? String(body.unit).trim().slice(0, 50) : defaultUnit;
    const depId = body.dep_id != null && body.dep_id !== "" ? Number(body.dep_id) : defaultDep;

    return { productCode, adgCode, unit, depId };
}

// GET all products (with sidecar fiscal metadata)
router.get("/", async (req, res) => {
    try {
        const defaultUnit = process.env.HDM_DEFAULT_UNIT || "հատ";
        const defaultDep = Number(process.env.HDM_DEFAULT_DEP || 1);
        const [results] = await db.query(`
            SELECT p.*,
                   m.product_code,
                   m.adg_code,
                   COALESCE(m.unit, ?) AS unit,
                   COALESCE(m.dep_id, ?) AS dep_id
            FROM products p
            LEFT JOIN product_fiscal_meta m ON p.id = m.product_id
            ORDER BY p.name
        `, [defaultUnit, defaultDep]);
        res.json(results);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET product by ID
router.get("/:id", async (req, res) => {
    try {
        const { id } = req.params;
        const defaultUnit = process.env.HDM_DEFAULT_UNIT || "հատ";
        const defaultDep = Number(process.env.HDM_DEFAULT_DEP || 1);
        const [results] = await db.query(`
            SELECT p.*,
                   m.product_code,
                   m.adg_code,
                   COALESCE(m.unit, ?) AS unit,
                   COALESCE(m.dep_id, ?) AS dep_id
            FROM products p
            LEFT JOIN product_fiscal_meta m ON p.id = m.product_id
            WHERE p.id = ?
        `, [defaultUnit, defaultDep, id]);

        if (results.length === 0) {
            return res.status(404).json({ error: "Product not found" });
        }
        res.json(results[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// CREATE product (UUID generated here)
router.post("/", async (req, res) => {
    const conn = await db.getConnection();
    try {
        const { name, distributor } = req.body;

        if (!name) {
            return res.status(400).json({ error: "Product name is required" });
        }

        const id = uuidv4();
        const { productCode, adgCode, unit, depId } = normalizeFiscalFields(req.body, id);

        await conn.beginTransaction();
        await conn.query(
            "INSERT INTO products (id, name, distributor) VALUES (?, ?, ?)",
            [id, name, distributor || null]
        );
        await conn.query(
            `INSERT INTO product_fiscal_meta (product_id, product_code, adg_code, unit, dep_id)
             VALUES (?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               product_code = VALUES(product_code),
               adg_code = VALUES(adg_code),
               unit = VALUES(unit),
               dep_id = VALUES(dep_id)`,
            [id, productCode, adgCode, unit, depId]
        );
        await conn.commit();

        res.status(201).json({ message: "Product created successfully", id });
    } catch (err) {
        await conn.rollback();
        res.status(500).json({ error: err.message });
    } finally {
        conn.release();
    }
});

// UPDATE product
router.put("/:id", async (req, res) => {
    const conn = await db.getConnection();
    try {
        const { id } = req.params;
        const { name, distributor } = req.body;

        if (!name) {
            return res.status(400).json({ error: "Product name is required" });
        }

        await conn.beginTransaction();
        const [result] = await conn.query(
            "UPDATE products SET name = ?, distributor = ? WHERE id = ?",
            [name, distributor || null, id]
        );

        if (result.affectedRows === 0) {
            await conn.rollback();
            return res.status(404).json({ error: "Product not found" });
        }

        const { productCode, adgCode, unit, depId } = normalizeFiscalFields(req.body, id);
        await conn.query(
            `INSERT INTO product_fiscal_meta (product_id, product_code, adg_code, unit, dep_id)
             VALUES (?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               product_code = VALUES(product_code),
               adg_code = VALUES(adg_code),
               unit = VALUES(unit),
               dep_id = VALUES(dep_id)`,
            [id, productCode, adgCode, unit, depId]
        );
        await conn.commit();

        res.json({ message: "Product updated successfully", adg_code: adgCode });
    } catch (err) {
        await conn.rollback();
        res.status(500).json({ error: err.message });
    } finally {
        conn.release();
    }
});

// DELETE product
router.delete("/:id", async (req, res) => {
    try {
        const { id } = req.params;
        const [result] = await db.query("DELETE FROM products WHERE id = ?", [id]);

        if (result.affectedRows === 0) {
            return res.status(404).json({ error: "Product not found" });
        }

        res.json({ message: "Product deleted successfully" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
