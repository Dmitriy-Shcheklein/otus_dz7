const { Pool } = require('pg');
const dotenv = require('dotenv');
const fs = require('fs');
const path = require('path');

dotenv.config();

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
    throw new Error('DATABASE_URL is not set. Please define it in your environment.');
}

const pool = new Pool({ connectionString: databaseUrl });

async function verifyDatabaseConnection() {
    const client = await pool.connect();
    try {
        await client.query('SELECT 1');
    } finally {
        client.release();
    }
}

async function runMigrations() {
    const client = await pool.connect();
    try {
        const migPath = path.resolve(__dirname, 'sql', '001_create_orders.sql');
        const sql = fs.readFileSync(migPath, 'utf8');
        await client.query(sql);
    } finally {
        client.release();
    }
}

module.exports = {
    pool,
    verifyDatabaseConnection,
    runMigrations,
};


