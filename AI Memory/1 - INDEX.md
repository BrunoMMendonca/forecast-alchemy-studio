# AI Memory Index

Design notes from the 2026 work. The code and the tests are the source of truth; check a note against the code before relying on it.

- **General overview.md**
  How organization setup and the recurring forecast workflow fit together: divisions, sales zones, product attributes, cycles and cycle-zone workstreams.

- **Authorization & Multi-Tenancy.md**
  The intended design for organizations, roles and tenant isolation. Written as a plan; the implementation is in `src/backend/auth.js`.

- **Platform Admin Portal.md**
  The platform-only admin control plane: tenant role matrix, audited support sessions, suspension, admin APIs and release verification.

- **Development Plans & Roadmap.md**
  Plans, technical decisions and completed migrations. Read by `scripts/test-cleaning-workbench.js`. Its rule "never re-parse the raw CSV after preview" causes the import to keep only the previewed rows and must not be followed.

- **Production readiness ledger.json / .md** and **Optimization remediation ledger.json / .md**
  Checklists from the 2026 work. The `.json` files are read by `scripts/check-production-ledger.js` and `scripts/check-optimization-ledger.js`; the `.md` files are their summaries for people. "Verified" means a check exists for the item, not that the feature is useful end to end.

Notes written in 2025 describe earlier designs and now live in `docs/archive/2025/ai-memory/`.
