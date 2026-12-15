// routes/products.js
const express = require("express");
const router = express.Router();
const db = require("../db");
const { v4: uuidv4 } = require("uuid");

// GET all products
router.get("/", async (req, res) => {
    try {
        const [results] = await db.query("SELECT * FROM products ORDER BY name");
        res.json(results);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET product by ID
router.get("/:id", async (req, res) => {
    try {
        const { id } = req.params;
        const [results] = await db.query("SELECT * FROM products WHERE id = ?", [id]);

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
    try {
        const { name, distributor } = req.body;

        if (!name) {
            return res.status(400).json({ error: "Product name is required" });
        }

        const id = uuidv4();
        await db.query(
            "INSERT INTO products (id, name, distributor) VALUES (?, ?, ?)",
            [id, name, distributor || null]
        );

        res.status(201).json({ message: "Product created successfully", id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// UPDATE product
router.put("/:id", async (req, res) => {
    try {
        const { id } = req.params;
        const { name, distributor } = req.body;

        if (!name) {
            return res.status(400).json({ error: "Product name is required" });
        }

        const [result] = await db.query(
            "UPDATE products SET name = ?, distributor = ? WHERE id = ?",
            [name, distributor || null, id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ error: "Product not found" });
        }

        res.json({ message: "Product updated successfully" });
    } catch (err) {
        res.status(500).json({ error: err.message });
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
