import crypto from 'node:crypto';
import express from 'express';
import { authenticateToken, requireSuperAdmin } from '../auth.js';
import { pgPool } from '../db.js';
import { collectOperationalMetrics } from '../monitoring.js';
import { createArtifactStorage } from '../artifacts/index.js';
import { recordAdminAudit } from '../adminAudit.js';

const router = express.Router();
router.use(authenticateToken);
router.use((req, res, next) => {
  const startedAt = Date.now();
  let responseCode = null;
  const originalJson = res.json.bind(res);
  res.json = payload => {
    responseCode = payload?.code || payload?.error || null;
    return originalJson(payload);
  };
  res.on('finish', () => {
    if (res.statusCode < 400) return;
    recordAdminAudit({
      req,
      companyId: req.adminAuditCompanyId
        || numberId(req.params?.companyId ?? req.body?.companyId ?? req.query?.companyId)
        || (req.user?.is_super_admin ? null : req.user?.company_id),
      action: `admin.request.${res.statusCode === 401 || res.statusCode === 403 ? 'denied' : 'failed'}`,
      resourceType: 'api_route',
      resourceId: req.originalUrl,
      reason: String(req.body?.reason || '').trim() || null,
      outcome: res.statusCode === 401 || res.statusCode === 403 ? 'denied' : 'failed',
      details: {
        method: req.method,
        statusCode: res.statusCode,
        responseCode,
        durationMs: Date.now() - startedAt,
        requestBody: req.body || {},
      },
    });
  });
  next();
});
router.use(requireSuperAdmin);

const allowedRoles = new Set([
  'company_admin',
  'division_admin',
  'sales_zone_admin',
  'analyst',
  'viewer',
]);
const terminalJobStatuses = new Set(['completed', 'failed', 'cancelled', 'skipped']);

const numberId = value => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const pageLimit = value => Math.min(100, Math.max(1, Number(value) || 50));
const cleanSearch = value => String(value || '').trim().slice(0, 200);

const requireReason = req => {
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 10 || reason.length > 1000) {
    const error = new Error('A reason between 10 and 1000 characters is required.');
    error.statusCode = 400;
    throw error;
  }
  return reason;
};

const sendError = (res, error, fallback) => {
  const status = error.statusCode || 500;
  if (status >= 500) console.error(`[admin] ${fallback}:`, error);
  return res.status(status).json({ error: status >= 500 ? fallback : error.message });
};

async function getCompany(companyId, queryable = pgPool, lock = false) {
  const result = await queryable.query(
    `SELECT id, name, description, country, company_size, timezone, currency,
            setup_completed, setup_wizard_accessible, is_active, created_at,
            updated_at, suspended_at, suspended_by, suspension_reason
     FROM companies
     WHERE id = $1${lock ? ' FOR UPDATE' : ''}`,
    [companyId]
  );
  return result.rows[0] || null;
}

async function validateRoleAssignments(companyId, assignments, queryable = pgPool) {
  if (!Array.isArray(assignments) || assignments.length === 0) {
    const error = new Error('At least one role assignment is required.');
    error.statusCode = 400;
    throw error;
  }
  const normalized = [];
  const keys = new Set();
  for (const assignment of assignments) {
    const roleType = String(assignment.roleType || assignment.role_type || '');
    const divisionId = numberId(assignment.divisionId ?? assignment.division_id);
    const salesZoneId = numberId(assignment.salesZoneId ?? assignment.sales_zone_id);
    if (!allowedRoles.has(roleType)) {
      const error = new Error(`Unsupported role: ${roleType || 'missing role'}.`);
      error.statusCode = 400;
      throw error;
    }
    if (roleType === 'company_admin' && (divisionId || salesZoneId)) {
      const error = new Error('Company administrators cannot have a division or sales-zone scope.');
      error.statusCode = 400;
      throw error;
    }
    if (roleType === 'division_admin' && (!divisionId || salesZoneId)) {
      const error = new Error('Division administrators require exactly one division scope.');
      error.statusCode = 400;
      throw error;
    }
    if (roleType === 'sales_zone_admin' && (!salesZoneId || divisionId)) {
      const error = new Error('Sales-zone administrators require exactly one sales-zone scope.');
      error.statusCode = 400;
      throw error;
    }
    if (divisionId) {
      const division = await queryable.query(
        'SELECT 1 FROM divisions WHERE id = $1 AND company_id = $2 AND is_active = TRUE',
        [divisionId, companyId]
      );
      if (division.rowCount === 0) {
        const error = new Error('Division scope does not belong to the selected company.');
        error.statusCode = 400;
        throw error;
      }
    }
    if (salesZoneId) {
      const zone = await queryable.query(
        'SELECT 1 FROM sales_zones WHERE id = $1 AND company_id = $2 AND is_active = TRUE',
        [salesZoneId, companyId]
      );
      if (zone.rowCount === 0) {
        const error = new Error('Sales-zone scope does not belong to the selected company.');
        error.statusCode = 400;
        throw error;
      }
    }
    if (divisionId && salesZoneId) {
      const assignmentExists = await queryable.query(
        `SELECT 1 FROM division_sales_zones
         WHERE company_id = $1 AND division_id = $2 AND sales_zone_id = $3
           AND is_active = TRUE`,
        [companyId, divisionId, salesZoneId]
      );
      if (assignmentExists.rowCount === 0) {
        const error = new Error('The selected sales zone is not assigned to the selected division.');
        error.statusCode = 400;
        throw error;
      }
    }
    const key = `${roleType}:${divisionId || 0}:${salesZoneId || 0}`;
    if (keys.has(key)) continue;
    keys.add(key);
    normalized.push({ roleType, divisionId, salesZoneId });
  }
  return normalized;
}

