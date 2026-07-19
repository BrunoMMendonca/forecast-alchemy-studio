# Platform Admin Portal

## Purpose and boundary

The platform admin portal is Forecast Alchemy's control plane for platform
super-admins. It is lazy-loaded at `/admin` and uses the same application shell
as the forecasting workspace, while remaining separate from company
administration and organization setup.

Platform super-admins normally work in the portal. They may still use their
sandbox forecast workspace. To inspect a customer company they must start an
audited support session; changing customer data requires a separate,
short-lived write elevation.

## Management by exception

The overview emphasizes conditions that need intervention and collapses
routine healthy activity. Current exception categories include:

- stale optimization leases, failed jobs, and old pending work;
- unavailable workers;
- locked users and incomplete organization setup;
- dataset sources without an immutable version;
- stale or unfinished cycle-zone inputs; and
- cycle zones blocked from finalization.

Company detail follows the same principle by combining organization, access,
dataset-source, immutable-version, import-batch, cycle-zone, job, and recent
activity summaries.

## Security model

All `/api/admin/*` routes use server-side authentication followed by
`requireSuperAdmin`. Rendering or hiding frontend controls is not an
authorization boundary.

Tenant APIs derive the effective company from the authenticated actor or a
validated support session. A `companyId` in a body, query, or resource ID can
never expand access. Cross-company role scopes and resource identifiers are
rejected server-side.

The tenant role matrix is:

| Role | Authority |
| --- | --- |
| Company admin | All tenant administration and workflow actions |
| Division admin | Administration and workflow actions in assigned divisions |
| Sales-zone admin | Administration and workflow actions in assigned zones |
| Analyst | Forecast workflow mutations in scope; no administration or finalization |
| Viewer | Read-only access in scope |
| Platform support, elevated | Temporary company-admin-equivalent authority, always audited |

Finalized forecasts and completed cycle outputs remain immutable, including
during platform support and job recovery actions.

## Support sessions

A support session is bound to the authenticated super-admin and one company.
Its opaque identifier is held in browser `sessionStorage` and sent in the
`X-Support-Session` header by the shared API client.

- A new session is read-only and lasts 30 minutes by default.
- Write elevation requires a new reason and lasts 10 minutes by default.
- The persistent banner shows company, access level, and remaining time.
- Expiry, suspension, or manual termination immediately removes effective
  tenant access and returns the user to company detail.
- Suspending a company ends every active support session for that company.

Durations can be configured with `SUPPORT_SESSION_MINUTES` and
`SUPPORT_WRITE_MINUTES`.

## Company suspension

Suspension and restoration are reversible actions with mandatory reasons.
Suspending a company:

1. blocks customer login and token refresh;
2. revokes active customer sessions;
3. cooperatively cancels pending and running optimization work;
4. ends active support sessions; and
5. preserves finalized forecasts and all immutable history.

Restoration permits access and new work but deliberately does not retry jobs
cancelled by suspension.

## Admin API groups

- `/api/admin/auth-context`
- `/api/admin/overview`
- `/api/admin/companies` and company organization/data/cycle subresources
- `/api/admin/companies/:id/suspend` and `/restore`
- `/api/admin/companies/:id/users`, invitations, roles, and sessions
- `/api/admin/jobs` and job recovery actions
- `/api/admin/workers`
- `/api/admin/support-sessions`
- `/api/admin/audit` and `/api/admin/audit/export`

Lists use URL-backed filters and cursor pagination. Critical mutations require
confirmation and a reason. Job entries that were not eligible to run remain
visible with their explanation.

## Audit contract

`admin_audit_events` is append-only at both the application and database
layers. Sensitive admin and support actions record actor, effective company,
reason, outcome, request ID, IP, timestamp, and bounded sanitized state.
Passwords, cookies, bearer tokens, invitation tokens, CSV contents, and large
forecast payloads are recursively redacted. Successful, failed, and denied
sensitive actions are all audit candidates.

## Operational endpoints

- Public health probes expose only minimal liveness/readiness state.
- Prometheus metrics require `MONITORING_BEARER_TOKEN`.
- Schema inspection is disabled unless `ENABLE_SCHEMA_ENDPOINT=true`, and is
  super-admin-only even when enabled.
- Production startup fails when `JWT_SECRET` is absent or uses a known default.

Workers are monitored from the portal but cannot be restarted or deployed
there. Prometheus remains responsible for paging and historical monitoring.

## Verification

The pull-request release gate includes:

```bash
npm run test:admin-portal
npm run test:admin-portal-ui
npx playwright test e2e/admin-portal.spec.ts
npm run test:ci-release
```

Coverage includes endpoint authorization, tenant isolation, support-session
lifecycle and actor binding, suspension semantics, role/scope validation,
invitations and sessions, finalized-output protection, audit redaction and
append-only behavior, frontend guardrails, and the browser support workflow.

## Deferred from v1

Permanent deletion, billing, subscriptions, feature flags, model-registry
editing, storage configuration, raw database access, infrastructure restart or
deployment controls, and super-admin promotion are intentionally outside this
portal.
