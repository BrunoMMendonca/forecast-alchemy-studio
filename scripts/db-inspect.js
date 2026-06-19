import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const { Pool } = pg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  host: process.env.DATABASE_URL ? undefined : (process.env.PGHOST || 'localhost'),
  port: process.env.DATABASE_URL ? undefined : Number(process.env.PGPORT || 5432),
  database: process.env.DATABASE_URL ? undefined : (process.env.PGDATABASE || 'forecast_alchemy'),
  user: process.env.DATABASE_URL ? undefined : (process.env.PGUSER || 'postgres'),
  password: process.env.DATABASE_URL ? undefined : (process.env.PGPASSWORD || ''),
  connectionTimeoutMillis: 3000,
});

const coreTables = [
  'companies',
  'users',
  'user_roles',
  'user_sessions',
  'company_admins',
  'divisions',
  'sales_zones',
  'division_sales_zones',
  'skus',
  'datasets',
  'time_series_data',
  'optimization_jobs',
  'optimization_results',
  'forecasts',
  'sop_cycles',
  'sop_cycle_configs',
  'aggregatable_field_defs',
  'dataset_aggregatable_field_map',
];

async function tableExists(tableName) {
  const result = await pool.query(
    `SELECT EXISTS (
       SELECT 1
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = $1
     ) AS exists`,
    [tableName],
  );

  return result.rows[0].exists;
}

async function getRowCount(tableName) {
  if (!/^[a-z_][a-z0-9_]*$/.test(tableName)) {
    throw new Error(`Invalid table name: ${tableName}`);
  }

  const result = await pool.query(`SELECT COUNT(*)::int AS count FROM "${tableName}"`);
  return result.rows[0].count;
}

async function getColumns(tableName) {
  const result = await pool.query(
    `SELECT column_name, data_type, is_nullable, column_default
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1
     ORDER BY ordinal_position`,
    [tableName],
  );

  return result.rows;
}

async function inspectDatabase() {
  const client = await pool.connect();

  try {
    const connection = await client.query(`
      SELECT
        current_database() AS database,
        current_user AS user,
        inet_server_addr() AS host,
        inet_server_port() AS port,
        version() AS version
    `);

    console.log('Database connection');
    console.table(connection.rows);

    const rows = [];

    for (const table of coreTables) {
      const exists = await tableExists(table);
      rows.push({
        table,
        exists,
        rows: exists ? await getRowCount(table) : null,
      });
    }

    console.log('\nCore tables');
    console.table(rows);

    const requestedTable = process.argv[2];
    if (requestedTable && !/^[a-z_][a-z0-9_]*$/.test(requestedTable)) {
      throw new Error(`Invalid table name: ${requestedTable}`);
    }
    const tablesToDescribe = requestedTable ? [requestedTable] : coreTables.filter(t => rows.find(r => r.table === t)?.exists);

    for (const table of tablesToDescribe) {
      if (!(await tableExists(table))) {
        console.log(`\n${table}: missing`);
        continue;
      }

      console.log(`\n${table} columns`);
      console.table(await getColumns(table));
    }
  } finally {
    client.release();
    await pool.end();
  }
}

inspectDatabase().catch(error => {
  console.error('Database inspection failed:', error.message);
  process.exit(1);
});