router.get('/overview', async (req, res) => {
  try {
    const [metrics, summary, exceptionCounts] = await Promise.all([
      collectOperationalMetrics(),
      pgPool.query(
        `SELECT
           COUNT(*)::integer AS companies,
           COUNT(*) FILTER (WHERE is_active)::integer AS active_companies,
           COUNT(*) FILTER (WHERE NOT is_active)::integer AS suspended_companies,
           COUNT(*) FILTER (WHERE NOT setup_completed)::integer AS incomplete_setups
         FROM companies`
      ),
      pgPool.query(
        `SELECT
           (SELECT COUNT(*) FROM users
            WHERE is_active = TRUE AND locked_until > CURRENT_TIMESTAMP)::integer AS locked_users,
           (SELECT COUNT(*) FROM dataset_sources source
            WHERE source.status = 'active' AND NOT EXISTS (
              SELECT 1 FROM datasets version
              WHERE version.source_id = source.id AND version.status = 'active'
            ))::integer AS sources_without_versions,
           (SELECT COUNT(*) FROM forecast_cycle_zones
            WHERE status = 'stale')::integer AS stale_cycle_zones,
           (SELECT COUNT(*) FROM forecast_cycle_zones zone
            JOIN sop_cycles cycle ON cycle.id = zone.sop_cycle_id
            WHERE zone.status NOT IN ('finalized', 'excluded')
              AND cycle.status IN ('draft', 'active', 'locked'))::integer AS unfinished_cycle_zones,
           (SELECT COUNT(*) FROM forecast_cycle_zones zone
            JOIN sop_cycles cycle ON cycle.id = zone.sop_cycle_id
            WHERE zone.status NOT IN ('finalized', 'excluded')
              AND cycle.status = 'locked')::integer AS blocked_finalizations,
           (SELECT COUNT(*) FROM user_invitations
            WHERE status = 'pending'
              AND expires_at BETWEEN CURRENT_TIMESTAMP
              AND CURRENT_TIMESTAMP + INTERVAL '24 hours')::integer AS expiring_invitations`
      ),
    ]);
    const counts = { ...summary.rows[0], ...exceptionCounts.rows[0] };
    const exceptions = [];
    const addException = (condition, exception) => {
      if (condition) exceptions.push(exception);
    };
    addException(!metrics.ready, {
      id: 'service-not-ready', severity: 'critical', category: 'system',
      title: 'Optimization service is not ready',
      description: 'Queued forecasting work cannot be processed reliably.', href: '/admin/operations',
    });
    addException(metrics.staleLeases > 0, {
      id: 'stale-leases', severity: 'critical', category: 'jobs',
      title: `${metrics.staleLeases} stale worker lease${metrics.staleLeases === 1 ? '' : 's'}`,
      description: 'Workers will recover these automatically; inspect affected jobs.', href: '/admin/operations?status=running',
    });
    addException(metrics.queueDepth.pending > 0 && metrics.workers.fresh === 0, {
      id: 'workers-unavailable', severity: 'critical', category: 'workers',
      title: 'No fresh worker is available',
      description: `${metrics.queueDepth.pending} job(s) are waiting without worker capacity.`, href: '/admin/operations?tab=workers',
    });
    addException(metrics.failedRatioLastHour > 0, {
      id: 'recent-failures', severity: metrics.failedRatioLastHour >= 0.2 ? 'critical' : 'warning', category: 'jobs',
      title: `${Math.round(metrics.failedRatioLastHour * 100)}% job failure rate in the last hour`,
      description: 'Review failure reasons before retrying work.', href: '/admin/operations?status=failed',
    });
    addException(metrics.oldestPendingSeconds > 900, {
      id: 'old-pending-jobs', severity: 'warning', category: 'jobs',
      title: 'Pending work is older than 15 minutes',
      description: `Oldest pending job: ${Math.round(metrics.oldestPendingSeconds / 60)} minutes.`, href: '/admin/operations?status=pending',
    });
    for (const [key, title, href] of [
      ['incomplete_setups', 'companies have incomplete setup', '/admin/companies?setup=incomplete'],
      ['locked_users', 'users are locked out', '/admin/companies?exception=locked-users'],
      ['sources_without_versions', 'dataset sources have no active version', '/admin/companies?exception=missing-data'],
      ['stale_cycle_zones', 'cycle-zone workspaces are stale', '/admin/companies?exception=stale-zones'],
      ['unfinished_cycle_zones', 'cycle-zone workspaces are unfinished', '/admin/companies?exception=unfinished-zones'],
      ['blocked_finalizations', 'finalizations are blocked in locked cycles', '/admin/companies?exception=blocked-finalizations'],
      ['expiring_invitations', 'invitations expire within 24 hours', '/admin/companies?exception=invitations'],
    ]) {
      addException(Number(counts[key]) > 0, {
        id: key.replaceAll('_', '-'), severity: key === 'locked_users' ? 'warning' : 'info', category: 'company',
        title: `${counts[key]} ${title}`, description: 'Open the affected company records for details.', href,
      });
    }
    let artifactStatus;
    try {
      const artifactStorage = createArtifactStorage();
      artifactStatus = { driver: artifactStorage.driver, ready: true };
    } catch (artifactError) {
      artifactStatus = {
        driver: process.env.ARTIFACT_STORAGE_DRIVER || 'local',
        ready: false,
        error: artifactError.message,
      };
      exceptions.unshift({
        id: 'artifact-storage-unavailable', severity: 'critical', category: 'system',
        title: 'Artifact storage is unavailable',
        description: artifactError.message, href: '/admin',
      });
    }
    res.json({
      collectedAt: metrics.collectedAt,
      system: {
        ready: metrics.ready,
        database: 'connected',
        artifactStorage: artifactStatus,
        version: process.env.APP_VERSION || process.env.npm_package_version || 'development',
      },
      metrics,
      counts,
      exceptions,
    });
  } catch (error) {
    return sendError(res, error, 'Failed to load the admin overview.');
  }
});

