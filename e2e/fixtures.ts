import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { pgPool } from '../src/backend/db.js';

export interface ForecastTenantFixture {
  companyId: number;
  divisionId: number;
  salesZoneId: number;
  userId: number;
  token: string;
}

export interface AdminPortalFixture {
  platformCompanyId: number;
  targetCompanyId: number;
  targetCompanyName: string;
  adminUserId: number;
  customerUserId: number;
  customerUsername: string;
  token: string;
}

export async function createAdminPortalFixture(): Promise<AdminPortalFixture> {
  const suffix = crypto.randomUUID();
  const platformCompany = await pgPool.query(
    `INSERT INTO companies (name, setup_completed, setup_wizard_accessible)
     VALUES ($1, TRUE, TRUE) RETURNING id`,
    [`E2E Platform ${suffix}`]
  );
  const targetCompanyName = `E2E Support Customer ${suffix}`;
  const targetCompany = await pgPool.query(
    `INSERT INTO companies (name, setup_completed, setup_wizard_accessible)
     VALUES ($1, TRUE, TRUE) RETURNING id`,
    [targetCompanyName]
  );
  const platformCompanyId = platformCompany.rows[0].id;
  const targetCompanyId = targetCompany.rows[0].id;
  const admin = await pgPool.query(
    `INSERT INTO users (
       company_id, username, email, password_hash, is_active,
       setup_completed, is_super_admin
     ) VALUES ($1, $2, $3, 'e2e-only', TRUE, TRUE, TRUE)
     RETURNING id`,
    [platformCompanyId, `platform_${suffix}`, `platform-${suffix}@example.test`]
  );
  const customerUsername = `customer_${suffix}`;
  const customer = await pgPool.query(
    `INSERT INTO users (
       company_id, username, email, password_hash, is_active,
       setup_completed, is_super_admin, login_attempts, locked_until
     ) VALUES ($1, $2, $3, 'e2e-only', TRUE, TRUE, FALSE, 5,
               CURRENT_TIMESTAMP + INTERVAL '1 hour')
     RETURNING id`,
    [targetCompanyId, customerUsername, `customer-${suffix}@example.test`]
  );
  const adminUserId = admin.rows[0].id;
  const customerUserId = customer.rows[0].id;
  await pgPool.query(
    `INSERT INTO user_roles (user_id, company_id, role_type, is_active, created_by)
     VALUES ($1, $2, 'company_admin', TRUE, $1),
            ($3, $4, 'company_admin', TRUE, $3)`,
    [adminUserId, platformCompanyId, customerUserId, targetCompanyId]
  );
  const division = await pgPool.query(
    `INSERT INTO divisions (company_id, name, is_active, created_by)
     VALUES ($1, 'Support portfolio', TRUE, $2) RETURNING id`,
    [targetCompanyId, customerUserId]
  );
  const zone = await pgPool.query(
    `INSERT INTO sales_zones (company_id, name, is_active, created_by)
     VALUES ($1, 'Support zone', TRUE, $2) RETURNING id`,
    [targetCompanyId, customerUserId]
  );
  await pgPool.query(
    `INSERT INTO division_sales_zones (
       company_id, division_id, sales_zone_id, is_active, assigned_by
     ) VALUES ($1, $2, $3, TRUE, $4)`,
    [targetCompanyId, division.rows[0].id, zone.rows[0].id, customerUserId]
  );
  await pgPool.query(
    `INSERT INTO dataset_sources (
       company_id, division_id, sales_zone_id, name, created_by
     ) VALUES ($1, $2, $3, 'Missing version source', $4)`,
    [targetCompanyId, division.rows[0].id, zone.rows[0].id, customerUserId]
  );
  const token = jwt.sign(
    { userId: adminUserId },
    process.env.JWT_SECRET || 'your-secret-key-change-in-production',
    { expiresIn: '30m' }
  );
  await pgPool.query(
    `INSERT INTO user_sessions (user_id, session_token, refresh_token, expires_at)
     VALUES ($1, $2, $3, CURRENT_TIMESTAMP + INTERVAL '30 minutes')`,
    [adminUserId, token, crypto.randomBytes(32).toString('hex')]
  );
  return {
    platformCompanyId,
    targetCompanyId,
    targetCompanyName,
    adminUserId,
    customerUserId,
    customerUsername,
    token,
  };
}

