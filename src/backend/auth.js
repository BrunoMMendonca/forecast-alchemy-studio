import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import { pgPool } from './db.js';
import { recordAdminAudit } from './adminAudit.js';

const developmentJwtSecret = 'your-secret-key-change-in-production';
if (process.env.NODE_ENV === 'production'
  && (!process.env.JWT_SECRET || process.env.JWT_SECRET === developmentJwtSecret)) {
  throw new Error('JWT_SECRET must be configured with a non-default value in production.');
}
const JWT_SECRET = process.env.JWT_SECRET || developmentJwtSecret;
const JWT_EXPIRES_IN = '24h';
const REFRESH_TOKEN_EXPIRES_IN = '7d';

// Authentication middleware
export const authenticateToken = async (req, res, next) => {
  // Route modules still carry legacy per-handler authentication. The API
  // router authenticates tenant requests once so support context is preserved.
  if (req.user) return next();
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    
    // Check if session is still valid
    const sessionResult = await pgPool.query(
      'SELECT * FROM user_sessions WHERE session_token = $1 AND is_active = TRUE AND expires_at > NOW()',
      [token]
    );

    if (sessionResult.rows.length === 0) {
      return res.status(401).json({ error: 'Session expired or invalid' });
    }

    // Get user details
    const userResult = await pgPool.query(
      `SELECT users.id, users.username, users.email, users.first_name,
              users.last_name, users.company_id, users.is_super_admin,
              users.is_active,
              COALESCE(company.is_active, TRUE) AS company_is_active
       FROM users
       LEFT JOIN companies company ON company.id = users.company_id
       WHERE users.id = $1`,
      [decoded.userId]
    );

    if (userResult.rows.length === 0 || !userResult.rows[0].is_active) {
      return res.status(401).json({ error: 'User not found or inactive' });
    }

    const user = userResult.rows[0];
    if (!user.is_super_admin && user.company_id && !user.company_is_active) {
      return res.status(403).json({
        error: 'Company access is suspended.',
        code: 'COMPANY_SUSPENDED',
      });
    }

    req.user = user;
    await pgPool.query(
      'UPDATE user_sessions SET last_used_at = CURRENT_TIMESTAMP WHERE session_token = $1',
      [token]
    );
    next();
  } catch (error) {
    console.error('Token verification error:', error);
    return res.status(403).json({ error: 'Invalid token' });
  }
};

export const requireSuperAdmin = (req, res, next) => {
  if (!req.user?.is_super_admin) {
    return res.status(403).json({
      error: 'Platform super-admin access is required.',
      code: 'SUPER_ADMIN_REQUIRED',
    });
  }
  return next();
};

const supportSessionHeader = req => {
  const value = req.headers['x-support-session'];
  return Array.isArray(value) ? value[0] : value;
};

const isReadMethod = method => ['GET', 'HEAD', 'OPTIONS'].includes(method);

const normalizedRoleScope = roles => ({
  unrestricted: roles.some(role => !role.division_id && !role.sales_zone_id),
  grants: roles.map(role => ({
    divisionId: Number(role.division_id) || null,
    salesZoneId: Number(role.sales_zone_id) || null,
  })),
});

const scopedExpression = (expression, placeholder) => {
  if (!expression) return null;
  return typeof expression === 'function'
    ? expression(placeholder)
    : `${expression} = ${placeholder}`;
};

// Adds an allow-list predicate to tenant collection queries. Each role grant is
// kept intact so a combined division/zone grant cannot accidentally broaden to
// every item in either scope.
export const appendTenantScopeFilter = (
  req,
  params,
  { division: divisionExpression = null, salesZone: salesZoneExpression = null }
) => {
  const roleScope = req.authz?.roleScope;
  if (!roleScope || roleScope.unrestricted) return '';

  const clauses = roleScope.grants.map(grant => {
    const parts = [];
    if (grant.divisionId) {
      params.push(grant.divisionId);
      const expression = scopedExpression(divisionExpression, `$${params.length}`);
      if (!expression) return null;
      parts.push(expression);
    }
    if (grant.salesZoneId) {
      params.push(grant.salesZoneId);
      const expression = scopedExpression(salesZoneExpression, `$${params.length}`);
      if (!expression) return null;
      parts.push(expression);
    }
    return parts.length > 0 ? `(${parts.join(' AND ')})` : null;
  }).filter(Boolean);

  return clauses.length > 0 ? ` AND (${clauses.join(' OR ')})` : ' AND FALSE';
};