router.get('/companies', async (req, res) => {
  try {
    const limit = pageLimit(req.query.limit);
    const cursor = numberId(req.query.cursor);
    const search = cleanSearch(req.query.search);
    const status = String(req.query.status || 'all');
    const setup = String(req.query.setup || 'all');
    const exception = String(req.query.exception || 'all');
    const params = [];
    const where = [];
    if (cursor) { params.push(cursor); where.push(`company.id < $${params.length}`); }
    if (search) { params.push(`%${search}%`); where.push(`(company.name ILIKE $${params.length} OR company.country ILIKE $${params.length})`); }
    if (status === 'active') where.push('company.is_active = TRUE');
    if (status === 'suspended') where.push('company.is_active = FALSE');
    if (setup === 'complete') where.push('company.setup_completed = TRUE');
    if (setup === 'incomplete') where.push('company.setup_completed = FALSE');
    if (exception === 'locked-users') where.push(`EXISTS (
      SELECT 1 FROM users WHERE company_id = company.id AND locked_until > CURRENT_TIMESTAMP
    )`);
    if (exception === 'missing-data') where.push(`EXISTS (
      SELECT 1 FROM dataset_sources source
      WHERE source.company_id = company.id AND source.status = 'active'
        AND NOT EXISTS (SELECT 1 FROM datasets version WHERE version.source_id = source.id AND version.status = 'active')
    )`);
    if (exception === 'stale-zones') where.push(`EXISTS (
      SELECT 1 FROM forecast_cycle_zones WHERE company_id = company.id AND status = 'stale'
    )`);
    if (exception === 'unfinished-zones') where.push(`EXISTS (
      SELECT 1 FROM forecast_cycle_zones zone
      JOIN sop_cycles cycle ON cycle.id = zone.sop_cycle_id
      WHERE zone.company_id = company.id AND zone.status NOT IN ('finalized', 'excluded')
        AND cycle.status IN ('draft', 'active', 'locked')
    )`);
    if (exception === 'failed-jobs') where.push(`EXISTS (
      SELECT 1 FROM optimization_jobs WHERE company_id = company.id AND status = 'failed'
    )`);
    if (exception === 'blocked-finalizations') where.push(`EXISTS (
      SELECT 1 FROM forecast_cycle_zones zone
      JOIN sop_cycles cycle ON cycle.id = zone.sop_cycle_id
      WHERE zone.company_id = company.id
        AND zone.status NOT IN ('finalized', 'excluded')
        AND cycle.status = 'locked'
    )`);
    if (exception === 'invitations') where.push(`EXISTS (
      SELECT 1 FROM user_invitations WHERE company_id = company.id AND status = 'pending'
        AND expires_at BETWEEN CURRENT_TIMESTAMP AND CURRENT_TIMESTAMP + INTERVAL '24 hours'
    )`);
    params.push(limit + 1);
    const result = await pgPool.query(
      `SELECT company.id, company.name, company.country, company.company_size,
              company.setup_completed, company.is_active, company.created_at,
              company.updated_at, company.suspended_at, company.suspension_reason,
              (SELECT COUNT(*) FROM users WHERE company_id = company.id AND is_active)::integer AS user_count,
              (SELECT COUNT(*) FROM divisions WHERE company_id = company.id AND is_active)::integer AS division_count,
              (SELECT COUNT(*) FROM sales_zones WHERE company_id = company.id AND is_active)::integer AS sales_zone_count,
              (SELECT COUNT(*) FROM dataset_sources WHERE company_id = company.id AND status = 'active')::integer AS source_count,
              (SELECT COUNT(*) FROM forecast_cycle_zones WHERE company_id = company.id AND status = 'stale')::integer AS stale_zone_count,
              (SELECT COUNT(*) FROM optimization_jobs
               WHERE company_id = company.id AND status = 'failed'
                 AND updated_at >= CURRENT_TIMESTAMP - INTERVAL '24 hours')::integer AS failed_job_count,
              (SELECT COUNT(*) FROM users
               WHERE company_id = company.id AND locked_until > CURRENT_TIMESTAMP)::integer AS locked_user_count,
              (SELECT COUNT(*) FROM dataset_sources source
                WHERE source.company_id = company.id AND source.status = 'active'
                  AND NOT EXISTS (
                    SELECT 1 FROM datasets version
                    WHERE version.source_id = source.id AND version.status = 'active'
                  ))::integer AS missing_version_count,
              (SELECT COUNT(*) FROM forecast_cycle_zones zone
                JOIN sop_cycles cycle ON cycle.id = zone.sop_cycle_id
                WHERE zone.company_id = company.id
                  AND zone.status NOT IN ('finalized', 'excluded')
                  AND cycle.status = 'locked')::integer AS blocked_finalization_count
       FROM companies company
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY company.id DESC
       LIMIT $${params.length}`,
      params
    );
    const hasMore = result.rows.length > limit;
    const items = result.rows.slice(0, limit).map(company => ({
      ...company,
      exception_count: Number(!company.setup_completed)
        + Number(company.stale_zone_count)
        + Number(company.failed_job_count)
        + Number(company.locked_user_count)
        + Number(company.missing_version_count)
        + Number(company.blocked_finalization_count),
    }));
    res.json({ items, nextCursor: hasMore ? items.at(-1)?.id : null });
  } catch (error) {
    return sendError(res, error, 'Failed to load companies.');
  }
});

router.get('/companies/:companyId', async (req, res) => {
  try {
    const companyId = numberId(req.params.companyId);
    const company = companyId && await getCompany(companyId);
    if (!company) return res.status(404).json({ error: 'Company not found.' });
    const [counts, recentJobs, recentActivity] = await Promise.all([
      pgPool.query(
      `SELECT
         (SELECT COUNT(*) FROM users WHERE company_id = $1)::integer AS users,
         (SELECT COUNT(*) FROM users WHERE company_id = $1 AND is_active)::integer AS active_users,
         (SELECT COUNT(*) FROM divisions WHERE company_id = $1 AND is_active)::integer AS divisions,
         (SELECT COUNT(*) FROM sales_zones WHERE company_id = $1 AND is_active)::integer AS sales_zones,
         (SELECT COUNT(*) FROM dataset_sources WHERE company_id = $1 AND status = 'active')::integer AS dataset_sources,
         (SELECT COUNT(*) FROM datasets WHERE company_id = $1 AND status = 'active')::integer AS dataset_versions,
         (SELECT COUNT(*) FROM sop_cycles WHERE company_id = $1)::integer AS cycles,
         (SELECT COUNT(*) FROM forecast_cycle_zones WHERE company_id = $1 AND status = 'stale')::integer AS stale_zones,
         (SELECT COUNT(*) FROM optimization_jobs WHERE company_id = $1 AND status = 'failed')::integer AS failed_jobs,
         (SELECT COUNT(*) FROM forecast_cycle_zones zone
          JOIN sop_cycles cycle ON cycle.id = zone.sop_cycle_id
          WHERE zone.company_id = $1 AND zone.status NOT IN ('finalized', 'excluded')
            AND cycle.status = 'locked')::integer AS blocked_finalizations,
         (SELECT COUNT(*) FROM forecast_zone_finalizations WHERE company_id = $1)::integer AS finalizations`,
      [companyId]
      ),
      pgPool.query(
        `SELECT job.id, job.sku_code, job.method, job.status, job.error,
                job.updated_at, cycle.name AS cycle_name, zone.name AS sales_zone_name
         FROM optimization_jobs job
         LEFT JOIN sop_cycles cycle ON cycle.id = job.sop_cycle_id
         LEFT JOIN sales_zones zone ON zone.id = job.sales_zone_id
         WHERE job.company_id = $1
         ORDER BY job.updated_at DESC, job.id DESC LIMIT 8`,
        [companyId]
      ),
      pgPool.query(
        `SELECT event.id, event.action, event.outcome, event.reason,
                event.created_at, actor.username AS actor_username
         FROM admin_audit_events event
         LEFT JOIN users actor ON actor.id = event.actor_user_id
         WHERE event.company_id = $1
         ORDER BY event.id DESC LIMIT 8`,
        [companyId]
      ),
    ]);
    res.json({
      company,
      counts: counts.rows[0],
      recentJobs: recentJobs.rows,
      recentActivity: recentActivity.rows,
    });
  } catch (error) {
    return sendError(res, error, 'Failed to load company details.');
  }
});

router.get('/companies/:companyId/organization', async (req, res) => {
  try {
    const companyId = numberId(req.params.companyId);
    if (!companyId || !await getCompany(companyId)) return res.status(404).json({ error: 'Company not found.' });
    const [divisions, zones] = await Promise.all([
      pgPool.query(
        `SELECT id, name, description, industry, is_active, created_at, updated_at
         FROM divisions WHERE company_id = $1 ORDER BY is_active DESC, name`,
        [companyId]
      ),
      pgPool.query(
        `SELECT zone.id, zone.name, zone.country_code, zone.region, zone.is_active,
                COALESCE(json_agg(json_build_object('id', division.id, 'name', division.name))
                  FILTER (WHERE division.id IS NOT NULL), '[]'::json) AS divisions
         FROM sales_zones zone
         LEFT JOIN division_sales_zones link ON link.sales_zone_id = zone.id AND link.is_active
         LEFT JOIN divisions division ON division.id = link.division_id AND division.is_active
         WHERE zone.company_id = $1
         GROUP BY zone.id ORDER BY zone.is_active DESC, zone.name`,
        [companyId]
      ),
    ]);
    res.json({ divisions: divisions.rows, salesZones: zones.rows });
  } catch (error) {
    return sendError(res, error, 'Failed to load organization details.');
  }
});