export async function createForecastTenantFixture(): Promise<ForecastTenantFixture> {
  const suffix = crypto.randomUUID();
  const company = await pgPool.query(
    `INSERT INTO companies (
       name, setup_completed, setup_wizard_accessible
     ) VALUES ($1, TRUE, TRUE)
     RETURNING id`,
    [`E2E Forecast Workflow ${suffix}`]
  );
  const companyId = company.rows[0].id;
  const user = await pgPool.query(
    `INSERT INTO users (
       company_id, username, email, password_hash, is_active,
       setup_completed, is_super_admin
     ) VALUES ($1, $2, $3, 'e2e-only', TRUE, TRUE, TRUE)
     RETURNING id`,
    [companyId, `e2e_${suffix}`, `e2e-${suffix}@example.test`]
  );
  const userId = user.rows[0].id;
  await pgPool.query(
    `INSERT INTO user_roles (
       user_id, company_id, role_type, is_active, created_by
     ) VALUES ($1, $2, 'company_admin', TRUE, $1)`,
    [userId, companyId]
  );
  const division = await pgPool.query(
    `INSERT INTO divisions (
       company_id, name, description, is_active, created_by
     ) VALUES ($1, 'Beverages', 'Browser E2E portfolio', TRUE, $2)
     RETURNING id`,
    [companyId, userId]
  );
  const divisionId = division.rows[0].id;
  const zone = await pgPool.query(
    `INSERT INTO sales_zones (
       company_id, name, country_code, is_active, created_by
     ) VALUES ($1, 'Portugal', 'PT', TRUE, $2)
     RETURNING id`,
    [companyId, userId]
  );
  const salesZoneId = zone.rows[0].id;
  await pgPool.query(
    `INSERT INTO division_sales_zones (
       company_id, division_id, sales_zone_id, is_active, assigned_by
     ) VALUES ($1, $2, $3, TRUE, $4)`,
    [companyId, divisionId, salesZoneId, userId]
  );
  await pgPool.query(
    `INSERT INTO company_settings (company_id, key, value, updated_by)
     VALUES ($1, 'organization_structure', $2, $3)`,
    [
      companyId,
      {
        hasMultipleDivisions: false,
        hasMultipleSalesZones: false,
        divisionUploadStyle: 'combined',
        salesZoneUploadStyle: 'combined',
        importLevel: 'company',
        divisionCsvType: 'withDivisionColumn',
        aggregatableFields: [
          { id: 'brand', name: 'Brand', datasetColumn: 'Brand' },
        ],
      },
      userId,
    ]
  );
  const brandDefinition = await pgPool.query(
    `INSERT INTO aggregatable_field_defs (
       company_id, field_name, field_type, created_by
     ) VALUES ($1, 'Brand', 'aggregatable', $2)
     RETURNING id`,
    [companyId, userId]
  );
  await pgPool.query(
    `INSERT INTO dataset_aggregatable_field_map (
       company_id, field_def_id, dataset_column, created_by
     ) VALUES ($1, $2, 'Brand', $3)`,
    [companyId, brandDefinition.rows[0].id, userId]
  );
  const token = jwt.sign(
    { userId },
    process.env.JWT_SECRET || 'your-secret-key-change-in-production',
    { expiresIn: '30m' }
  );
  await pgPool.query(
    `INSERT INTO user_sessions (
       user_id, session_token, refresh_token, expires_at
     ) VALUES ($1, $2, $3, NOW() + INTERVAL '30 minutes')`,
    [userId, token, crypto.randomBytes(32).toString('hex')]
  );
  return { companyId, divisionId, salesZoneId, userId, token };
}

export async function deleteForecastTenantFixture(companyId: number) {
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    const users = await client.query(
      'SELECT id FROM users WHERE company_id = $1',
      [companyId]
    );
    const userIds = users.rows.map(row => row.id);
    await client.query(`SET LOCAL session_replication_role = 'replica'`);

    if (userIds.length > 0) {
      const userScopedTables = await client.query(
        `SELECT column_info.table_name
         FROM information_schema.columns column_info
         JOIN information_schema.tables table_info
           ON table_info.table_schema = column_info.table_schema
          AND table_info.table_name = column_info.table_name
          AND table_info.table_type = 'BASE TABLE'
         WHERE column_info.table_schema = 'public' AND column_info.column_name = 'user_id'
           AND column_info.table_name NOT IN (
             SELECT table_name
             FROM information_schema.columns
             WHERE table_schema = 'public' AND column_name = 'company_id'
           )
         ORDER BY column_info.table_name`
      );
      for (const { table_name: tableName } of userScopedTables.rows) {
        await client.query(
          `DELETE FROM "${tableName}" WHERE user_id = ANY($1::int[])`,
          [userIds]
        );
      }
    }

    const companyScopedTables = await client.query(
      `SELECT DISTINCT column_info.table_name
       FROM information_schema.columns column_info
       JOIN information_schema.tables table_info
         ON table_info.table_schema = column_info.table_schema
        AND table_info.table_name = column_info.table_name
        AND table_info.table_type = 'BASE TABLE'
       WHERE column_info.table_schema = 'public'
         AND column_info.column_name = 'company_id'
         AND column_info.table_name <> 'companies'
       ORDER BY column_info.table_name`
    );
    for (const { table_name: tableName } of companyScopedTables.rows) {
      await client.query(
        `DELETE FROM "${tableName}" WHERE company_id = $1`,
        [companyId]
      );
    }
    await client.query('DELETE FROM companies WHERE id = $1', [companyId]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
