const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

let isSuccess = true;

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.get('/status', (req, res) => {
  res.json({ isSuccess });
});

app.post('/status', (req, res) => {
  const { value } = req.body || {};
  if (typeof value !== 'boolean') {
    return res.status(400).json({ error: 'value must be boolean' });
  }
  isSuccess = value;
  res.json({ isSuccess });
});

app.post('/payments', (req, res) => {
  const { orderId, amount } = req.body || {};
  if (!orderId) {
    return res.status(400).json({ error: 'orderId is required' });
  }
  const status = isSuccess ? 'success' : 'failed';
  res.status(200).json({ payment: { orderId, amount: amount ?? null, status } });
});

app.post('/payments/cancel', (req, res) => {
  const { orderId } = req.body || {};
  if (!orderId) {
    return res.status(400).json({ error: 'orderId is required' });
  }
  res.status(200).json({ payment: { orderId, status: 'cancelled' } });
});

const port = Number(process.env.PORT || 3002);
app.listen(port, () => {
  console.log(`payment-service listening on port ${port}`);
});