router.get('/companies/:companyId/data-health', async (req, res) => {
  try {
    const companyId = numberId(req.params.companyId);
    if (!companyId || !await getCompany(companyId)) return res.status(404).json({ error: 'Company not found.' });
    const [sources, imports] = await Promise.all([
      pgPool.query(
        `SELECT source.id, source.name, source.status, division.name AS division_name,
                zone.name AS sales_zone_name,
                latest.id AS latest_version_id, latest.version_number,
                latest.uploaded_at, latest.approved_at,
                COALESCE((
                  SELECT json_agg(json_build_object(
                    'id', version.id,
                    'versionNumber', version.version_number,
                    'status', version.status,
                    'uploadedAt', version.uploaded_at,
                    'approvedAt', version.approved_at,
                    'fileHash', version.dataset_hash
                  ) ORDER BY version.version_number DESC NULLS LAST, version.id DESC)
                  FROM datasets version WHERE version.source_id = source.id
                ), '[]'::json) AS versions
         FROM dataset_sources source
         JOIN divisions division ON division.id = source.division_id
         JOIN sales_zones zone ON zone.id = source.sales_zone_id
         LEFT JOIN LATERAL (
           SELECT version.id, version.version_number, version.uploaded_at, version.approved_at
           FROM datasets version
           WHERE version.source_id = source.id AND version.status = 'active'
           ORDER BY version.version_number DESC NULLS LAST, version.id DESC LIMIT 1
         ) latest ON TRUE
         WHERE source.company_id = $1
         ORDER BY source.status, division.name, zone.name`,
        [companyId]
      ),
      pgPool.query(
        `SELECT id, original_file_name, import_mode, status, error_summary,
                created_at, completed_at
         FROM dataset_import_batches WHERE company_id = $1
         ORDER BY created_at DESC LIMIT 50`,
        [companyId]
      ),
    ]);
    res.json({ sources: sources.rows, importBatches: imports.rows });
  } catch (error) {
    return sendError(res, error, 'Failed to load dataset health.');
  }
});

router.get('/companies/:companyId/cycles', async (req, res) => {
  try {
    const companyId = numberId(req.params.companyId);
    if (!companyId || !await getCompany(companyId)) return res.status(404).json({ error: 'Company not found.' });
    const result = await pgPool.query(
      `SELECT cycle.id, cycle.name, cycle.status, cycle.start_date, cycle.end_date,
              cycle.is_completed, cycle.updated_at, division.name AS division_name,
              (SELECT COUNT(*) FROM forecast_cycle_zones zone
               WHERE zone.sop_cycle_id = cycle.id)::integer AS zone_count,
              (SELECT COUNT(*) FROM forecast_cycle_zones zone
               WHERE zone.sop_cycle_id = cycle.id AND zone.status = 'finalized')::integer AS finalized_zones,
              (SELECT COUNT(*) FROM forecast_cycle_zones zone
               WHERE zone.sop_cycle_id = cycle.id AND zone.status = 'excluded')::integer AS excluded_zones,
              (SELECT COUNT(*) FROM forecast_cycle_zones zone
               WHERE zone.sop_cycle_id = cycle.id AND zone.status = 'stale')::integer AS stale_zones,
              (SELECT COUNT(*) FROM forecast_cycle_zones zone
               WHERE zone.sop_cycle_id = cycle.id AND zone.dataset_version_id IS NULL)::integer AS missing_versions,
              COALESCE((
                SELECT json_agg(json_build_object(
                  'id', zone.id,
                  'salesZoneId', zone.sales_zone_id,
                  'salesZoneName', sales_zone.name,
                  'status', zone.status,
                  'datasetSourceId', zone.dataset_source_id,
                  'datasetSourceName', source.name,
                  'datasetVersionId', zone.dataset_version_id,
                  'datasetVersionNumber', version.version_number,
                  'cleaningRevision', zone.cleaning_revision,
                  'staleSkuCount', CASE
                    WHEN jsonb_typeof(zone.stale_skus) = 'array' THEN jsonb_array_length(zone.stale_skus)
                    ELSE 0 END,
                  'exclusionReason', zone.exclusion_reason,
                  'finalizedVersion', zone.finalized_version,
                  'finalizedAt', zone.finalized_at,
                  'jobCounts', json_build_object(
                    'pending', (SELECT COUNT(*) FROM optimization_jobs job WHERE job.cycle_zone_id = zone.id AND job.status = 'pending'),
                    'running', (SELECT COUNT(*) FROM optimization_jobs job WHERE job.cycle_zone_id = zone.id AND job.status = 'running'),
                    'failed', (SELECT COUNT(*) FROM optimization_jobs job WHERE job.cycle_zone_id = zone.id AND job.status = 'failed'),
                    'notRun', (SELECT COUNT(*) FROM optimization_jobs job WHERE job.cycle_zone_id = zone.id AND job.status = 'skipped')
                  )
                ) ORDER BY sales_zone.name)
                FROM forecast_cycle_zones zone
                JOIN sales_zones sales_zone ON sales_zone.id = zone.sales_zone_id
                LEFT JOIN dataset_sources source ON source.id = zone.dataset_source_id
                LEFT JOIN datasets version ON version.id = zone.dataset_version_id
                WHERE zone.sop_cycle_id = cycle.id
              ), '[]'::json) AS zones
       FROM sop_cycles cycle
       LEFT JOIN divisions division ON division.id = cycle.division_id
       WHERE cycle.company_id = $1
       ORDER BY cycle.start_date DESC, cycle.id DESC LIMIT 100`,
      [companyId]
    );
    res.json({ cycles: result.rows });
  } catch (error) {
    return sendError(res, error, 'Failed to load forecast cycles.');
  }
});

router.post('/companies/:companyId/suspend', async (req, res) => {
  const client = await pgPool.connect();
  try {
    const companyId = numberId(req.params.companyId);
    const reason = requireReason(req);
    await client.query('BEGIN');
    const company = companyId && await getCompany(companyId, client, true);
    if (!company) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Company not found.' }); }
    if (!company.is_active) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Company is already suspended.' }); }
    const updated = await client.query(
      `UPDATE companies SET is_active = FALSE, suspended_at = CURRENT_TIMESTAMP,
              suspended_by = $1, suspension_reason = $2, updated_at = CURRENT_TIMESTAMP
       WHERE id = $3 RETURNING *`,
      [req.user.id, reason, companyId]
    );
    const revoked = await client.query(
      `UPDATE user_sessions session SET is_active = FALSE
       FROM users WHERE session.user_id = users.id AND users.company_id = $1
         AND users.is_super_admin = FALSE
         AND session.is_active = TRUE`,
      [companyId]
    );
    const cancelled = await client.query(
      `UPDATE optimization_jobs SET status = 'cancelled', progress = 100,
              completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP),
              updated_at = CURRENT_TIMESTAMP,
              error = COALESCE(error, 'Cancelled because the company was suspended.')
       WHERE company_id = $1 AND status IN ('pending', 'running')`,
      [companyId]
    );
    await client.query(
      `UPDATE admin_support_sessions SET status = 'ended', ended_at = CURRENT_TIMESTAMP,
              ended_by = $1
       WHERE company_id = $2 AND status = 'active'`,
      [req.user.id, companyId]
    );
    await recordAdminAudit({
      req, queryable: client, companyId, action: 'company.suspended',
      resourceType: 'company', resourceId: companyId, reason,
      beforeValues: company, afterValues: updated.rows[0],
      details: { sessionsRevoked: revoked.rowCount, jobsCancelled: cancelled.rowCount },
    });
    await client.query('COMMIT');
    res.json({ company: updated.rows[0], sessionsRevoked: revoked.rowCount, jobsCancelled: cancelled.rowCount });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return sendError(res, error, 'Failed to suspend the company.');
  } finally { client.release(); }
});

