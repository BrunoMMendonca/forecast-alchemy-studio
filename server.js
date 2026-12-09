import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import apiRoutes from './src/backend/api/index.js';

const mode = process.argv[2] || 'api';
const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use((req, res, next) => {
  req.requestId = crypto.randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  next();
});

// --- Main Application Entry Point ---

if (mode === 'api') {
  app.use('/api', apiRoutes);

  app.use('/api', (req, res) => {
    res.status(404).json({
      error: 'API route not found',
      method: req.method,
      path: req.originalUrl
    });
  });

  app.listen(PORT, () => {
    console.log(`Backend server running in API mode on http://localhost:${PORT}`);
    console.log('Authentication routes: /api/auth');
    console.log('API routes: /api');
  });
} else if (mode === 'worker') {
  // When in worker mode, the worker.js file should be run directly.
  // This server file's job is done. The package.json or start script
  // should run `node src/backend/worker.js`
  console.log('Starting worker... (This is a placeholder. The worker should be run as a separate process).');
} else {
  console.error(`Unknown mode: ${mode}. Use 'api' or 'worker'.`);
  process.exit(1);
}