export const resolveTenantContext = async (req, res, next) => {
  const actorCompanyId = req.user?.company_id || null;
  const supportSessionId = supportSessionHeader(req);
  req.authz = {
    actorCompanyId,
    companyId: actorCompanyId,
    supportSession: null,
    canWrite: true,
  };

  if (!req.user?.is_super_admin || !supportSessionId) {
    if (!actorCompanyId) {
      return res.status(403).json({
        error: 'No company context is available.',
        code: 'COMPANY_CONTEXT_REQUIRED',
      });
    }
    return next();
  }

  try {
    const result = await pgPool.query(
      `SELECT support.id, support.company_id, support.reason, support.status,
              support.started_at, support.expires_at,
              support.write_elevated_until, support.write_reason,
              company.name AS company_name, company.is_active AS company_is_active
       FROM admin_support_sessions support
       JOIN companies company ON company.id = support.company_id
       WHERE support.id = $1 AND support.admin_user_id = $2`,
      [supportSessionId, req.user.id]
    );
    const support = result.rows[0];
    if (!support || support.status !== 'active') {
      await recordAdminAudit({
        req,
        action: 'support.context.denied',
        resourceType: 'support_session',
        resourceId: supportSessionId,
        outcome: 'denied',
        details: { code: 'SUPPORT_SESSION_INVALID' },
      });
      return res.status(403).json({
        error: 'Support session is invalid or has ended.',
        code: 'SUPPORT_SESSION_INVALID',
      });
    }
    const now = Date.now();
    if (new Date(support.expires_at).getTime() <= now) {
      await pgPool.query(
        `UPDATE admin_support_sessions
         SET status = 'expired', ended_at = COALESCE(ended_at, CURRENT_TIMESTAMP)
         WHERE id = $1 AND status = 'active'`,
        [support.id]
      );
      await recordAdminAudit({
        req,
        companyId: support.company_id,
        supportSessionId: support.id,
        action: 'support.session.expired',
        resourceType: 'support_session',
        resourceId: support.id,
        outcome: 'denied',
        reason: support.reason,
      });
      return res.status(403).json({
        error: 'Support session has expired.',
        code: 'SUPPORT_SESSION_EXPIRED',
      });
    }
    const writeElevated = support.write_elevated_until
      && new Date(support.write_elevated_until).getTime() > now;
    req.authz = {
      actorCompanyId,
      companyId: support.company_id,
      supportSession: support,
      canWrite: Boolean(writeElevated),
    };
    // Existing tenant handlers consistently use req.user.company_id. Replace it
    // only after deriving and validating the target on the server.
    req.user.company_id = support.company_id;
    await pgPool.query(
      'UPDATE admin_support_sessions SET last_used_at = CURRENT_TIMESTAMP WHERE id = $1',
      [support.id]
    );

    if (!isReadMethod(req.method)) {
      if (!support.company_is_active) {
        await recordAdminAudit({
          req,
          companyId: support.company_id,
          supportSessionId: support.id,
          action: 'support.write.denied',
          resourceType: 'api_route',
          resourceId: req.originalUrl,
          outcome: 'denied',
          reason: support.write_reason || support.reason,
          details: { code: 'COMPANY_SUSPENDED' },
        });
        return res.status(403).json({
          error: 'Suspended companies are read-only in support mode.',
          code: 'COMPANY_SUSPENDED',
        });
      }
      if (!writeElevated) {
        await recordAdminAudit({
          req,
          companyId: support.company_id,
          supportSessionId: support.id,
          action: 'support.write.denied',
          resourceType: 'api_route',
          resourceId: req.originalUrl,
          outcome: 'denied',
          reason: support.reason,
          details: { code: 'SUPPORT_WRITE_ELEVATION_REQUIRED' },
        });
        return res.status(403).json({
          error: 'Write elevation is required for this support action.',
          code: 'SUPPORT_WRITE_ELEVATION_REQUIRED',
        });
      }
    }
    return next();
  } catch (error) {
    console.error('[tenant-context] Failed to resolve support session:', error);
    return res.status(500).json({ error: 'Failed to resolve company context.' });
  }
};

