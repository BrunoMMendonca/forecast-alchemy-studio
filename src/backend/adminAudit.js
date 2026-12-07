import { pgPool } from './db.js';

const secretKey = /password|token|secret|authorization|cookie|csv|forecast/i;
const maxStringLength = 2000;
const maxCollectionLength = 50;
const sensitiveString = /Bearer\s+[A-Za-z0-9._~+\/-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|\b[A-Fa-f0-9]{32,}\b|\b[A-Za-z0-9_-]{48,}\b/g;

export function sanitizeAuditValue(value, depth = 0) {
  if (value === null || value === undefined) return value ?? null;
  if (depth > 5) return '[truncated]';
  if (typeof value === 'string') {
    const truncated = value.length > maxStringLength
      ? `${value.slice(0, maxStringLength)}…[truncated]`
      : value;
    return truncated.replace(sensitiveString, '[redacted]');
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, maxCollectionLength)
      .map(item => sanitizeAuditValue(item, depth + 1));
  }
  const sanitized = {};
  for (const [key, nested] of Object.entries(value).slice(0, maxCollectionLength)) {
    sanitized[key] = secretKey.test(key)
      ? '[redacted]'
      : sanitizeAuditValue(nested, depth + 1);
  }
  return sanitized;
}

const normalizeIp = req => {
  const forwarded = req.headers?.['x-forwarded-for'];
  const candidate = Array.isArray(forwarded)
    ? forwarded[0]
    : String(forwarded || req.ip || '').split(',')[0].trim();
  if (!candidate) return null;
  return candidate.startsWith('::ffff:') ? candidate.slice(7) : candidate;
};

export async function recordAdminAudit({
  req,
  queryable = pgPool,
  companyId = null,
  supportSessionId = null,
  action,
  resourceType = null,
  resourceId = null,
  reason = null,
  outcome = 'success',
  beforeValues = null,
  afterValues = null,
  details = {},
}) {
  try {
    await queryable.query(
      `INSERT INTO admin_audit_events (
         actor_user_id, company_id, support_session_id, action,
         resource_type, resource_id, reason, outcome, request_id,
         ip_address, user_agent, before_values, after_values, details
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9,
         $10, $11, $12, $13, $14
       )`,
      [
        req?.user?.id || null,
        companyId || req?.authz?.companyId || null,
        supportSessionId || req?.authz?.supportSession?.id || null,
        action,
        resourceType,
        resourceId === null || resourceId === undefined ? null : String(resourceId),
        reason === null ? null : sanitizeAuditValue(String(reason)),
        outcome,
        req?.requestId || null,
        normalizeIp(req),
        String(req?.headers?.['user-agent'] || '').slice(0, 1000) || null,
        beforeValues === null ? null : sanitizeAuditValue(beforeValues),
        afterValues === null ? null : sanitizeAuditValue(afterValues),
        sanitizeAuditValue(details),
      ]
    );
  } catch (error) {
    console.error('[admin-audit] Failed to record event:', error);
  }
}

export function auditSupportMutation(req, res, next) {
  if (!req.authz?.supportSession || ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }
  const startedAt = Date.now();
  res.on('finish', () => {
    recordAdminAudit({
      req,
      companyId: req.authz.companyId,
      supportSessionId: req.authz.supportSession.id,
      action: `support.${req.method.toLowerCase()}`,
      resourceType: 'api_route',
      resourceId: req.originalUrl,
      reason: req.authz.supportSession.write_reason,
      outcome: res.statusCode < 400 ? 'success' : res.statusCode === 403 ? 'denied' : 'failed',
      details: {
        method: req.method,
        path: req.originalUrl,
        statusCode: res.statusCode,
        durationMs: Date.now() - startedAt,
        body: sanitizeAuditValue(req.body || {}),
      },
    });
  });
  return next();
}