router.post('/companies/:companyId/restore', async (req, res) => {
  const client = await pgPool.connect();
  try {
    const companyId = numberId(req.params.companyId);
    const reason = requireReason(req);
    await client.query('BEGIN');
    const company = companyId && await getCompany(companyId, client, true);
    if (!company) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Company not found.' }); }
    if (company.is_active) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Company is already active.' }); }
    const updated = await client.query(
      `UPDATE companies SET is_active = TRUE, suspended_at = NULL,
              suspended_by = NULL, suspension_reason = NULL,
              updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 RETURNING *`,
      [companyId]
    );
    await recordAdminAudit({
      req, queryable: client, companyId, action: 'company.restored',
      resourceType: 'company', resourceId: companyId, reason,
      beforeValues: company, afterValues: updated.rows[0],
    });
    await client.query('COMMIT');
    res.json({ company: updated.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return sendError(res, error, 'Failed to restore the company.');
  } finally { client.release(); }
});

router.get('/companies/:companyId/users', async (req, res) => {
  try {
    const companyId = numberId(req.params.companyId);
    if (!companyId || !await getCompany(companyId)) return res.status(404).json({ error: 'Company not found.' });
    const [users, invitations, scopes] = await Promise.all([
      pgPool.query(
        `SELECT users.id, users.username, users.email, users.first_name, users.last_name,
                users.is_active, users.last_login, users.login_attempts, users.locked_until,
                users.created_at,
                COUNT(DISTINCT session.id) FILTER (WHERE session.is_active AND session.expires_at > CURRENT_TIMESTAMP)::integer AS active_sessions,
                COALESCE(jsonb_agg(DISTINCT jsonb_build_object(
                  'id', session.id,
                  'ipAddress', session.ip_address,
                  'userAgent', session.user_agent,
                  'createdAt', session.created_at,
                  'expiresAt', session.expires_at,
                  'lastUsedAt', session.last_used_at
                )) FILTER (WHERE session.id IS NOT NULL
                  AND session.is_active AND session.expires_at > CURRENT_TIMESTAMP), '[]'::jsonb) AS sessions,
                COALESCE(json_agg(DISTINCT jsonb_build_object(
                  'id', role.id, 'roleType', role.role_type,
                  'divisionId', role.division_id, 'divisionName', division.name,
                  'salesZoneId', role.sales_zone_id, 'salesZoneName', zone.name
                )) FILTER (WHERE role.id IS NOT NULL), '[]'::json) AS roles
         FROM users
         LEFT JOIN user_sessions session ON session.user_id = users.id
         LEFT JOIN user_roles role ON role.user_id = users.id AND role.company_id = $1 AND role.is_active
         LEFT JOIN divisions division ON division.id = role.division_id
         LEFT JOIN sales_zones zone ON zone.id = role.sales_zone_id
         WHERE users.company_id = $1
         GROUP BY users.id ORDER BY users.is_active DESC, users.username`,
        [companyId]
      ),
      pgPool.query(
        `SELECT id, email, username, first_name, last_name, assigned_roles,
                status, expires_at, created_at, accepted_at
         FROM user_invitations WHERE company_id = $1
         ORDER BY created_at DESC`,
        [companyId]
      ),
      Promise.all([
        pgPool.query('SELECT id, name FROM divisions WHERE company_id = $1 AND is_active ORDER BY name', [companyId]),
        pgPool.query('SELECT id, name FROM sales_zones WHERE company_id = $1 AND is_active ORDER BY name', [companyId]),
      ]),
    ]);
    res.json({
      users: users.rows,
      invitations: invitations.rows,
      scopes: { divisions: scopes[0].rows, salesZones: scopes[1].rows },
    });
  } catch (error) {
    return sendError(res, error, 'Failed to load company users.');
  }
});

router.get('/users/:userId/sessions', async (req, res) => {
  try {
    const userId = numberId(req.params.userId);
    const user = userId && await pgPool.query(
      `SELECT id, company_id, username FROM users
       WHERE id = $1 AND is_super_admin = FALSE`,
      [userId]
    );
    if (!user || user.rowCount === 0) {
      return res.status(404).json({ error: 'Customer user not found.' });
    }
    const sessions = await pgPool.query(
      `SELECT id, ip_address, user_agent, is_active, created_at, expires_at, last_used_at
       FROM user_sessions WHERE user_id = $1
       ORDER BY is_active DESC, last_used_at DESC NULLS LAST, id DESC
       LIMIT 100`,
      [userId]
    );
    res.json({ user: user.rows[0], sessions: sessions.rows });
  } catch (error) {
    return sendError(res, error, 'Failed to load user sessions.');
  }
});

router.post('/companies/:companyId/invitations', async (req, res) => {
  const client = await pgPool.connect();
  try {
    const companyId = numberId(req.params.companyId);
    const reason = requireReason(req);
    const email = String(req.body.email || '').trim().toLowerCase();
    const username = String(req.body.username || '').trim();
    if (!email.includes('@') || username.length < 2) {
      return res.status(400).json({ error: 'A valid email and username are required.' });
    }
    await client.query('BEGIN');
    if (!companyId || !await getCompany(companyId, client)) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Company not found.' }); }
    const assignments = await validateRoleAssignments(companyId, req.body.roles, client);
    const duplicate = await client.query(
      `SELECT 1 FROM users WHERE email = $1 OR username = $2
       UNION ALL
       SELECT 1 FROM user_invitations
       WHERE status = 'pending' AND (email = $1 OR username = $2)`,
      [email, username]
    );
    if (duplicate.rowCount > 0) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'A user or pending invitation already uses that email or username.' }); }
    const token = crypto.randomBytes(32).toString('hex');
    const invitation = await client.query(
      `INSERT INTO user_invitations (
         company_id, email, username, first_name, last_name,
         temporary_password_hash, assigned_roles, invitation_token,
         expires_at, created_by
       ) VALUES ($1, $2, $3, $4, $5, NULL, $6, $7,
                 CURRENT_TIMESTAMP + INTERVAL '7 days', $8)
       RETURNING id, email, username, status, expires_at`,
      [
        companyId, email, username, req.body.firstName || null,
        req.body.lastName || null, JSON.stringify(assignments.map(role => ({
          role_type: role.roleType,
          division_id: role.divisionId,
          sales_zone_id: role.salesZoneId,
        }))), token, req.user.id,
      ]
    );
    await recordAdminAudit({
      req, queryable: client, companyId, action: 'invitation.created',
      resourceType: 'invitation', resourceId: invitation.rows[0].id,
      reason, afterValues: invitation.rows[0],
    });
    await client.query('COMMIT');
    res.status(201).json({ invitation: invitation.rows[0], acceptancePath: `/invite/${token}` });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return sendError(res, error, 'Failed to create the invitation.');
  } finally { client.release(); }
});