const requestedResourceScope = async req => {
  let divisionId = Number(
    req.body?.divisionId || req.query?.divisionId
      || req.path.match(/^\/divisions\/(\d+)/)?.[1]
  ) || null;
  let salesZoneId = Number(
    req.body?.salesZoneId || req.query?.salesZoneId
      || req.params?.salesZoneId || req.params?.zoneId
      || req.path.match(/^\/sales-zones\/(\d+)/)?.[1]
      || req.path.match(/^\/sop-cycles\/\d+\/zones\/(\d+)/)?.[1]
  ) || null;
  const cycleId = Number(
    req.body?.cycleId || req.query?.cycleId || req.params?.cycleId
      || req.path.match(/\/sop-cycles\/(\d+)/)?.[1]
  ) || null;
  const datasetId = Number(
    req.body?.datasetId || req.query?.datasetId || req.params?.datasetId
      || req.path.match(/^\/datasets\/(\d+)/)?.[1]
  ) || null;
  const cycleZoneId = Number(
    req.body?.cycleZoneId || req.query?.cycleZoneId || req.params?.cycleZoneId
      || req.path.match(/^\/forecast\/selections\/(\d+)/)?.[1]
  ) || null;
  const datasetSourceId = Number(
    req.body?.datasetSourceId || req.query?.datasetSourceId || req.params?.datasetSourceId
  ) || null;

  if (cycleZoneId && (!divisionId || !salesZoneId)) {
    const result = await pgPool.query(
      `SELECT cycle.division_id, zone.sales_zone_id
       FROM forecast_cycle_zones zone
       JOIN sop_cycles cycle ON cycle.id = zone.sop_cycle_id
       WHERE zone.id = $1 AND zone.company_id = $2`,
      [cycleZoneId, req.authz.companyId]
    );
    divisionId ||= result.rows[0]?.division_id || null;
    salesZoneId ||= result.rows[0]?.sales_zone_id || null;
  }
  if (cycleId && (!divisionId || !salesZoneId)) {
    const result = await pgPool.query(
      `SELECT cycle.division_id, zone.sales_zone_id
       FROM sop_cycles cycle
       LEFT JOIN forecast_cycle_zones zone
         ON zone.sop_cycle_id = cycle.id
        AND $3::integer IS NOT NULL
        AND zone.sales_zone_id = $3
       WHERE cycle.id = $1 AND cycle.company_id = $2
       LIMIT 1`,
      [cycleId, req.authz.companyId, salesZoneId]
    );
    divisionId ||= result.rows[0]?.division_id || null;
    salesZoneId ||= result.rows[0]?.sales_zone_id || null;
  }
  if (datasetId && (!divisionId || !salesZoneId)) {
    const result = await pgPool.query(
      `SELECT division_id, sales_zone_id FROM datasets
       WHERE id = $1 AND company_id = $2`,
      [datasetId, req.authz.companyId]
    );
    divisionId ||= result.rows[0]?.division_id || null;
    salesZoneId ||= result.rows[0]?.sales_zone_id || null;
  }
  if (datasetSourceId && (!divisionId || !salesZoneId)) {
    const result = await pgPool.query(
      `SELECT division_id, sales_zone_id FROM dataset_sources
       WHERE id = $1 AND company_id = $2`,
      [datasetSourceId, req.authz.companyId]
    );
    divisionId ||= result.rows[0]?.division_id || null;
    salesZoneId ||= result.rows[0]?.sales_zone_id || null;
  }
  const optimizationReference = req.path.match(
    /^\/(?:optimizations\/)?(?:results\/)?([^/]+)\/(?:cancel|pause|retry)$/
  )?.[1] || req.path.match(/^\/forecast\/optimization\/([^/]+)/)?.[1];
  if (optimizationReference && (!divisionId || !salesZoneId)) {
    const result = await pgPool.query(
      `SELECT COALESCE(dataset.division_id, cycle.division_id) AS division_id,
              COALESCE(job.sales_zone_id, dataset.sales_zone_id) AS sales_zone_id
       FROM optimization_jobs job
       LEFT JOIN datasets dataset ON dataset.id = job.dataset_id
       LEFT JOIN sop_cycles cycle ON cycle.id = job.sop_cycle_id
       WHERE job.optimization_id::text = $1 AND job.company_id = $2
       LIMIT 1`,
      [decodeURIComponent(optimizationReference), req.authz.companyId]
    );
    divisionId ||= result.rows[0]?.division_id || null;
    salesZoneId ||= result.rows[0]?.sales_zone_id || null;
  }
  const resultHash = req.path.match(/^\/optimizations\/results\/([^/]+)$/)?.[1];
  if (resultHash && (!divisionId || !salesZoneId)) {
    const result = await pgPool.query(
      `SELECT COALESCE(dataset.division_id, cycle.division_id) AS division_id,
              COALESCE(job.sales_zone_id, dataset.sales_zone_id) AS sales_zone_id
       FROM optimization_results optimization_result
       JOIN optimization_jobs job ON job.id = optimization_result.job_id
       LEFT JOIN datasets dataset ON dataset.id = job.dataset_id
       LEFT JOIN sop_cycles cycle ON cycle.id = job.sop_cycle_id
       WHERE optimization_result.hash = $1 AND optimization_result.company_id = $2
       LIMIT 1`,
      [decodeURIComponent(resultHash), req.authz.companyId]
    );
    divisionId ||= result.rows[0]?.division_id || null;
    salesZoneId ||= result.rows[0]?.sales_zone_id || null;
  }
  return { divisionId, salesZoneId };
};

