const fs = require("fs");
const path = require("path");
const db = require("../db");

const MIGRATIONS_DIR = path.join(__dirname, "..", "migrations");

/**
 * Split a SQL file into executable statements, stripping line comments.
 * @param {string} sql
 * @returns {string[]}
 */
function splitStatements(sql) {
    const cleaned = sql
        .split(/\r?\n/)
        .filter(line => !line.trim().startsWith("--"))
        .join("\n");
    return cleaned
        .split(";")
        .map(s => s.trim())
        .filter(Boolean);
}

/**
 * Apply all pending SQL migrations in migrations/*.sql idempotently.
 */
async function runMigrations() {
    await db.query(`
        CREATE TABLE IF NOT EXISTS \`schema_migrations\` (
            \`id\` varchar(100) NOT NULL,
            \`applied_at\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (\`id\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
    `);

    if (!fs.existsSync(MIGRATIONS_DIR)) {
        console.log("No migrations directory found; skipping.");
        return;
    }

    const files = fs
        .readdirSync(MIGRATIONS_DIR)
        .filter(f => f.endsWith(".sql"))
        .sort();

    const [appliedRows] = await db.query("SELECT id FROM schema_migrations");
    const appliedSet = new Set(appliedRows.map(r => r.id));

    for (const file of files) {
        if (appliedSet.has(file)) {
            console.log(`⏭️  Migration already applied: ${file}`);
            continue;
        }

        const fullPath = path.join(MIGRATIONS_DIR, file);
        const sql = fs.readFileSync(fullPath, "utf8");
        const statements = splitStatements(sql);

        const conn = await db.getConnection();
        try {
            for (const stmt of statements) {
                await conn.query(stmt);
            }
            await conn.query("INSERT INTO schema_migrations (id) VALUES (?)", [file]);
            console.log(`✅ Applied migration: ${file} (${statements.length} statements)`);
        } finally {
            conn.release();
        }
    }
}

if (require.main === module) {
    runMigrations()
        .then(async () => {
            await db.end();
            process.exit(0);
        })
        .catch(async err => {
            console.error("❌ Migration failed:", err);
            await db.end().catch(() => {});
            process.exit(1);
        });
}

module.exports = { runMigrations };

