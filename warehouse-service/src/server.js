const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

let isAvailable = true; // имитируем успешность операций склада

// Healthcheck
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Проверка статуса склада
app.get('/status', (req, res) => {
  res.json({ isAvailable });
});

// Установка статуса склада (например, для тестирования отказов)
app.post('/status', (req, res) => {
  const { value } = req.body || {};
  if (typeof value !== 'boolean') {
    return res.status(400).json({ error: 'value must be boolean' });
  }
  isAvailable = value;
  res.json({ isAvailable });
});

// Резервация товара на складе
app.post('/reservations', (req, res) => {
  const { orderId } = req.body || {};
  if (!orderId) {
    return res.status(400).json({ error: 'orderId is required' });
  }
  const status = isAvailable ? 'success' : 'failed';
  res.status(200).json({ reservation: { orderId, status } });
});

// Снятие резервации
app.post('/reservations/cancel', (req, res) => {
  const { orderId, itemId } = req.body || {};
  if (!orderId || !itemId) {
    return res.status(400).json({ error: 'orderId and itemId are required' });
  }
  res.status(200).json({ reservation: { orderId, itemId, status: 'cancelled' } });
});

const port = Number(process.env.PORT || 3003);
app.listen(port, () => {
  console.log(`warehouse-service listening on port ${port}`);
});