const roleMatchesScope = (role, scope) => {
  const roleDivision = Number(role.division_id) || null;
  const roleZone = Number(role.sales_zone_id) || null;
  if (!roleDivision && !roleZone) return true;
  if (roleDivision && roleDivision !== Number(scope.divisionId)) return false;
  if (roleZone && roleZone !== Number(scope.salesZoneId)) return false;
  return true;
};

// Role enforcement for tenant routes. SQL handlers remain responsible for
// company ownership, while this layer validates direct resource access and
// supplies collection queries with the actor's exact role grants.
export const enforceTenantRole = async (req, res, next) => {
  if (req.user?.is_super_admin) {
    req.authz.roleScope = { unrestricted: true, grants: [] };
    return next();
  }
  try {
    const result = await pgPool.query(
      `SELECT role_type, division_id, sales_zone_id FROM user_roles
       WHERE user_id = $1 AND company_id = $2 AND is_active = TRUE`,
      [req.user.id, req.authz.companyId]
    );
    const roles = result.rows;
    req.userRoles = roles;
    if (roles.length === 0) {
      return res.status(403).json({ error: 'No active role grants access.', code: 'ROLE_REQUIRED' });
    }
    req.authz.roleScope = normalizedRoleScope(roles);
    if (roles.some(role => role.role_type === 'company_admin')) {
      req.authz.roleScope = { unrestricted: true, grants: [] };
      return next();
    }

    const scope = await requestedResourceScope(req);
    if (isReadMethod(req.method)) {
      const scopedZoneCollection = /^\/sop-cycles\/\d+\/zones\/?$/.test(req.path);
      if (!scopedZoneCollection && (scope.divisionId || scope.salesZoneId)
        && !roles.some(role => roleMatchesScope(role, scope))) {
        return res.status(403).json({
          error: 'The requested resource is outside the user role scope.',
          code: 'ROLE_SCOPE_DENIED',
        });
      }
      return next();
    }

    const administrationRoute = /^\/(setup|divisions|sales-zones|organization-structure-config|planning-cadence-configs|settings|field-mappings|field-definitions)(\/|$)/.test(req.path);
    if (administrationRoute) {
      return res.status(403).json({
        error: 'Company administrator access is required for organization configuration.',
        code: 'COMPANY_ADMIN_REQUIRED',
      });
    }
    if (/\/finalize(?:\/|$)/.test(req.path)
      && !roles.some(role => ['division_admin', 'sales_zone_admin'].includes(role.role_type))) {
      return res.status(403).json({
        error: 'An administrator within this forecast scope is required to finalize.',
        code: 'FORECAST_ADMIN_REQUIRED',
      });
    }
    if (roles.every(role => role.role_type === 'viewer')) {
      return res.status(403).json({ error: 'Viewer access is read-only.', code: 'READ_ONLY_ROLE' });
    }
    const mutableRoles = roles.filter(role => [
      'division_admin', 'sales_zone_admin', 'analyst'
    ].includes(role.role_type));
    if ((scope.divisionId || scope.salesZoneId)
      && mutableRoles.some(role => roleMatchesScope(role, scope))) {
      return next();
    }
    if (!scope.divisionId && !scope.salesZoneId
      && mutableRoles.some(role => !role.division_id && !role.sales_zone_id)) {
      return next();
    }
    return res.status(403).json({
      error: 'The requested resource is outside the user role scope.',
      code: 'ROLE_SCOPE_DENIED',
    });
  } catch (error) {
    console.error('[tenant-role] Authorization failed:', error);
    return res.status(500).json({ error: 'Authorization check failed.' });
  }
};

// Authorization middleware for role-based access control
export const requireRole = (allowedRoles) => {
  return async (req, res, next) => {
    try {
      const userId = req.user.id;
      const companyId = req.user.company_id;

      if (req.user.is_super_admin) {
        req.userRoles = [{ role_type: 'super_admin', division_id: null, sales_zone_id: null }];
        return next();
      }

      if (!companyId) {
        return res.status(403).json({ error: 'User not associated with any company' });
      }

      // Get user's roles for this company
      const result = await pgPool.query(
        'SELECT role_type, division_id, sales_zone_id FROM user_roles WHERE user_id = $1 AND company_id = $2 AND is_active = true',
        [userId, companyId]
      );

      if (result.rows.length === 0) {
        return res.status(403).json({ error: 'User not authorized for this company' });
      }

      // Check if user has any of the allowed roles
      const userRoles = result.rows.map(row => row.role_type);
      const hasPermission = userRoles.some(role => allowedRoles.includes(role));

      if (!hasPermission) {
        return res.status(403).json({ 
          error: `Access denied. Required roles: ${allowedRoles.join(', ')}. Your roles: ${userRoles.join(', ')}` 
        });
      }

      // Store user's role context for use in other middleware
      req.userRoles = result.rows;
      next();
    } catch (error) {
      console.error('Authorization error:', error);
      return res.status(500).json({ error: 'Authorization check failed' });
    }
  };
};

