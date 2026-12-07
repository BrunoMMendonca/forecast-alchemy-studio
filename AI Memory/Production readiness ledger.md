# Production Readiness Ledger

This ledger is the release contract for the eleven selected priorities. The
canonical machine-readable source is `Production readiness ledger.json`.

Rules:

1. Every item needs explicit acceptance criteria and executable verification.
2. `verified` requires implementation evidence and at least one commit hash.
3. The release checker fails while any item is pending, in progress, or blocked.
4. Verification commands must exist in `package.json` or be executable commands.
5. Work is committed in reviewable slices and commit hashes are recorded here.

Run:

```bash
npm run test:production-ledger
npm run test:production-release
```
