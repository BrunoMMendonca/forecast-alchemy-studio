import React, { useEffect, useState } from 'react';
import { BadgeCheck, Database, Package, Plus, Sigma, Trash2 } from 'lucide-react';
import { Button } from '../../ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../ui/card';
import { Input } from '../../ui/input';
import { Label } from '../../ui/label';
import { Switch } from '../../ui/switch';
import {
  DATASET_UPLOAD_STYLES,
  DIVISION_UPLOAD_STYLES,
  getDivisionUploadStyle,
  getSalesZoneUploadStyle,
  getOrganizationUploadConfig,
} from '../../../config/datasetUploadStyle';
import { ProductLifecycleStep } from './ProductLifecycleStep';
import { Checkbox } from '../../ui/checkbox';
import { SetupCsvDiscoveryPanel } from '../components/SetupCsvDiscoveryPanel';
import {
  mergeDiscoveredAggregatableFields,
  mergeDiscoveredLifecycleMappings,
  getDiscoveryHeaderVisibility,
  suggestColumn,
  type SetupDiscoveryCsv,
} from '../setupCsvDiscovery';
import { DateColumnVisibilityToggle } from '../components/DateColumnVisibilityToggle';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select';
import { ColumnValuePreview } from '../components/ColumnValuePreview';
import { AdvancedSettings } from '../components/AdvancedSettings';

interface ProductDataConfigurationStepProps {
  orgStructure: any;
  setOrgStructure: (updates: any) => void;
  discoveryCsv: SetupDiscoveryCsv | null;
  onDiscoveryCsvChange: (csv: SetupDiscoveryCsv) => void;
}

