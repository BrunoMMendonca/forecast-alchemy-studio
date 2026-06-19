import { pgPool } from './db.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function initializeDatabase() {
  try {
    console.log('Initializing PostgreSQL database...');
    
    const migrationsTableExists = await pgPool.query(
      `SELECT to_regclass('public.schema_migrations') IS NOT NULL AS exists`
    );
    let legacyRetirementApplied = false;
    if (migrationsTableExists.rows[0].exists) {
      const retirement = await pgPool.query(
        `SELECT 1 FROM schema_migrations
         WHERE filename = '20260619_retire_legacy_cycle_dataset_schema.sql'`
      );
      legacyRetirementApplied = retirement.rowCount > 0;
    }
    if (!legacyRetirementApplied) {
      const schemaPath = path.resolve(__dirname, '../../database/schema.sql');
      const schemaSQL = fs.readFileSync(schemaPath, 'utf-8');
      await pgPool.query(schemaSQL);
    } else {
      console.log('Legacy bootstrap skipped: retirement migration is already applied.');
    }

    const migrationsDirectory = path.resolve(__dirname, '../../database/migrations');
    await pgPool.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         filename TEXT PRIMARY KEY,
         applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
       )`
    );
    const migrationFiles = fs.readdirSync(migrationsDirectory)
      .filter(file => file.endsWith('.sql'))
      .sort();
    for (const migrationFile of migrationFiles) {
      const applied = await pgPool.query(
        'SELECT 1 FROM schema_migrations WHERE filename = $1',
        [migrationFile]
      );
      if (applied.rows.length > 0) continue;
      const migrationSQL = fs.readFileSync(
        path.join(migrationsDirectory, migrationFile),
        'utf-8'
      );
      const client = await pgPool.connect();
      try {
        await client.query('BEGIN');
        await client.query(migrationSQL);
        await client.query(
          'INSERT INTO schema_migrations (filename) VALUES ($1)',
          [migrationFile]
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
      console.log(`Applied migration: ${migrationFile}`);
    }
    
    console.log('✅ PostgreSQL database schema initialized successfully!');
    
    // Test the connection
    const result = await pgPool.query('SELECT NOW() as current_time');
    console.log('Database connection test successful:', result.rows[0]);
    
  } catch (error) {
    console.error('❌ Error initializing PostgreSQL database:', error);
    process.exit(1);
  } finally {
    await pgPool.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  initializeDatabase();
}

export { initializeDatabase }; 
