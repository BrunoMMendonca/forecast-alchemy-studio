# Optimization Remediation Ledger

This ledger is the source of truth for forecast-model and optimization
production readiness. The machine-readable checklist is
`Optimization remediation ledger.json`.

## Completion rule

An item is complete only when:

1. Its status is `verified`.
2. Every acceptance criterion is implemented.
3. Every listed verification command passes.
4. Relevant behavior is exercised through the public API or worker path.

Code changes without passing acceptance evidence do not close an item.

## Workflow

- `npm run audit:optimization` prints the current ledger status.
- `npm run test:optimization-release` is the hard release gate. It fails while
  any item is not verified or lacks acceptance criteria or verification.
- Each implementation change references one or more `OPT-###` IDs.
- New concerns discovered during implementation are added as new IDs; existing
  IDs are never silently removed.
- Historical concerns remain in the ledger after completion for traceability.

## Phases

1. Canonical data and frozen input snapshots.
2. Shared backtesting, metrics, and winner selection.
3. Baselines, intermittent demand, model hardening, and uncertainty.
4. Worker lifecycle, atomic persistence, security, and resource governance.
5. Persistent user selections and the ML-ready model/optimizer contract.
6. Migration and the complete production release gate.

The project is not optimization-ready until `OPT-022` is verified.
