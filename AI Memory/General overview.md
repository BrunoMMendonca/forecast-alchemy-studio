# Forecast Alchemy: Organization Setup and Recurring Forecast Workflow

## 1. One-time organization setup

Organization Setup defines the stable business structure used by every later
forecast cycle:

```text
Company
├── Divisions
├── Sales Zones
├── Division ↔ Sales Zone assignments
└── Product attributes such as Brand and lifecycle
```

- A **Division** is a business-unit planning scope, not a product master.
  Companies that do not need separate scopes may explicitly choose a single
  **Main Portfolio** during setup; it is never created without confirmation.
- A **Sales Zone** is a shared market such as Portugal, Spain, or France.
- A Sales Zone may be assigned to several Divisions.
- **Aggregatable fields** are product/SKU attributes retained from mapped CSV
  columns for filtering and aggregation. Brand is a common default, alongside
  fields such as Subbrand, Category, Color, or Supplier. They are not
  organization levels.
- **Product Lifecycle** is a specialized aggregatable SKU attribute. Companies
  map their CSV values (for example, “Emerging”, “Core”, or “Sunsetting”) to
  the canonical phases `launch`, `stable`, and `end-of-life`.
- Lifecycle changes are version-aware and audited. A changed lifecycle value
  marks only that SKU stale in active cycle-zone workspaces and raises it as a
  review-by-exception priority; finalized zones remain immutable.
- Products and SKUs are discovered and updated automatically from dataset
  imports; users do not create product portfolios manually.
- Organization Setup saves planning cadence templates only. It does not create
  operational forecast cycles.
- Organization Setup uses the same application shell as the forecast workspace.
  Configuration edits are autosaved; explicit buttons are reserved for actions
  such as adding or removing an entity, navigating, or importing a dataset.
- A setup CSV is optional. After setup succeeds, the user may explicitly use
  it as the first dataset or continue without importing it.

The company has one default weekly, monthly, quarterly, or yearly planning
cadence. Individual Divisions may override that default.

## 2. Reusable dataset sources and immutable versions

A dataset source is owned by exactly one Division × Sales Zone pair:

```text
Dataset Source: Beverages × Portugal
├── Version 1
├── Version 2
└── Version 3
```

An import never overwrites history. Appending data or replacing a file creates
a new version. Division and Sales Zone upload styles are configured
independently:

- A combined Division file uses a mapped Division column; a separate Division
  file requires the user to choose its Division.
- A combined Sales Zone file uses a mapped Sales Zone column; a separate Sales
  Zone file requires the user to choose its Sales Zone.

One file may therefore contain several Divisions and several Sales Zones. The
system validates every Division × Sales Zone assignment and creates one version
per dataset source under a shared import batch. The same four combinations are
enforced in the main dataset library.

Importing data does not start optimization.

## 3. Recurring division forecast cycles

A forecast cycle belongs to one Division and one planning period, for example
“Beverages · July 2026”. When it is created:

- All active Sales Zones assigned to the Division are included by default.
- The latest approved dataset version for each zone is selected.
- A user may explicitly exclude a zone and record the reason.
- Configuration and selected model preferences may carry forward from the
  previous cycle.
- Forecast values never carry forward as new forecasts.

Each included Sales Zone has an independent cycle workstream:

```text
July 2026 · Beverages
├── Portugal: dataset v4 → cleaning → optimize → review → final v1
├── Spain:    dataset v3 → cleaning → optimize → review → final v2
└── France:   explicitly excluded
```

Sales Zones finalize independently. The Division cycle becomes completed when
every included zone is finalized or explicitly excluded.

## 4. Cycle workflow

### Start or continue a cycle

The workspace shows the current Division cycle, previous finalized cycle,
latest dataset version for every Sales Zone, missing versions, exclusions, and
unfinished work.

### Review and freeze cleaning

The user reviews missing periods, duplicates, invalid values, inherited
corrections, and new outliers. Approving cleaning freezes the selected
zone-version snapshot. Later edits mark only the affected zone and SKUs stale.

### Explore changes

Explore emphasizes actuals versus the previous forecast, bias and error, new
trends, unusual SKUs, and newly introduced or discontinued products.

### Configure and optimize explicitly

Horizon, validation window, candidate models, metrics, and seasonal periods
normally inherit from the previous cycle. Optimization starts only after the
user confirms the workload.

By default, optimize new or stale SKUs. “Re-optimize everything” remains an
advanced option.

### Review by exception

Prioritize large changes, low confidence, failed models, poor historical
accuracy, manual overrides, and lifecycle changes. Lifecycle context shows the
current phase and latest transition. Stable SKUs may be bulk-approved.

### Finalize a Sales Zone

Each finalization is immutable and versioned. It contains:

- Dataset source and exact dataset version
- Cleaning and configuration snapshots
- Original model outputs
- Selected model per SKU
- Manual overrides and reasons
- Final forecast values
- User and timestamp
- Export history

Cycle exports aggregate the latest finalized version of every included Sales
Zone.

## 5. Compatibility model

The legacy `clusters` table and `datasets` table remain readable during the
additive migration:

- Legacy clusters are deduplicated into company-level Sales Zones and converted
  into Division ↔ Sales Zone assignments.
- `datasets` remains the physical dataset-version table while
  `dataset_sources` provides stable source identity.
- Legacy cycle-wide dataset links and finalizations remain available for audit,
  but new operational work uses cycle-zone inputs and zone finalizations.
