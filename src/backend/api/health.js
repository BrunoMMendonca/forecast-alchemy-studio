import express from 'express';
import { pgPool } from '../db.js';
import { collectOperationalMetrics, renderPrometheusMetrics } from '../monitoring.js';

const router = express.Router();

// Health check endpoint
router.get('/health/live', (req, res) => {
  res.json({
    status: 'alive',
    timestamp: new Date().toISOString(),
    uptimeSeconds: process.uptime(),
    version: process.env.npm_package_version || '1.0.0'
  });
});

router.get('/health/ready', async (req, res) => {
  try {
    await pgPool.query('SELECT 1');
    const metrics = await collectOperationalMetrics();
    const body = {
      status: metrics.ready ? 'ready' : 'not_ready',
      timestamp: new Date().toISOString(),
      database: 'connected',
      workers: metrics.workers,
      queue: {
        pending: metrics.queueDepth.pending,
        running: metrics.queueDepth.running,
        staleLeases: metrics.staleLeases,
      }
    };
    res.status(metrics.ready ? 200 : 503).json(body);
  } catch (error) {
    console.error('Readiness check failed:', error);
    res.status(503).json({
      status: 'not_ready',
      timestamp: new Date().toISOString(),
      database: 'disconnected',
      error: error.message
    });
  }
});

router.get('/health', async (req, res) => {
  try {
    await pgPool.query('SELECT 1');
    res.json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      database: 'connected',
      version: process.env.npm_package_version || '1.0.0'
    });
  } catch (error) {
    res.status(503).json({
      status: 'unhealthy',
      timestamp: new Date().toISOString(),
      database: 'disconnected',
      error: error.message
    });
  }
});

router.get('/metrics', async (req, res) => {
  try {
    const metrics = await collectOperationalMetrics();
    res.type('text/plain; version=0.0.4').send(renderPrometheusMetrics(metrics));
  } catch (error) {
    console.error('Metrics collection failed:', error);
    res.status(503).type('text/plain').send('# metrics unavailable\n');
  }
});

// Database schema endpoint
router.get('/schema', async (req, res) => {
  try {
    const tables = [
      'users', 'companies', 'divisions', 'sales_zones', 'division_sales_zones', 'datasets',
      'optimization_jobs', 'optimization_results', 'sop_cycles', 'sop_cycle_configs',
      'sales_zones', 'division_sales_zones', 'dataset_sources',
      'forecast_cycle_zones', 'forecast_zone_finalizations',
      'aggregatable_field_defs', 'dataset_aggregatable_field_map'
    ];
    
    const schema = {};
    
    for (const table of tables) {
      try {
        const result = await pgPool.query(`
          SELECT column_name, data_type, is_nullable, column_default
          FROM information_schema.columns 
          WHERE table_name = $1
          ORDER BY ordinal_position
        `, [table]);
        
        schema[table] = result.rows;
      } catch (error) {
        console.error(`Error getting schema for table ${table}:`, error);
        schema[table] = { error: 'Table not found or access denied' };
      }
    }
    
    res.json(schema);
  } catch (error) {
    console.error('Schema endpoint failed:', error);
    res.status(500).json({ error: 'Failed to get schema' });
  }
});

export default router; 
