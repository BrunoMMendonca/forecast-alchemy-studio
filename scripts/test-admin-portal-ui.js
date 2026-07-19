import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8');

const app = read('src/App.tsx');
const apiClient = read('src/lib/apiClient.ts');
const adminRouter = read('src/backend/api/admin.js');
const auth = read('src/backend/auth.js');
const apiIndex = read('src/backend/api/index.js');
const health = read('src/backend/api/health.js');
const supportBanner = read('src/components/admin/SupportModeBanner.tsx');
const setupRoutes = read('src/backend/api/setup.js');
const migration = read('database/migrations/20260719_platform_admin_portal.sql');
const appendOnlyMigration = read('database/migrations/20260719_platform_admin_portal_audit_append_only.sql');

assert.match(app, /lazy\(\(\) => import\('@\/pages\/admin\/AdminPortal'\)\)/,
  'The platform portal must remain a lazy route.');
assert.match(app, /path="\/admin\/\*"/,
  'The platform portal route is missing.');
assert.match(app, /SuperAdminGuard[\s\S]*user\?\.is_super_admin/,
  'The browser route must reject non-super-admins.');
assert.match(app, /user\?\.is_super_admin \? "\/admin"/,
  'Super-admin login must land on the control plane.');

assert.match(adminRouter, /router\.use\(authenticateToken\);[\s\S]*router\.use\(requireSuperAdmin\);/,
  'Every admin API must inherit server-side super-admin authorization.');
for (const endpoint of [
  '/overview', '/companies', '/support-sessions', '/jobs', '/workers',
  '/audit', '/audit/export',
]) {
  assert(adminRouter.includes(`'${endpoint}'`) || adminRouter.includes(`\`${endpoint}`),
    `Missing platform admin endpoint group: ${endpoint}`);
}
assert.match(apiIndex, /router\.use\('\/admin', adminRoutes\)/,
  'The admin API router must be mounted under /api/admin.');
assert.match(apiIndex, /resolveTenantContext/,
  'Tenant API requests must resolve their effective company server-side.');
assert.match(apiIndex, /auditSupportMutation/,
  'Support-mode writes must be audited centrally.');
assert.match(apiIndex, /router\.use\('\/field-mappings', fieldMappingRoutes\)/,
  'Field mappings must inherit the canonical tenant middleware.');
assert.match(apiIndex, /router\.use\('\/field-definitions', fieldDefinitionRoutes\)/,
  'Field definitions must inherit the canonical tenant middleware.');
assert.doesNotMatch(setupRoutes, /const \{ divisions, companyId \} = req\.body/,
  'CSV-discovered divisions must use the authenticated company context.');

for (const requirement of [
  /requireSuperAdmin/,
  /X-Support-Session/i,
  /SUPPORT_WRITE_ELEVATION_REQUIRED/,
  /write_elevated_until/,
  /admin_user_id[\s\S]*req\.user\.id/,
  /company\.is_active/,
]) {
  assert.match(auth, requirement, `Missing authentication/support guardrail: ${requirement}`);
}

assert.match(apiClient, /sessionStorage\.getItem\(SUPPORT_SESSION_STORAGE_KEY\)/,
  'The opaque support-session ID must be tab-scoped.');
assert.match(apiClient, /headers\.set\('X-Support-Session'/,
  'The shared client must attach support context.');
assert.match(apiClient, /headers\.set\('Authorization'/,
  'The shared client must attach authentication.');
assert.match(supportBanner, /setTimeout\(\(\) => loadContext\(\), remainingMs/,
  'Support expiry must actively return the browser to the portal.');

const sourceRoot = path.join(root, 'src');
const sourceFiles = [];
const visit = directory => {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) visit(fullPath);
    else if (/\.(ts|tsx)$/.test(entry.name)) sourceFiles.push(fullPath);
  }
};
visit(sourceRoot);
const directApiCallers = sourceFiles
  .filter(file => !file.endsWith(path.join('src', 'lib', 'apiClient.ts')))
  .filter(file => /\b(?:globalThis\.)?fetch\s*\(/.test(fs.readFileSync(file, 'utf8')))
  .map(file => path.relative(root, file));
assert.deepEqual(directApiCallers, [],
  `Application network calls must use the shared API client: ${directApiCallers.join(', ')}`);

for (const table of ['admin_support_sessions', 'admin_audit_events']) {
  assert.match(migration, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`),
    `Missing additive admin schema: ${table}`);
}
for (const column of ['suspended_at', 'suspended_by', 'suspension_reason']) {
  assert.match(migration, new RegExp(column), `Missing company suspension field: ${column}`);
}
assert.match(appendOnlyMigration, /BEFORE UPDATE OR DELETE ON admin_audit_events/,
  'The platform audit trail must be append-only at the database layer.');

assert.match(health, /MONITORING_BEARER_TOKEN/,
  'Prometheus metrics must require a dedicated monitoring token.');
assert.match(health, /ENABLE_SCHEMA_ENDPOINT/,
  'Schema inspection must be disabled by default.');

const productionAuthImport = spawnSync(
  process.execPath,
  ['--input-type=module', '--eval', "import './src/backend/auth.js'"],
  {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'production', JWT_SECRET: '' },
  }
);
assert.notEqual(productionAuthImport.status, 0,
  'Production must not start without a non-default JWT secret.');
assert.match(`${productionAuthImport.stdout}${productionAuthImport.stderr}`, /JWT_SECRET must be configured/);

console.log('Platform admin route, API-client, support-mode, and operational security guardrails passed.');
