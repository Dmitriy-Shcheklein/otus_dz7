const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

let isAvailable = true; // имитация работы службы доставки

// Healthcheck
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Проверка статуса
app.get('/status', (req, res) => {
  res.json({ isAvailable });
});

// Установка статуса доставки (для имитации недоступности)
app.post('/status', (req, res) => {
  const { value } = req.body || {};
  if (typeof value !== 'boolean') {
    return res.status(400).json({ error: 'value must be boolean' });
  }
  isAvailable = value;
  res.json({ isAvailable });
});

// Имитация доставки
app.post('/deliveries', (req, res) => {
  const { orderId } = req.body || {};
  if (!orderId) {
    return res.status(400).json({ error: 'orderId is required' });
  }
  const status = isAvailable ? 'success' : 'failed';
  res.status(200).json({ delivery: { orderId, status } });
});

// Отмена доставки
app.post('/deliveries/cancel', (req, res) => {
  const { orderId } = req.body || {};
  if (!orderId) {
    return res.status(400).json({ error: 'orderId is required' });
  }
  res.status(200).json({ delivery: { orderId, status: 'cancelled' } });
});

const port = Number(process.env.PORT || 3004);
app.listen(port, () => {
  console.log(`delivery-service listening on port ${port}`);
});