// Convenience middleware for specific roles
export const requireCompanyAdmin = () => requireRole(['company_admin']);
export const requireDivisionAdmin = () => requireRole(['company_admin', 'division_admin']);
export const requireSalesZoneAdmin = () => requireRole(['company_admin', 'division_admin', 'sales_zone_admin']);
export const requireClusterAdmin = requireSalesZoneAdmin;
export const requireAnalyst = () => requireRole(['company_admin', 'division_admin', 'sales_zone_admin', 'analyst']);
export const requireViewer = () => requireRole(['company_admin', 'division_admin', 'sales_zone_admin', 'analyst', 'viewer']);

// Division-specific authorization
export const requireDivisionAccess = (divisionId) => {
  return async (req, res, next) => {
    try {
      const userId = req.user.id;
      const companyId = req.user.company_id;

      if (req.user.is_super_admin) return next();

      // Company admins have access to all divisions
      const companyAdminCheck = await pgPool.query(
        'SELECT 1 FROM user_roles WHERE user_id = $1 AND company_id = $2 AND role_type = $3 AND is_active = true',
        [userId, companyId, 'company_admin']
      );

      if (companyAdminCheck.rows.length > 0) {
        return next();
      }

      // Check if user has access to the specific division
      const result = await pgPool.query(
        'SELECT 1 FROM user_roles WHERE user_id = $1 AND company_id = $2 AND division_id = $3 AND is_active = true',
        [userId, companyId, divisionId]
      );

      if (result.rows.length === 0) {
        return res.status(403).json({ error: 'Access denied to this division' });
      }

      next();
    } catch (error) {
      console.error('Division access check error:', error);
      return res.status(500).json({ error: 'Division access check failed' });
    }
  };
};

export const requireSalesZoneAccess = (salesZoneId) => {
  return async (req, res, next) => {
    try {
      const userId = req.user.id;
      const companyId = req.user.company_id;

      if (req.user.is_super_admin) return next();

      // Company admins have access to all sales zones.
      const companyAdminCheck = await pgPool.query(
        'SELECT 1 FROM user_roles WHERE user_id = $1 AND company_id = $2 AND role_type = $3 AND is_active = true',
        [userId, companyId, 'company_admin']
      );

      if (companyAdminCheck.rows.length > 0) {
        return next();
      }

      // Division admins have access to sales zones assigned to their divisions.
      const divisionAdminCheck = await pgPool.query(
        `SELECT 1 FROM user_roles ur
         JOIN division_sales_zones assignment ON ur.division_id = assignment.division_id
         WHERE ur.user_id = $1 AND ur.company_id = $2 AND ur.role_type = $3 
         AND assignment.sales_zone_id = $4 AND assignment.is_active = TRUE
         AND ur.is_active = true`,
        [userId, companyId, 'division_admin', salesZoneId]
      );

      if (divisionAdminCheck.rows.length > 0) {
        return next();
      }

      // Check if user has direct access to the specific sales zone.
      const result = await pgPool.query(
        'SELECT 1 FROM user_roles WHERE user_id = $1 AND company_id = $2 AND sales_zone_id = $3 AND is_active = true',
        [userId, companyId, salesZoneId]
      );

      if (result.rows.length === 0) {
        return res.status(403).json({ error: 'Access denied to this sales zone' });
      }

      next();
    } catch (error) {
      console.error('Sales-zone access check error:', error);
      return res.status(500).json({ error: 'Sales-zone access check failed' });
    }
  };
};
export const requireClusterAccess = requireSalesZoneAccess;

// Legacy middleware for backward compatibility
export const requireAdmin = () => requireCompanyAdmin();

// Company owner check (company_admin role is considered owner)
export const requireCompanyOwner = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const companyId = req.user.company_id;

    if (req.user.is_super_admin) return next();

    const result = await pgPool.query(
      'SELECT role_type FROM user_roles WHERE user_id = $1 AND company_id = $2 AND is_active = true',
      [userId, companyId]
    );

    if (result.rows.length === 0) {
      return res.status(403).json({ error: 'User not authorized for this company' });
    }

    const userRoles = result.rows.map(row => row.role_type);
    if (!userRoles.includes('company_admin')) {
      return res.status(403).json({ error: 'Only company admins can perform this action' });
    }

    next();
  } catch (error) {
    console.error('Owner check error:', error);
    return res.status(500).json({ error: 'Owner check failed' });
  }
};

