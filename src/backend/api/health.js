import express from 'express';
import { pgPool } from '../db.js';
import { collectOperationalMetrics, renderPrometheusMetrics } from '../monitoring.js';
import { authenticateToken, requireSuperAdmin } from '../auth.js';

const router = express.Router();

// Health check endpoint
router.get('/health/live', (req, res) => {
  res.json({
    status: 'alive',
    timestamp: new Date().toISOString()
  });
});

router.get('/health/ready', async (req, res) => {
  try {
    await pgPool.query('SELECT 1');
    const metrics = await collectOperationalMetrics();
    const body = {
      status: metrics.ready ? 'ready' : 'not_ready',
      timestamp: new Date().toISOString(),
      database: 'connected'
    };
    res.status(metrics.ready ? 200 : 503).json(body);
  } catch (error) {
    console.error('Readiness check failed:', error);
    res.status(503).json({
      status: 'not_ready',
      timestamp: new Date().toISOString(),
      database: 'disconnected'
    });
  }
});

router.get('/health', async (req, res) => {
  try {
    await pgPool.query('SELECT 1');
    res.json({
      status: 'healthy',
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(503).json({
      status: 'unhealthy',
      timestamp: new Date().toISOString()
    });
  }
});

const protectMetrics = (req, res, next) => {
  const configuredToken = process.env.MONITORING_BEARER_TOKEN;
  const authorization = req.headers.authorization || '';
  if (configuredToken && authorization === `Bearer ${configuredToken}`) return next();
  return authenticateToken(req, res, () => requireSuperAdmin(req, res, next));
};

router.get('/metrics', protectMetrics, async (req, res) => {
  try {
    const metrics = await collectOperationalMetrics();
    res.type('text/plain; version=0.0.4').send(renderPrometheusMetrics(metrics));
  } catch (error) {
    console.error('Metrics collection failed:', error);
    res.status(503).type('text/plain').send('# metrics unavailable\n');
  }
});

// Database schema endpoint
router.get('/schema', (req, res, next) => {
  if (process.env.ENABLE_SCHEMA_ENDPOINT !== 'true') {
    return res.status(404).json({ error: 'Schema inspection is disabled.' });
  }
  return authenticateToken(req, res, () => requireSuperAdmin(req, res, next));
}, async (req, res) => {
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
