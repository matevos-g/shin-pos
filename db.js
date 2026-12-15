require("dotenv").config();
const mysql = require("mysql2");

// Create a connection pool
const pool = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    port: process.env.DB_PORT || 3306,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    authPlugins: {
        mysql_clear_password: () => () => process.env.DB_PASSWORD, // Workaround for authentication issues
    },
});

// Check database connection
pool.getConnection((err, connection) => {
    if (err) {
        console.error("❌ Database Connection Error:", err.code, "-", err.sqlMessage);
    } else {
        console.log("✅ Database Connected Successfully!");
        connection.release();
    }
});

module.exports = pool.promise();