router.post('/invitations/:invitationId/cancel', async (req, res) => {
  const client = await pgPool.connect();
  try {
    const invitationId = numberId(req.params.invitationId);
    const reason = requireReason(req);
    await client.query('BEGIN');
    const existing = await client.query(
      'SELECT * FROM user_invitations WHERE id = $1 FOR UPDATE', [invitationId]
    );
    if (existing.rows[0]) req.adminAuditCompanyId = existing.rows[0].company_id;
    if (existing.rowCount === 0) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Invitation not found.' }); }
    if (existing.rows[0].status !== 'pending') { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Only pending invitations can be cancelled.' }); }
    const updated = await client.query(
      `UPDATE user_invitations SET status = 'cancelled'
       WHERE id = $1 RETURNING id, company_id, email, username, status`,
      [invitationId]
    );
    await recordAdminAudit({
      req, queryable: client, companyId: existing.rows[0].company_id,
      action: 'invitation.cancelled', resourceType: 'invitation',
      resourceId: invitationId, reason, beforeValues: existing.rows[0], afterValues: updated.rows[0],
    });
    await client.query('COMMIT');
    res.json({ invitation: updated.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return sendError(res, error, 'Failed to cancel the invitation.');
  } finally { client.release(); }
});

async function mutateUser(req, res, action) {
  const client = await pgPool.connect();
  try {
    const userId = numberId(req.params.userId);
    const reason = requireReason(req);
    await client.query('BEGIN');
    const existing = await client.query(
      `SELECT id, company_id, username, email, is_active, locked_until, login_attempts
       FROM users WHERE id = $1 AND is_super_admin = FALSE FOR UPDATE`,
      [userId]
    );
    if (existing.rowCount === 0) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Customer user not found.' }); }
    const user = existing.rows[0];
    req.adminAuditCompanyId = user.company_id;
    let updated;
    let sessionsRevoked = 0;
    if (action === 'deactivate') {
      const isLastAdmin = await client.query(
        `SELECT
           EXISTS (SELECT 1 FROM user_roles WHERE user_id = $1 AND company_id = $2 AND role_type = 'company_admin' AND is_active) AS target_is_admin,
           (SELECT COUNT(DISTINCT role.user_id) FROM user_roles role
            JOIN users candidate ON candidate.id = role.user_id AND candidate.is_active
            WHERE role.company_id = $2 AND role.role_type = 'company_admin'
              AND role.is_active)::integer AS active_admins`,
        [userId, user.company_id]
      );
      if (isLastAdmin.rows[0].target_is_admin && isLastAdmin.rows[0].active_admins <= 1) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'The last company administrator cannot be deactivated.' });
      }
      updated = await client.query('UPDATE users SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING id, company_id, username, email, is_active, locked_until', [userId]);
      const revoked = await client.query('UPDATE user_sessions SET is_active = FALSE WHERE user_id = $1 AND is_active', [userId]);
      sessionsRevoked = revoked.rowCount;
    } else if (action === 'reactivate') {
      updated = await client.query('UPDATE users SET is_active = TRUE, updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING id, company_id, username, email, is_active, locked_until', [userId]);
    } else if (action === 'unlock') {
      updated = await client.query('UPDATE users SET locked_until = NULL, login_attempts = 0, updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING id, company_id, username, email, is_active, locked_until', [userId]);
    } else if (action === 'revoke-sessions') {
      const revoked = await client.query('UPDATE user_sessions SET is_active = FALSE WHERE user_id = $1 AND is_active', [userId]);
      sessionsRevoked = revoked.rowCount;
      updated = { rows: [user] };
    }
    await recordAdminAudit({
      req, queryable: client, companyId: user.company_id,
      action: `user.${action}`, resourceType: 'user', resourceId: userId,
      reason, beforeValues: user, afterValues: updated.rows[0], details: { sessionsRevoked },
    });
    await client.query('COMMIT');
    return res.json({ user: updated.rows[0], sessionsRevoked });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return sendError(res, error, `Failed to ${action} the user.`);
  } finally { client.release(); }
}

for (const action of ['deactivate', 'reactivate', 'unlock', 'revoke-sessions']) {
  router.post(`/users/:userId/${action}`, (req, res) => mutateUser(req, res, action));
}

router.put('/users/:userId/roles', async (req, res) => {
  const client = await pgPool.connect();
  try {
    const userId = numberId(req.params.userId);
    const reason = requireReason(req);
    await client.query('BEGIN');
    const userResult = await client.query(
      'SELECT id, company_id, username FROM users WHERE id = $1 AND is_super_admin = FALSE FOR UPDATE',
      [userId]
    );
    if (userResult.rowCount === 0) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Customer user not found.' }); }
    const user = userResult.rows[0];
    req.adminAuditCompanyId = user.company_id;
    const roles = await validateRoleAssignments(user.company_id, req.body.roles, client);
    const before = await client.query(
      'SELECT role_type, division_id, sales_zone_id FROM user_roles WHERE user_id = $1 AND company_id = $2 AND is_active',
      [userId, user.company_id]
    );
    const removesCompanyAdmin = before.rows.some(role => role.role_type === 'company_admin')
      && !roles.some(role => role.roleType === 'company_admin');
    if (removesCompanyAdmin) {
      const administrators = await client.query(
        `SELECT COUNT(DISTINCT role.user_id)::integer AS count FROM user_roles role
         JOIN users candidate ON candidate.id = role.user_id AND candidate.is_active
         WHERE role.company_id = $1 AND role.role_type = 'company_admin' AND role.is_active`,
        [user.company_id]
      );
      if (administrators.rows[0].count <= 1) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'The company must retain at least one company administrator.' });
      }
    }
    await client.query('DELETE FROM user_roles WHERE user_id = $1 AND company_id = $2', [userId, user.company_id]);
    for (const role of roles) {
      await client.query(
        `INSERT INTO user_roles (
           user_id, company_id, division_id, sales_zone_id, role_type, is_active, created_by
         ) VALUES ($1, $2, $3, $4, $5, TRUE, $6)`,
        [userId, user.company_id, role.divisionId, role.salesZoneId, role.roleType, req.user.id]
      );
    }
    await recordAdminAudit({
      req, queryable: client, companyId: user.company_id,
      action: 'user.roles.updated', resourceType: 'user', resourceId: userId,
      reason, beforeValues: before.rows, afterValues: roles,
    });
    await client.query('COMMIT');
    res.json({ roles });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return sendError(res, error, 'Failed to update user roles.');
  } finally { client.release(); }
});