// User registration (Development version - bypasses email verification)
export const registerUser = async (userData) => {
  const { email, username, password, first_name, last_name } = userData;
  
  // Check if user already exists
  const existingUser = await pgPool.query(
    'SELECT id FROM users WHERE email = $1 OR username = $2',
    [email, username]
  );

  if (existingUser.rows.length > 0) {
    throw new Error('User with this email or username already exists');
  }

  // Hash password
  const saltRounds = 12;
  const passwordHash = await bcrypt.hash(password, saltRounds);

  // Start a transaction to create user and temporary company
  const client = await pgPool.connect();
  
  try {
    await client.query('BEGIN');

    // Create a temporary company for the user
    const companyResult = await client.query(
      `INSERT INTO companies (name, description, country, company_size, is_active, created_by)
       VALUES ($1, $2, $3, $4, $5, NULL)
       RETURNING id`,
      [
        `${first_name || username}'s Company`,
        'Temporary company - replace with your actual company',
        'US',
        'startup',
        true
      ]
    );

    const companyId = companyResult.rows[0].id;

    // Create the user with the company_id
    const userResult = await client.query(
      `INSERT INTO users (company_id, username, email, password_hash, first_name, last_name, is_active, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE, NULL)
       RETURNING id, username, email, first_name, last_name, company_id`,
      [companyId, username, email, passwordHash, first_name, last_name]
    );

    // Update the company's created_by to reference the new user
    await client.query(
      'UPDATE companies SET created_by = $1 WHERE id = $2',
      [userResult.rows[0].id, companyId]
    );

    // Update the user's created_by to reference themselves
    await client.query(
      'UPDATE users SET created_by = $1 WHERE id = $2',
      [userResult.rows[0].id, userResult.rows[0].id]
    );

    // Create company_admin role for the user (first user becomes company admin)
    await client.query(
      `INSERT INTO user_roles (user_id, company_id, role_type, is_active, created_by)
       VALUES ($1, $2, $3, $4, $5)`,
      [userResult.rows[0].id, companyId, 'company_admin', true, userResult.rows[0].id]
    );

    await client.query('COMMIT');

    return userResult.rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

// Verify registration
export const verifyRegistration = async (token) => {
  const result = await pgPool.query(
    `SELECT * FROM user_registrations 
     WHERE registration_token = $1 AND status = 'pending' AND expires_at > NOW()`,
    [token]
  );

  if (result.rows.length === 0) {
    throw new Error('Invalid or expired registration token');
  }

  const registration = result.rows[0];

  // Create the actual user
  const userResult = await pgPool.query(
    `INSERT INTO users (username, email, password_hash, first_name, last_name, email_verified)
     VALUES ($1, $2, $3, $4, $5, TRUE)
     RETURNING id, username, email, first_name, last_name`,
    [registration.username, registration.email, registration.password_hash, 
     registration.first_name, registration.last_name]
  );

  // Mark registration as verified
  await pgPool.query(
    'UPDATE user_registrations SET status = $1, verified_at = NOW() WHERE id = $2',
    ['verified', registration.id]
  );

  return userResult.rows[0];
};

// User login
export const loginUser = async (email, password) => {
  // Find user
  const userResult = await pgPool.query(
    `SELECT users.id, users.username, users.email, users.password_hash,
            users.first_name, users.last_name, users.company_id,
            users.is_super_admin, users.is_active, users.login_attempts,
            users.locked_until,
            COALESCE(company.is_active, TRUE) AS company_is_active
     FROM users
     LEFT JOIN companies company ON company.id = users.company_id
     WHERE users.email = $1`,
    [email]
  );

  if (userResult.rows.length === 0) {
    throw new Error('Invalid credentials');
  }

  const user = userResult.rows[0];

  // Check if account is locked
  if (user.locked_until && user.locked_until > new Date()) {
    throw new Error('Account is temporarily locked. Please try again later.');
  }

  // Check if account is active
  if (!user.is_active) {
    throw new Error('Account is deactivated');
  }
  if (!user.is_super_admin && user.company_id && !user.company_is_active) {
    throw new Error('Company access is suspended');
  }

  // Verify password
  const passwordValid = await bcrypt.compare(password, user.password_hash);
  if (!passwordValid) {
    // Increment login attempts
    const newAttempts = user.login_attempts + 1;
    let lockedUntil = null;
    
    if (newAttempts >= 5) {
      lockedUntil = new Date(Date.now() + 15 * 60 * 1000); // Lock for 15 minutes
    }

    await pgPool.query(
      'UPDATE users SET login_attempts = $1, locked_until = $2 WHERE id = $3',
      [newAttempts, lockedUntil, user.id]
    );

    throw new Error('Invalid credentials');
  }

  // Reset login attempts on successful login
  await pgPool.query(
    'UPDATE users SET login_attempts = 0, locked_until = NULL, last_login = NOW() WHERE id = $1',
    [user.id]
  );

  // Generate tokens
  const sessionToken = jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
  const refreshToken = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

  // Create session
  await pgPool.query(
    `INSERT INTO user_sessions (user_id, session_token, refresh_token, expires_at)
     VALUES ($1, $2, $3, $4)`,
    [user.id, sessionToken, refreshToken, expiresAt]
  );

  return {
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      first_name: user.first_name,
      last_name: user.last_name,
      company_id: user.company_id,
      is_super_admin: user.is_super_admin
    },
    sessionToken,
    refreshToken
  };
};

// Refresh token
export const refreshToken = async (refreshToken) => {
  const sessionResult = await pgPool.query(
    `SELECT session.user_id, users.is_super_admin,
            COALESCE(company.is_active, TRUE) AS company_is_active
     FROM user_sessions session
     JOIN users ON users.id = session.user_id AND users.is_active = TRUE
     LEFT JOIN companies company ON company.id = users.company_id
     WHERE session.refresh_token = $1
       AND session.is_active = TRUE
       AND session.expires_at > NOW()`,
    [refreshToken]
  );

  if (sessionResult.rows.length === 0) {
    throw new Error('Invalid refresh token');
  }

  const userId = sessionResult.rows[0].user_id;
  if (!sessionResult.rows[0].is_super_admin
    && !sessionResult.rows[0].company_is_active) {
    throw new Error('Company access is suspended');
  }

  // Generate new session token
  const newSessionToken = jwt.sign({ userId }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });

  // Update session
  await pgPool.query(
    'UPDATE user_sessions SET session_token = $1, last_used_at = NOW() WHERE refresh_token = $2',
    [newSessionToken, refreshToken]
  );

  return { sessionToken: newSessionToken };
};

