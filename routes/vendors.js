const express = require("express");
const router = express.Router();
const db = require("../db");
const { v4: uuidv4 } = require("uuid");

// GET all vendors
router.get("/", async (req, res) => {
    try {
        const [results] = await db.query("SELECT * FROM vendors ORDER BY name");
        res.json(results);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET vendor by ID
router.get("/:id", async (req, res) => {
    try {
        const { id } = req.params;
        const [results] = await db.query("SELECT * FROM vendors WHERE id = ?", [id]);

        if (results.length === 0) {
            return res.status(404).json({ error: "Vendor not found" });
        }
        res.json(results[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// CREATE vendor (UUID auto-generated here)
router.post("/", async (req, res) => {
    try {
        const { name } = req.body;
        if (!name) return res.status(400).json({ error: "name is required" });

        const id = uuidv4();
        await db.query("INSERT INTO vendors (id, name) VALUES (?, ?)", [id, name]);

        res.status(201).json({ message: "Vendor created successfully", id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// UPDATE vendor
router.put("/:id", async (req, res) => {
    try {
        const { id } = req.params;
        const { name } = req.body;
        if (!name) return res.status(400).json({ error: "name is required" });

        const [result] = await db.query("UPDATE vendors SET name = ? WHERE id = ?", [name, id]);

        if (result.affectedRows === 0) {
            return res.status(404).json({ error: "Vendor not found" });
        }
        res.json({ message: "Vendor updated successfully" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE vendor
router.delete("/:id", async (req, res) => {
    try {
        const { id } = req.params;
        const [result] = await db.query("DELETE FROM vendors WHERE id = ?", [id]);

        if (result.affectedRows === 0) {
            return res.status(404).json({ error: "Vendor not found" });
        }
        res.json({ message: "Vendor deleted successfully" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