router.post('/support-sessions', async (req, res) => {
  try {
    const companyId = numberId(req.body.companyId);
    const reason = requireReason(req);
    const company = companyId && await getCompany(companyId);
    if (!company) return res.status(404).json({ error: 'Company not found.' });
    const durationMinutes = Math.min(60, Math.max(5, Number(process.env.SUPPORT_SESSION_MINUTES) || 30));
    const id = crypto.randomUUID();
    const result = await pgPool.query(
      `INSERT INTO admin_support_sessions (
         id, admin_user_id, company_id, reason, expires_at
       ) VALUES ($1, $2, $3, $4,
                 CURRENT_TIMESTAMP + ($5::double precision * INTERVAL '1 minute'))
       RETURNING *`,
      [id, req.user.id, companyId, reason, durationMinutes]
    );
    await recordAdminAudit({
      req, companyId, supportSessionId: id, action: 'support.session.started',
      resourceType: 'support_session', resourceId: id, reason,
      afterValues: { companyId, expiresAt: result.rows[0].expires_at, access: 'read' },
    });
    res.status(201).json({ supportSession: { ...result.rows[0], company_name: company.name, accessLevel: 'read' } });
  } catch (error) {
    return sendError(res, error, 'Failed to start the support session.');
  }
});

router.post('/support-sessions/:sessionId/elevate', async (req, res) => {
  const client = await pgPool.connect();
  try {
    const reason = requireReason(req);
    await client.query('BEGIN');
    const existing = await client.query(
      `SELECT support.*, company.name AS company_name, company.is_active AS company_is_active
       FROM admin_support_sessions support
       JOIN companies company ON company.id = support.company_id
       WHERE support.id = $1 AND support.admin_user_id = $2 FOR UPDATE OF support`,
      [req.params.sessionId, req.user.id]
    );
    const support = existing.rows[0];
    if (support) req.adminAuditCompanyId = support.company_id;
    if (!support || support.status !== 'active' || new Date(support.expires_at) <= new Date()) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Support session is not active.' });
    }
    if (!support.company_is_active) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Suspended companies cannot receive write elevation.' });
    }
    const durationMinutes = Math.min(15, Math.max(1, Number(process.env.SUPPORT_WRITE_MINUTES) || 10));
    const result = await client.query(
      `UPDATE admin_support_sessions
       SET write_elevated_until = LEAST(
             expires_at,
             CURRENT_TIMESTAMP + ($1::double precision * INTERVAL '1 minute')
           ), write_reason = $2, last_used_at = CURRENT_TIMESTAMP
       WHERE id = $3 RETURNING *`,
      [durationMinutes, reason, support.id]
    );
    await recordAdminAudit({
      req, queryable: client, companyId: support.company_id,
      supportSessionId: support.id, action: 'support.session.elevated',
      resourceType: 'support_session', resourceId: support.id, reason,
      afterValues: { writeElevatedUntil: result.rows[0].write_elevated_until },
    });
    await client.query('COMMIT');
    res.json({ supportSession: { ...result.rows[0], company_name: support.company_name, accessLevel: 'write' } });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return sendError(res, error, 'Failed to elevate the support session.');
  } finally { client.release(); }
});

router.delete('/support-sessions/:sessionId', async (req, res) => {
  const client = await pgPool.connect();
  try {
    const reason = requireReason(req);
    await client.query('BEGIN');
    const existing = await client.query(
      `SELECT * FROM admin_support_sessions
       WHERE id = $1 AND admin_user_id = $2 FOR UPDATE`,
      [req.params.sessionId, req.user.id]
    );
    const support = existing.rows[0];
    if (support) req.adminAuditCompanyId = support.company_id;
    if (!support) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Support session not found.' }); }
    const result = await client.query(
      `UPDATE admin_support_sessions SET status = 'ended', ended_at = CURRENT_TIMESTAMP,
              ended_by = $1, write_elevated_until = NULL
       WHERE id = $2 RETURNING *`,
      [req.user.id, support.id]
    );
    await recordAdminAudit({
      req, queryable: client, companyId: support.company_id,
      supportSessionId: support.id, action: 'support.session.ended',
      resourceType: 'support_session', resourceId: support.id, reason,
      beforeValues: support, afterValues: result.rows[0],
    });
    await client.query('COMMIT');
    res.json({ success: true });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return sendError(res, error, 'Failed to end the support session.');
  } finally { client.release(); }
});

router.get('/jobs', async (req, res) => {
  try {
    const limit = pageLimit(req.query.limit);
    const cursor = numberId(req.query.cursor);
    const companyId = numberId(req.query.companyId);
    const cycleId = numberId(req.query.cycleId);
    const salesZoneId = numberId(req.query.salesZoneId);
    const status = String(req.query.status || 'all');
    const search = cleanSearch(req.query.search);
    const params = [];
    const where = [];
    if (req.query.dismissed !== 'include') where.push('job.queue_dismissed_at IS NULL');
    if (cursor) { params.push(cursor); where.push(`job.id < $${params.length}`); }
    if (companyId) { params.push(companyId); where.push(`job.company_id = $${params.length}`); }
    if (cycleId) { params.push(cycleId); where.push(`job.sop_cycle_id = $${params.length}`); }
    if (salesZoneId) { params.push(salesZoneId); where.push(`job.sales_zone_id = $${params.length}`); }
    if (status !== 'all') { params.push(status); where.push(`job.status = $${params.length}`); }
    if (search) {
      params.push(`%${search}%`);
      where.push(`(job.sku_code ILIKE $${params.length} OR job.method ILIKE $${params.length} OR company.name ILIKE $${params.length} OR job.error ILIKE $${params.length})`);
    }
    params.push(limit + 1);
    const result = await pgPool.query(
      `SELECT job.id, job.company_id, company.name AS company_name,
              job.sop_cycle_id, cycle.name AS cycle_name,
              job.sales_zone_id, zone.name AS sales_zone_name,
              job.cycle_zone_id, job.dataset_id, job.sku_code, job.method,
              job.status, job.progress, job.error, job.reason, job.created_at,
              job.started_at, job.completed_at, job.updated_at,
              job.queue_dismissed_at,
              EXTRACT(EPOCH FROM (COALESCE(job.completed_at, CURRENT_TIMESTAMP)
                - COALESCE(job.started_at, job.created_at)))::double precision AS runtime_seconds,
              (cycle.is_completed = TRUE AND EXISTS (
                SELECT 1 FROM forecast_zone_finalizations finalization
                WHERE finalization.cycle_zone_id = job.cycle_zone_id
              )) AS protected
       FROM optimization_jobs job
       JOIN companies company ON company.id = job.company_id
       LEFT JOIN sop_cycles cycle ON cycle.id = job.sop_cycle_id
       LEFT JOIN sales_zones zone ON zone.id = job.sales_zone_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY job.id DESC LIMIT $${params.length}`,
      params
    );
    const hasMore = result.rows.length > limit;
    const items = result.rows.slice(0, limit);
    res.json({ items, nextCursor: hasMore ? items.at(-1)?.id : null });
  } catch (error) {
    return sendError(res, error, 'Failed to load optimization jobs.');
  }
});