export const ProductDataConfigurationStep: React.FC<ProductDataConfigurationStepProps> = ({
  orgStructure,
  setOrgStructure,
  discoveryCsv,
  onDiscoveryCsvChange,
}) => {
  const [showDateColumns, setShowDateColumns] = useState(false);
  const aggregatableFields = Array.isArray(orgStructure.aggregatableFields)
    ? orgStructure.aggregatableFields
    : [{
        id: 'brand',
        name: 'Brand',
        datasetColumn: orgStructure.brandField || 'Brand',
      }];

  const updateFields = (fields: typeof aggregatableFields) => {
    const normalized = fields.map((field: any) => ({
      ...field,
      name: String(field.name || ''),
      datasetColumn: String(field.datasetColumn || ''),
    }));
    const brand = normalized.find(
      (field: any) => field.name.trim().toLowerCase() === 'brand'
    );
    setOrgStructure({
      aggregatableFields: normalized,
      // Compatibility for installations that still read the old setting.
      brandField: brand?.datasetColumn || '',
    });
  };

  const addField = () => {
    updateFields([
      ...aggregatableFields,
      {
        id: globalThis.crypto?.randomUUID?.() || `field-${Date.now()}`,
        name: '',
        datasetColumn: '',
      },
    ]);
  };
  const selectedDiscoveryColumns = orgStructure.setupCsvMappings?.aggregatableColumns || [];
  const productHeaderVisibility = getDiscoveryHeaderVisibility(
    discoveryCsv?.headers || [],
    showDateColumns
  );
  const skuCodeColumn = String(
    orgStructure.productIdentifiers?.skuCodeColumn
      || orgStructure.setupCsvMappings?.skuCodeColumn
      || ''
  );
  const skuDescriptionColumn = String(
    orgStructure.productIdentifiers?.skuDescriptionColumn
      ?? orgStructure.setupCsvMappings?.skuDescriptionColumn
      ?? ''
  );
  const updateProductIdentifiers = (
    skuCode: string,
    skuDescription: string
  ) => setOrgStructure({
    productIdentifiers: {
      skuCodeColumn: skuCode,
      skuDescriptionColumn: skuDescription,
    },
    setupCsvMappings: {
      ...(orgStructure.setupCsvMappings || {}),
      skuCodeColumn: skuCode,
      skuDescriptionColumn: skuDescription,
    },
  });
  const toggleDiscoveryColumn = (column: string, checked: boolean) => {
    const nextColumns = checked
      ? [...new Set([...selectedDiscoveryColumns, column])]
      : selectedDiscoveryColumns.filter((selected: string) => selected !== column);
    const normalized = mergeDiscoveredAggregatableFields(nextColumns, aggregatableFields);
    const brand = normalized.find(
      (field: any) => field.name.trim().toLowerCase() === 'brand'
    );
    setOrgStructure({
      aggregatableFields: normalized,
      brandField: brand?.datasetColumn || '',
      setupCsvMappings: {
        ...(orgStructure.setupCsvMappings || {}),
        aggregatableColumns: nextColumns,
      },
    });
  };
  const reservedFieldNames = new Set([
    'material code',
    'description',
    'date',
    'sales',
    'division',
    'cluster',
    'sales zone',
    'product lifecycle',
    'lifecycle phase',
  ]);
  const divisionUploadStyle = getDivisionUploadStyle(orgStructure);
  const salesZoneUploadStyle = getSalesZoneUploadStyle(orgStructure);
  const updateUploadStyles = (
    divisionStyle: 'combined' | 'separate',
    salesZoneStyle: 'combined' | 'separate'
  ) => setOrgStructure(getOrganizationUploadConfig({ divisionStyle, salesZoneStyle }));

  useEffect(() => {
    if (!discoveryCsv || !orgStructure.enableLifecycleTracking) return;
    const current = orgStructure.lifecycleField?.datasetColumn || '';
    if (discoveryCsv.headers.includes(current)) return;
    const suggestion = suggestColumn(discoveryCsv.headers, [
      'lifecycle phase', 'lifecycle', 'product lifecycle', 'status', 'phase',
    ]);
    if (suggestion) {
      setOrgStructure({
        lifecycleField: { datasetColumn: suggestion },
        setupCsvMappings: {
          ...(orgStructure.setupCsvMappings || {}),
          lifecycleColumn: suggestion,
        },
      });
    }
  }, [
    discoveryCsv,
    orgStructure.enableLifecycleTracking,
    orgStructure.lifecycleField?.datasetColumn,
    orgStructure.setupCsvMappings,
    setOrgStructure,
  ]);

  useEffect(() => {
    if (!discoveryCsv) return;
    const currentCode = discoveryCsv.headers.includes(skuCodeColumn) ? skuCodeColumn : '';
    const currentDescription = discoveryCsv.headers.includes(skuDescriptionColumn)
      ? skuDescriptionColumn
      : '';
    const suggestedCode = currentCode || suggestColumn(discoveryCsv.headers, [
      'material code', 'sku code', 'sku', 'product code', 'item code',
      'material number', 'product id', 'item id', 'código material',
    ]);
    const suggestedDescription = currentDescription || suggestColumn(discoveryCsv.headers, [
      'description', 'sku name', 'product name', 'material description',
      'item name', 'material name', 'nome', 'descrição',
    ]);
    if (
      suggestedCode !== skuCodeColumn
      || suggestedDescription !== skuDescriptionColumn
    ) {
      updateProductIdentifiers(suggestedCode, suggestedDescription);
    }
  }, [discoveryCsv, skuCodeColumn, skuDescriptionColumn]);

  useEffect(() => {
    if (!discoveryCsv || !orgStructure.enableLifecycleTracking) return;
    const lifecycleColumn = orgStructure.lifecycleField?.datasetColumn || '';
    const currentMappings = Array.isArray(orgStructure.lifecycleMappings)
      ? orgStructure.lifecycleMappings
      : [];
    const nextMappings = mergeDiscoveredLifecycleMappings(
      discoveryCsv,
      lifecycleColumn,
      currentMappings
    );
    if (JSON.stringify(nextMappings) === JSON.stringify(currentMappings)) return;
    setOrgStructure({ lifecycleMappings: nextMappings });
  }, [
    discoveryCsv,
    orgStructure.enableLifecycleTracking,
    orgStructure.lifecycleField?.datasetColumn,
    orgStructure.lifecycleMappings,
    setOrgStructure,
  ]);

  return (
  <div className="mx-auto max-w-4xl">
    <Card className="border-0 shadow-lg">
      <CardHeader>
        <CardTitle className="flex items-center gap-3">
          <Database className="h-6 w-6 text-blue-600" />
          Product and data configuration
        </CardTitle>
        <p className="text-sm text-gray-600">
          Configure how division and sales-zone data is supplied and which product fields should be retained.
        </p>
      </CardHeader>
      <CardContent className="space-y-6">
        <SetupCsvDiscoveryPanel
          csv={discoveryCsv}
          onCsvChange={onDiscoveryCsvChange}
          title="Discover product attributes from your CSV"
          description="Select columns such as Brand, Subbrand, Category, or Color. They become aggregatable fields immediately and remain editable below."
        >
          <div className="grid gap-2 sm:grid-cols-2">
            {productHeaderVisibility.visibleHeaders.map(header => {
              const identifierRole = header === skuCodeColumn
                ? 'SKU code'
                : header === skuDescriptionColumn
                  ? 'SKU description'
                  : '';
              return (
              <Label key={header} className="flex items-center gap-2 rounded border bg-white p-3">
                <Checkbox
                  checked={selectedDiscoveryColumns.includes(header)}
                  disabled={Boolean(identifierRole)}
                  onCheckedChange={value => toggleDiscoveryColumn(header, value === true)}
                />
                <span className="min-w-0 flex-1 truncate">{header}</span>
                {identifierRole && (
                  <span className="text-xs font-normal text-blue-600">{identifierRole}</span>
                )}
              </Label>
              );
            })}
          </div>
          <DateColumnVisibilityToggle
            dateColumnCount={productHeaderVisibility.dateHeaders.length}
            showDateColumns={showDateColumns}
            onShowDateColumnsChange={setShowDateColumns}
          />
        </SetupCsvDiscoveryPanel>

        <div className="space-y-4 rounded-lg border border-blue-200 bg-blue-50/50 p-4">
          <div className="flex items-start gap-3">
            <BadgeCheck className="mt-0.5 h-5 w-5 text-blue-600" />
            <div>
              <Label className="text-base font-medium">Core product identifiers</Label>
              <p className="mt-1 text-xs text-gray-600">
                These identify each SKU across imports. We detected likely columns from your
                CSV; confirm them once and future imports will reuse them.
              </p>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="sku-code-column">
                SKU code column <span className="text-red-600">*</span>
              </Label>
              {discoveryCsv ? (
                <Select
                  value={discoveryCsv.headers.includes(skuCodeColumn) ? skuCodeColumn : undefined}
                  onValueChange={column => updateProductIdentifiers(column, skuDescriptionColumn)}
                >
                  <SelectTrigger id="sku-code-column">
                    <SelectValue placeholder="Choose the unique SKU code" />
                  </SelectTrigger>
                  <SelectContent>
                    {productHeaderVisibility.visibleHeaders
                      .filter(header => header !== skuDescriptionColumn)
                      .map(header => (
                        <SelectItem key={header} value={header}>{header}</SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  id="sku-code-column"
                  value={skuCodeColumn}
                  onChange={event => updateProductIdentifiers(
                    event.target.value,
                    skuDescriptionColumn
                  )}
                  placeholder="Material Code"
                />
              )}
              <p className="text-xs text-gray-500">
                Required. This should be the stable code from your ERP, not the product name.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="sku-description-column">SKU name or description column</Label>
              {discoveryCsv ? (
                <Select
                  value={skuDescriptionColumn || '__none__'}
                  onValueChange={column => updateProductIdentifiers(
                    skuCodeColumn,
                    column === '__none__' ? '' : column
                  )}
                >
                  <SelectTrigger id="sku-description-column">
                    <SelectValue placeholder="Choose a description column" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">No description column</SelectItem>
                    {productHeaderVisibility.visibleHeaders
                      .filter(header => header !== skuCodeColumn)
                      .map(header => (
                        <SelectItem key={header} value={header}>{header}</SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  id="sku-description-column"
                  value={skuDescriptionColumn}
                  onChange={event => updateProductIdentifiers(
                    skuCodeColumn,
                    event.target.value
                  )}
                  placeholder="Description (optional)"
                />
              )}
              <p className="text-xs text-gray-500">
                Recommended. Used in selectors, reviews, exports, and explanations.
              </p>
            </div>
          </div>
          {!skuCodeColumn && (
            <p className="text-sm text-amber-700">
              Choose the SKU code column before completing setup.
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <ColumnValuePreview
              csv={discoveryCsv}
              column={skuCodeColumn}
              label="Sample SKU codes"
            />
            <ColumnValuePreview
              csv={discoveryCsv}
              column={skuDescriptionColumn}
              label="Sample SKU descriptions"
            />
          </div>
        </div>
        <AdvancedSettings
          title="Customize dataset upload conventions"
          description="Most teams can keep the detected defaults. Change these only when divisions or sales zones arrive in separate files."
        >
        <div className="space-y-6">
        <div className="space-y-3">
          <Label className="text-base font-medium">Division upload style</Label>
          <label className="flex items-start gap-3 rounded-lg border p-4">
            <input
              type="radio"
              name="divisionUploadStyle"
              checked={divisionUploadStyle === 'combined'}
              onChange={() => updateUploadStyles('combined', salesZoneUploadStyle)}
            />
            <span>
              <span className="block font-medium">{DIVISION_UPLOAD_STYLES.combined.label}</span>
              <span className="text-sm text-gray-500">
                {DIVISION_UPLOAD_STYLES.combined.description}
              </span>
            </span>
          </label>
          <label className="flex items-start gap-3 rounded-lg border p-4">
            <input
              type="radio"
              name="divisionUploadStyle"
              checked={divisionUploadStyle === 'separate'}
              onChange={() => updateUploadStyles('separate', salesZoneUploadStyle)}
            />
            <span>
              <span className="block font-medium">{DIVISION_UPLOAD_STYLES.separate.label}</span>
              <span className="text-sm text-gray-500">
                {DIVISION_UPLOAD_STYLES.separate.description}
              </span>
            </span>
          </label>
        </div>

        <div className="space-y-3">
          <Label className="text-base font-medium">Sales-zone upload style</Label>
          {(['combined', 'separate'] as const).map(style => (
            <label key={style} className="flex items-start gap-3 rounded-lg border p-4">
              <input
                type="radio"
                name="salesZoneUploadStyle"
                checked={salesZoneUploadStyle === style}
                onChange={() => updateUploadStyles(divisionUploadStyle, style)}
              />
              <span>
                <span className="block font-medium">{DATASET_UPLOAD_STYLES[style].label}</span>
                <span className="text-sm text-gray-500">
                  {DATASET_UPLOAD_STYLES[style].description}
                </span>
              </span>
            </label>
          ))}
        </div>
        </div>
        </AdvancedSettings>

        <div className="space-y-3">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Label className="flex items-center gap-2 text-base font-medium">
                <Sigma className="h-4 w-4 text-blue-600" />
                Aggregatable product fields
              </Label>
              <p className="mt-1 text-xs text-gray-500">
                Retain fields such as Brand, Subbrand, Category, or Color so users can
                filter and aggregate forecasts by them later.
              </p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={addField}>
              <Plus className="mr-2 h-4 w-4" />
              Add field
            </Button>
          </div>

          {aggregatableFields.length === 0 ? (
            <div className="rounded-lg border border-dashed p-5 text-center text-sm text-gray-500">
              No aggregatable fields configured. They can still be selected with ∑ during CSV mapping.
            </div>
          ) : (
            <div className="space-y-2">
              <div className="grid grid-cols-[1fr_1fr_2.5rem] gap-2 px-1 text-xs font-medium text-gray-500">
                <span>Field name</span>
                <span>Expected CSV column</span>
                <span />
              </div>
              {aggregatableFields.map((field: any, index: number) => (
                (() => {
                  const normalizedName = String(field.name || '').trim().toLowerCase();
                  const normalizedColumn = String(field.datasetColumn || '').trim().toLowerCase();
                  const duplicateName = normalizedName && aggregatableFields.some(
                    (candidate: any, candidateIndex: number) =>
                      candidateIndex !== index
                      && String(candidate.name || '').trim().toLowerCase() === normalizedName
                  );
                  const duplicateColumn = normalizedColumn && aggregatableFields.some(
                    (candidate: any, candidateIndex: number) =>
                      candidateIndex !== index
                      && String(candidate.datasetColumn || '').trim().toLowerCase() === normalizedColumn
                  );
                  const validationMessage = reservedFieldNames.has(normalizedName)
                    ? 'This name is reserved for a required CSV role.'
                    : duplicateName
                      ? 'Field names must be unique.'
                      : duplicateColumn
                        ? 'Expected CSV columns must be unique.'
                        : null;
                  return (
                <div
                  key={field.id || index}
                  className="rounded-lg border p-2"
                >
                  <div className="grid grid-cols-[1fr_1fr_2.5rem] items-center gap-2">
                  <Input
                    aria-label={`Aggregatable field ${index + 1} name`}
                    value={field.name}
                    onChange={event => updateFields(
                      aggregatableFields.map((item: any, itemIndex: number) =>
                        itemIndex === index ? { ...item, name: event.target.value } : item
                      )
                    )}
                    placeholder="e.g. Brand"
                  />
                  <Input
                    aria-label={`Aggregatable field ${index + 1} CSV column`}
                    value={field.datasetColumn}
                    onChange={event => updateFields(
                      aggregatableFields.map((item: any, itemIndex: number) =>
                        itemIndex === index
                          ? { ...item, datasetColumn: event.target.value }
                          : item
                      )
                    )}
                    placeholder={field.name || 'CSV column'}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${field.name || 'aggregatable field'}`}
                    onClick={() => updateFields(
                      aggregatableFields.filter((_: any, itemIndex: number) => itemIndex !== index)
                    )}
                  >
                    <Trash2 className="h-4 w-4 text-red-500" />
                  </Button>
                  </div>
                  {validationMessage && (
                    <p className="mt-1 text-xs text-red-600">{validationMessage}</p>
                  )}
                </div>
                  );
                })()
              ))}
            </div>
          )}
          <p className="text-xs text-gray-500">
            The expected column is a default suggestion. During mapping, users can assign
            any CSV column to one of these fields using the ∑ option.
          </p>
        </div>

        <div className="flex items-center justify-between rounded-lg border p-4">
          <div className="flex items-start gap-3">
            <Package className="mt-0.5 h-5 w-5 text-blue-600" />
            <div>
              <Label htmlFor="product-lifecycle-tracking">Product lifecycle tracking</Label>
              <p className="text-xs text-gray-500">Track launch, stable, and end-of-life product states.</p>
            </div>
          </div>
          <Switch
            id="product-lifecycle-tracking"
            checked={Boolean(orgStructure.enableLifecycleTracking)}
            onCheckedChange={checked => setOrgStructure({ enableLifecycleTracking: checked })}
          />
        </div>
        {orgStructure.enableLifecycleTracking && (
          <div className="space-y-4 rounded-lg border border-blue-100 bg-blue-50/40 p-4">
            <div className="space-y-2">
              <Label htmlFor="lifecycle-column">Expected lifecycle CSV column</Label>
              {discoveryCsv ? (
                <>
                  <Select
                    value={discoveryCsv.headers.includes(
                      orgStructure.lifecycleField?.datasetColumn || ''
                    ) ? orgStructure.lifecycleField.datasetColumn : undefined}
                    onValueChange={column => setOrgStructure({
                      lifecycleField: { datasetColumn: column },
                      setupCsvMappings: {
                        ...(orgStructure.setupCsvMappings || {}),
                        lifecycleColumn: column,
                      },
                    })}
                  >
                    <SelectTrigger id="lifecycle-column">
                      <SelectValue placeholder="Choose the lifecycle column" />
                    </SelectTrigger>
                    <SelectContent>
                      {productHeaderVisibility.visibleHeaders.map(header => (
                        <SelectItem key={header} value={header}>{header}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <div className="space-y-1">
                    <Label htmlFor="lifecycle-column-manual" className="text-xs">
                      Or enter a column name manually
                    </Label>
                    <Input
                      id="lifecycle-column-manual"
                      value={orgStructure.lifecycleField?.datasetColumn || ''}
                      onChange={event => setOrgStructure({
                        lifecycleField: { datasetColumn: event.target.value },
                        setupCsvMappings: {
                          ...(orgStructure.setupCsvMappings || {}),
                          lifecycleColumn: event.target.value,
                        },
                      })}
                      placeholder="Lifecycle Phase"
                    />
                  </div>
                </>
              ) : (
                <Input
                  id="lifecycle-column"
                  value={orgStructure.lifecycleField?.datasetColumn || 'Lifecycle Phase'}
                  onChange={event => setOrgStructure({
                    lifecycleField: { datasetColumn: event.target.value },
                  })}
                  placeholder="Lifecycle Phase"
                />
              )}
              <p className="text-xs text-gray-500">
                Distinct values from this column are added below automatically. This column is
                mapped as a specialized ∑ product attribute with canonical lifecycle states.
              </p>
            </div>
            <ProductLifecycleStep
              orgStructure={orgStructure}
              safeSetOrgStructure={setOrgStructure}
              embedded
            />
          </div>
        )}
      </CardContent>
    </Card>
  </div>
  );
};
