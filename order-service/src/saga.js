// Простая in-memory очередь и worker для обработки шагов саги по заказу.
const { Queue, Worker } = require('bullmq');
const IORedis = require('ioredis');
const { pool } = require('./db');
const fetch = require('node-fetch');
require('dotenv').config();

const redisOptions = {
    host: process.env.REDIS_HOST || 'localhost',
    port: Number(process.env.REDIS_PORT || 6379),
    password: process.env.REDIS_PASSWORD || undefined,
    maxRetriesPerRequest: null
};

const connection = new IORedis(redisOptions);
const sagaQueue = new Queue('saga_queue', { connection });

function addOrderToSagaQueue(orderId) {
    return sagaQueue.add('orderSaga', { orderId });
}

function runSagaWorker() {
    const worker = new Worker('saga_queue', async (job) => {
        const { orderId } = job.data;
        await processSagaForOrder(orderId);
    }, { connection });
    worker.on('completed', job => {
        console.log('Saga for order завершена (BullMQ):', job.data.orderId);
    });
    worker.on('failed', (job, err) => {
        console.error('Saga for order ошибка (BullMQ):', job?.data?.orderId, err);
    });
}

/**
 * Атомарно обновляет статусы этапов в order_saga и orders по переданным полям
 * @param {number} orderId
 * @param {object} statuses - {payment_status, warehouse_status, delivery_status, saga_status, order_status}
 */
async function setOrderSagaCancelled(orderId, statuses) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const sagaFields = [];
        const sagaValues = [];
        let sagaIdx = 1;
        if (statuses.payment_status) {
            sagaFields.push(`payment_status=$${sagaIdx++}`);
            sagaValues.push(statuses.payment_status);
        }
        if (statuses.warehouse_status) {
            sagaFields.push(`warehouse_status=$${sagaIdx++}`);
            sagaValues.push(statuses.warehouse_status);
        }
        if (statuses.delivery_status) {
            sagaFields.push(`delivery_status=$${sagaIdx++}`);
            sagaValues.push(statuses.delivery_status);
        }
        if (statuses.saga_status) {
            sagaFields.push(`saga_status=$${sagaIdx++}`);
            sagaValues.push(statuses.saga_status);
        }
        if (sagaFields.length > 0) {
            sagaFields.push(`updated_at=NOW()`);
            await client.query(
                `UPDATE order_saga SET ${sagaFields.join(', ')} WHERE order_id=$${sagaIdx}`,
                [...sagaValues, orderId]
            );
        }
        if (statuses.order_status) {
            await client.query(
                `UPDATE orders SET status=$1 WHERE id=$2`,
                [statuses.order_status, orderId]
            );
        }
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

async function realPaymentService(orderId) {
    try {
        // адрес обращения внутри docker-compose сети
        const res = await Promise.race([
          fetch('http://payment-service:3002/payments', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId })
          }),
          delay(5000).then(() => { throw new Error('Timeout'); })
        ]);
        if (!res.ok) return false;
        const data = await res.json();
        return data && data.payment && data.payment.status === 'success';
    } catch (err) {
        console.error('payment-service error', err);
        return false;
    }
}

async function realWarehouseService(orderId) {
    try {
        const warehouseResponse = await fetch('http://warehouse-service:3003/reservations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId })
        });
        if (!warehouseResponse.ok) return false;
        const data = await warehouseResponse.json();
        return data && data.reservation && data.reservation.status === 'success';
    } catch (err) {
        console.error('warehouse-service error', err);
        return false;
    }
}

async function realDeliveryService(orderId) {
    try {
        const deliveryResponse = await fetch('http://delivery-service:3004/deliveries', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId })
        });
        if (!deliveryResponse.ok) return false;
        const data = await deliveryResponse.json();
        return data && data.delivery && data.delivery.status === 'success';
    } catch (err) {
        console.error('delivery-service error', err);
        return false;
    }
}

async function processSagaForOrder(orderId) {
    // 1. payment через payment-service
    await updateSagaStatus(orderId, { payment_status: 'in_progress' });
    await delay(500);
    const paymentSuccess = await realPaymentService(orderId);
    await updateSagaStatus(orderId, { payment_status: paymentSuccess ? 'success' : 'failed' });
    if (!paymentSuccess) {
        await setOrderSagaCancelled(orderId, {
            payment_status: 'failed',
            warehouse_status: 'cancelled',
            delivery_status: 'cancelled',
            saga_status: 'failed',
            order_status: 'failed'
          })
        return;
    }
    await updateSagaStatus(orderId, { warehouse_status: 'in_progress' });
    await delay(500);
    const warehouseSuccess = await realWarehouseService(orderId);
    await updateSagaStatus(orderId, { warehouse_status: warehouseSuccess ? 'success' : 'failed' });
    if (!warehouseSuccess) {
        // Откат оплаты в payment-service
        try {
            await fetch('http://payment-service:3002/payments/cancel', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ orderId })
            });
        } catch (err) {
            console.error('Ошибка вызова отмены оплаты в payment-service', err);
        }
        await setOrderSagaCancelled(orderId, {
            warehouse_status: 'failed',
            delivery_status: 'cancelled',
            saga_status: 'failed',
            order_status: 'failed',
            payment_status: 'cancelled',
          });
        return;
    }
    await updateSagaStatus(orderId, { delivery_status: 'in_progress' });
    await delay(500);
    const deliverySuccess = await realDeliveryService(orderId);
    await updateSagaStatus(orderId, { delivery_status: deliverySuccess ? 'success' : 'failed' });
    if (!deliverySuccess) {
        // Откат склада (warehouse cancellation) при неудаче бронирования курьера
        try {
            await fetch('http://warehouse-service:3003/warehouse/cancel', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ orderId })
            });
        } catch (err) {
            console.error('Ошибка вызова отмены бронирования на складе', err);
        }
        await setOrderSagaCancelled(orderId, {
            delivery_status: 'failed',
            saga_status: 'failed',
            order_status: 'failed',
            warehouse_status: 'cancelled',
            payment_status: 'cancelled',
        });
        return;
    }
    await finishOrderAndSaga(orderId);
}

async function updateSagaStatus(orderId, fields) {
    const keys = Object.keys(fields);
    if (!keys.length) return;
    const assignments = keys.map((k, idx) => `${k}=$${idx+1}`).join(', ');
    const values = [...Object.values(fields), orderId];
    await pool.query(
        `UPDATE order_saga SET ${assignments}, updated_at=NOW() WHERE order_id=$${values.length}`,
        values
    );
}

async function updateOrderStatus(orderId, status) {
    await pool.query('UPDATE orders SET status=$1 WHERE id=$2', [status, orderId]);
}

async function finishOrderAndSaga(orderId) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query(
            "UPDATE order_saga SET saga_status='success', updated_at=NOW() WHERE order_id=$1",
            [orderId]
        );
        await client.query(
            "UPDATE orders SET status='success' WHERE id=$1",
            [orderId]
        );
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = {
    addOrderToSagaQueue,
    runSagaWorker
};