async function mutateJob(req, res, action) {
  const client = await pgPool.connect();
  try {
    const jobId = numberId(req.params.jobId);
    const reason = requireReason(req);
    await client.query('BEGIN');
    const existing = await client.query(
      `SELECT job.*, cycle.is_completed,
              EXISTS (SELECT 1 FROM forecast_zone_finalizations finalization
                      WHERE finalization.cycle_zone_id = job.cycle_zone_id) AS finalized
       FROM optimization_jobs job
       LEFT JOIN sop_cycles cycle ON cycle.id = job.sop_cycle_id
       WHERE job.id = $1 FOR UPDATE OF job`,
      [jobId]
    );
    const job = existing.rows[0];
    if (job) req.adminAuditCompanyId = job.company_id;
    if (!job) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Optimization job not found.' }); }
    if ((job.is_completed && job.finalized) && action !== 'dismiss') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Jobs belonging to a finalized completed cycle are immutable.' });
    }
    let updated;
    if (action === 'retry') {
      if (!['failed', 'cancelled'].includes(job.status)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Only failed or cancelled jobs can be retried.' });
      }
      updated = await client.query(
        `UPDATE optimization_jobs SET status = 'pending', progress = 0,
                error = NULL, started_at = NULL, completed_at = NULL,
                queue_dismissed_at = NULL, optimization_id = $1,
                updated_at = CURRENT_TIMESTAMP
         WHERE id = $2 RETURNING *`,
        [crypto.randomUUID(), jobId]
      );
    } else if (action === 'cancel') {
      if (!['pending', 'running'].includes(job.status)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Only pending or running jobs can be cancelled.' });
      }
      updated = await client.query(
        `UPDATE optimization_jobs SET status = 'cancelled', progress = 100,
                completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP),
                updated_at = CURRENT_TIMESTAMP,
                error = COALESCE(error, $1)
         WHERE id = $2 RETURNING *`,
        [`Cancelled by platform admin: ${reason}`, jobId]
      );
    } else {
      if (!terminalJobStatuses.has(job.status)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Only terminal jobs can be dismissed.' });
      }
      updated = await client.query(
        `UPDATE optimization_jobs SET queue_dismissed_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *`,
        [jobId]
      );
    }
    await recordAdminAudit({
      req, queryable: client, companyId: job.company_id,
      action: `job.${action}`, resourceType: 'optimization_job', resourceId: jobId,
      reason, beforeValues: job, afterValues: updated.rows[0],
    });
    await client.query('COMMIT');
    res.json({ job: updated.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return sendError(res, error, `Failed to ${action} the optimization job.`);
  } finally { client.release(); }
}

for (const action of ['retry', 'cancel', 'dismiss']) {
  router.post(`/jobs/:jobId/${action}`, (req, res) => mutateJob(req, res, action));
}

router.get('/workers', async (req, res) => {
  try {
    const staleMs = Math.max(15000, Number(process.env.MONITORING_WORKER_STALE_MS || 45000));
    const result = await pgPool.query(
      `SELECT worker_id, hostname, process_id, concurrency_limit, active_jobs,
              memory_rss_bytes, started_at, last_seen_at, metadata,
              last_seen_at >= CURRENT_TIMESTAMP
                - ($1::double precision * INTERVAL '1 millisecond') AS fresh
       FROM optimization_worker_heartbeats ORDER BY last_seen_at DESC`,
      [staleMs]
    );
    res.json({ workers: result.rows, collectedAt: new Date().toISOString() });
  } catch (error) {
    return sendError(res, error, 'Failed to load worker health.');
  }
});

const auditFilters = (req, { includeCursor = true } = {}) => {
  const params = [];
  const where = [];
  const companyId = numberId(req.query.companyId);
  const actorId = numberId(req.query.actorId);
  const cursor = numberId(req.query.cursor);
  const outcome = String(req.query.outcome || 'all');
  const search = cleanSearch(req.query.search);
  if (companyId) { params.push(companyId); where.push(`event.company_id = $${params.length}`); }
  if (actorId) { params.push(actorId); where.push(`event.actor_user_id = $${params.length}`); }
  if (includeCursor && cursor) { params.push(cursor); where.push(`event.id < $${params.length}`); }
  if (outcome !== 'all') { params.push(outcome); where.push(`event.outcome = $${params.length}`); }
  if (search) {
    params.push(`%${search}%`);
    where.push(`(event.action ILIKE $${params.length} OR event.reason ILIKE $${params.length} OR company.name ILIKE $${params.length} OR actor.username ILIKE $${params.length})`);
  }
  return { params, where };
};

const auditSelect = `SELECT event.id, event.actor_user_id, actor.username AS actor_username,
       event.company_id, company.name AS company_name, event.support_session_id,
       event.action, event.resource_type, event.resource_id, event.reason,
       event.outcome, event.request_id, event.ip_address, event.user_agent,
       event.before_values, event.after_values, event.details, event.created_at
FROM admin_audit_events event
LEFT JOIN users actor ON actor.id = event.actor_user_id
LEFT JOIN companies company ON company.id = event.company_id`;

router.get('/audit', async (req, res) => {
  try {
    const limit = pageLimit(req.query.limit);
    const { params, where } = auditFilters(req);
    params.push(limit + 1);
    const result = await pgPool.query(
      `${auditSelect} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY event.id DESC LIMIT $${params.length}`,
      params
    );
    const hasMore = result.rows.length > limit;
    const items = result.rows.slice(0, limit);
    res.json({ items, nextCursor: hasMore ? items.at(-1)?.id : null });
  } catch (error) {
    return sendError(res, error, 'Failed to load the admin audit trail.');
  }
});

const csvCell = value => `"${String(value ?? '').replaceAll('"', '""')}"`;

router.get('/audit/export', async (req, res) => {
  try {
    const { params, where } = auditFilters(req, { includeCursor: false });
    const result = await pgPool.query(
      `${auditSelect} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY event.id DESC LIMIT 10000`,
      params
    );
    const header = ['ID', 'Timestamp', 'Outcome', 'Action', 'Company', 'Actor', 'Resource', 'Reason', 'Request ID', 'IP address'];
    const rows = result.rows.map(event => [
      event.id, event.created_at?.toISOString?.() || event.created_at,
      event.outcome, event.action, event.company_name, event.actor_username,
      [event.resource_type, event.resource_id].filter(Boolean).join(':'),
      event.reason, event.request_id, event.ip_address,
    ]);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="forecast-alchemy-admin-audit.csv"');
    res.send([header, ...rows].map(row => row.map(csvCell).join(',')).join('\n'));
  } catch (error) {
    return sendError(res, error, 'Failed to export the admin audit trail.');
  }
});

export default router;
