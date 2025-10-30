const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const { verifyDatabaseConnection, runMigrations, pool } = require('./db');
const { addOrderToSagaQueue, runSagaWorker } = require('./saga');

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

// Здоровье
app.get('/health', async (req, res) => {
    try {
        await verifyDatabaseConnection();
        res.status(200).json({ status: 'ok' });
    } catch (err) {
        res.status(500).json({ status: 'error', message: err.message });
    }
});

// Получить заказ по id (со статусами саги и товарами)
app.get('/orders/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Некорректный идентификатор заказа' });
    }
    try {
        const orderRes = await pool.query(
            'SELECT id, status, created_at FROM orders WHERE id=$1',
            [id]
        );
        if (orderRes.rowCount === 0) {
            return res.status(404).json({ error: 'Заказ не найден' });
        }
        const sagaRes = await pool.query(
            'SELECT payment_status, warehouse_status, delivery_status, saga_status, updated_at FROM order_saga WHERE order_id=$1',
            [id]
        );
        const itemsRes = await pool.query(
            'SELECT product_id FROM order_items WHERE order_id=$1 ORDER BY id',
            [id]
        );
        const order = orderRes.rows[0];
        const saga = sagaRes.rows[0] || null;
        const items = itemsRes.rows.map(r => r.product_id);
        res.json({ order: { ...order, items, saga } });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Получить только статусы саги по заказу
app.get('/orders/:id/status', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Некорректный идентификатор заказа' });
    }
    try {
        const orderRes = await pool.query('SELECT status FROM orders WHERE id=$1', [id]);
        if (orderRes.rowCount === 0) {
            return res.status(404).json({ error: 'Заказ не найден' });
        }
        const sagaRes = await pool.query(
            'SELECT payment_status, warehouse_status, delivery_status, saga_status, updated_at FROM order_saga WHERE order_id=$1',
            [id]
        );
        res.json({ orderStatus: orderRes.rows[0].status, saga: sagaRes.rows[0] || null });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Создать заказ с товарами
app.post('/orders', async (req, res) => {
    const { items } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Необходимо передать массив идентификаторов товаров: items' });
    }
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        // Создаем заказ
        const orderRes = await client.query(
            'INSERT INTO orders(status) VALUES($1) RETURNING id, status, created_at',
            ['create_pending']
        );
        const order = orderRes.rows[0];
        const orderId = order.id;
        // Вставляем товары в order_items
        const insertPromises = items.map(product_id =>
            client.query(
                'INSERT INTO order_items(order_id, product_id) VALUES($1, $2)',
                [orderId, product_id]
            )
        );
        await Promise.all(insertPromises);
        // Вставка записи о саге
        await client.query(
            'INSERT INTO order_saga(order_id) VALUES ($1)',
            [orderId]
        );
        await client.query('COMMIT');
        res.status(201).json({ id: order.id, order: { ...order, items } });
        // Запуск саги после ответа
        addOrderToSagaQueue(order.id);
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

const port = Number(process.env.PORT || 3001);

runMigrations()
    .then(() => {
        runSagaWorker();
        app.listen(port, () => {
            console.log(`order-service listening on port ${port}`);
        });
    })
    .catch((err) => {
        console.error('Migration failed:', err);
        process.exit(1);
    });