// Logout
export const logoutUser = async (sessionToken) => {
  await pgPool.query(
    'UPDATE user_sessions SET is_active = FALSE WHERE session_token = $1',
    [sessionToken]
  );
};

// Create company with owner
export const createCompanyWithOwner = async (companyData, ownerUserId) => {
  const { name, description, country, website, phone, address, city, state_province, postal_code, company_size, fiscal_year_start, timezone, currency, logo_url, notes } = companyData;

  // Start a transaction
  const client = await pgPool.connect();
  
  try {
    await client.query('BEGIN');

    // Create the company
    const companyResult = await client.query(
      `INSERT INTO companies (name, description, created_by, country, website, phone, address, city, state_province, postal_code, company_size, fiscal_year_start, timezone, currency, logo_url, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       RETURNING id`,
      [name, description, ownerUserId, country, website, phone, address, city, state_province, postal_code, company_size, fiscal_year_start, timezone, currency, logo_url, notes]
    );

    const companyId = companyResult.rows[0].id;

    // Make the user the owner
    await client.query(
      `INSERT INTO company_admins (user_id, company_id, is_owner, created_by)
       VALUES ($1, $2, TRUE, $1)`,
      [ownerUserId, companyId]
    );

    // Update the user's company_id
    await client.query(
      'UPDATE users SET company_id = $1 WHERE id = $2',
      [companyId, ownerUserId]
    );

    await client.query('COMMIT');
    return companyId;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

// Get user's company info
export const getUserCompany = async (userId) => {
  const result = await pgPool.query(
    `SELECT c.* FROM companies c
     JOIN users u ON c.id = u.company_id
     WHERE u.id = $1`,
    [userId]
  );

  return result.rows[0] || null;
};

// Check if user can manage resource
export const canUserManageResource = async (userId, companyId, resourceType) => {
  const result = await pgPool.query(
    'SELECT can_manage_users, can_manage_divisions, can_manage_sales_zones, can_manage_sop_cycles FROM company_admins WHERE user_id = $1 AND company_id = $2',
    [userId, companyId]
  );

  if (result.rows.length === 0) {
    return false;
  }

  const admin = result.rows[0];
  
  switch (resourceType) {
    case 'users':
      return admin.can_manage_users;
    case 'divisions':
      return admin.can_manage_divisions;
    case 'sales_zones':
      return admin.can_manage_sales_zones;
    case 'sop_cycles':
      return admin.can_manage_sop_cycles;
    default:
      return false;
  }
}; 

// Create user invitation (only company admins can invite users)
export const createUserInvitation = async (invitationData, createdByUserId) => {
  const { email, username, first_name, last_name, assigned_roles, company_id } = invitationData;
  const allowedRoles = new Set([
    'company_admin', 'division_admin', 'sales_zone_admin', 'analyst', 'viewer'
  ]);
  const requestedRoles = Array.isArray(assigned_roles) && assigned_roles.length > 0
    ? assigned_roles
    : [{ role_type: 'viewer' }];
  const normalizedRoles = [];
  for (const requested of requestedRoles) {
    const roleType = requested.role_type || requested.roleType;
    const divisionId = Number(requested.division_id ?? requested.divisionId) || null;
    const salesZoneId = Number(requested.sales_zone_id ?? requested.salesZoneId) || null;
    if (!allowedRoles.has(roleType)) throw new Error('Invalid invitation role.');
    if (roleType === 'company_admin' && (divisionId || salesZoneId)) {
      throw new Error('Company administrators cannot have a scoped invitation role.');
    }
    if (roleType === 'division_admin' && (!divisionId || salesZoneId)) {
      throw new Error('Division administrators require one division scope.');
    }
    if (roleType === 'sales_zone_admin' && (!salesZoneId || divisionId)) {
      throw new Error('Sales-zone administrators require one sales-zone scope.');
    }
    if (divisionId) {
      const division = await pgPool.query(
        'SELECT 1 FROM divisions WHERE id = $1 AND company_id = $2 AND is_active = TRUE',
        [divisionId, company_id]
      );
      if (division.rowCount === 0) throw new Error('Invitation division scope is outside the company.');
    }
    if (salesZoneId) {
      const zone = await pgPool.query(
        'SELECT 1 FROM sales_zones WHERE id = $1 AND company_id = $2 AND is_active = TRUE',
        [salesZoneId, company_id]
      );
      if (zone.rowCount === 0) throw new Error('Invitation sales-zone scope is outside the company.');
    }
    normalizedRoles.push({
      role_type: roleType,
      division_id: divisionId,
      sales_zone_id: salesZoneId,
    });
  }
  
  // Generate invitation token
  const invitationToken = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

  // Create invitation
  const invitationResult = await pgPool.query(
    `INSERT INTO user_invitations (
      company_id, email, username, first_name, last_name, temporary_password_hash,
      assigned_roles, invitation_token, expires_at, created_by
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    RETURNING id, invitation_token`,
    [company_id, email, username, first_name, last_name, null,
     JSON.stringify(normalizedRoles), invitationToken, expiresAt, createdByUserId]
  );

  return {
    invitationId: invitationResult.rows[0].id,
    invitationToken: invitationResult.rows[0].invitation_token,
    expiresAt
  };
};

// Accept user invitation
export const acceptUserInvitation = async (invitationToken, newPassword) => {
  // Find and validate invitation
  const invitationResult = await pgPool.query(
    `SELECT invitation.* FROM user_invitations invitation
     JOIN companies company ON company.id = invitation.company_id AND company.is_active = TRUE
     WHERE invitation.invitation_token = $1
       AND invitation.status = 'pending' AND invitation.expires_at > NOW()`,
    [invitationToken]
  );

  if (invitationResult.rows.length === 0) {
    throw new Error('Invalid or expired invitation token');
  }

  const invitation = invitationResult.rows[0];

  // Start transaction
  const client = await pgPool.connect();
  
  try {
    await client.query('BEGIN');

    // Hash the new password
    const passwordHash = await bcrypt.hash(newPassword, 12);

    // Create the user
    const userResult = await client.query(
      `INSERT INTO users (company_id, username, email, password_hash, first_name, last_name, is_active, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7)
       RETURNING id, username, email, first_name, last_name, company_id`,
      [invitation.company_id, invitation.username, invitation.email, passwordHash,
       invitation.first_name, invitation.last_name, invitation.created_by]
    );

    const user = userResult.rows[0];

    // Assign roles if specified
    if (invitation.assigned_roles && Array.isArray(invitation.assigned_roles)) {
      for (const roleAssignment of invitation.assigned_roles) {
        await client.query(
          `INSERT INTO user_roles (user_id, company_id, division_id, sales_zone_id, role_type, is_active, created_by)
           VALUES ($1, $2, $3, $4, $5, TRUE, $6)`,
          [user.id, invitation.company_id, roleAssignment.division_id, roleAssignment.sales_zone_id,
           roleAssignment.role_type, invitation.created_by]
        );
      }
    }

    // Mark invitation as accepted
    await client.query(
      'UPDATE user_invitations SET status = $1, accepted_at = NOW(), accepted_by = $2 WHERE id = $3',
      ['accepted', user.id, invitation.id]
    );

    await client.query('COMMIT');

    return user;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

// Get user invitations for a company
export const getUserInvitations = async (companyId) => {
  const result = await pgPool.query(
    `SELECT ui.*, u.username as created_by_username
     FROM user_invitations ui
     LEFT JOIN users u ON ui.created_by = u.id
     WHERE ui.company_id = $1
     ORDER BY ui.created_at DESC`,
    [companyId]
  );
  return result.rows;
}; 
