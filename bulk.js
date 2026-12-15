const fs = require("fs");
const { v4: uuidv4 } = require("uuid");
const mysql = require("mysql2/promise");
const csv = require("csv-parser");

async function main() {
    const db = mysql.createPool({
        host: "localhost",
        user: "root",
        password: "matos1984",
        database: "pos",
    });

    const results = [];

    fs.createReadStream("products.csv")
        .pipe(csv())
        .on("data", (row) => results.push(row))
        .on("end", async () => {
            for (const row of results) {
                const { Quantity, Wholesale, Name } = row;

                const [product] = await db.execute(
                    "SELECT id FROM products WHERE name = ? LIMIT 1",
                    [Name.trim()]
                );

                if (product.length === 0) {
                    console.warn(`⚠️ Product not found: ${Name}`);
                    continue;
                }

                const productId = product[0].id;
                const instanceId = uuidv4();

                const parsedWholesale = parseFloat(String(Wholesale).replace(/[^\d.]/g, "")) || 0;
                const parsedQuantity = parseInt(String(Quantity).replace(/[^\d]/g, "")) || 0;

                await db.execute(
                    "INSERT INTO instances (id, product_id, quantity, wholesale) VALUES (?, ?, ?, ?)",
                    [instanceId, productId, parsedQuantity, parsedWholesale]
                );

                console.log(`✅ Inserted ${Name} → instance ${instanceId}`);
            }

            console.log("🎉 All done!");
            await db.end();
        });
}

main().catch((err) => console.error("💥 Error:", err));
