export type SetupHealthStatus = 'complete' | 'warning' | 'incomplete';

export interface SetupHealthItem {
  key: string;
  title: string;
  detail: string;
  status: SetupHealthStatus;
  stepIndex: number;
}

export const buildSetupHealth = ({
  companyForm,
  divisions,
  salesZones,
  orgStructure,
  cadenceConfigs,
}: {
  companyForm: any;
  divisions: any[];
  salesZones: any[];
  orgStructure: any;
  cadenceConfigs?: any[];
}): SetupHealthItem[] => {
  const unassignedZones = salesZones.filter(
    zone => !Array.isArray(zone.divisionIds) || zone.divisionIds.length === 0
  );
  const skuCode = String(
    orgStructure.productIdentifiers?.skuCodeColumn
      || orgStructure.setupCsvMappings?.skuCodeColumn
      || ''
  ).trim();
  const skuDescription = String(
    orgStructure.productIdentifiers?.skuDescriptionColumn
      ?? orgStructure.setupCsvMappings?.skuDescriptionColumn
      ?? ''
  ).trim();
  const lifecycleReady = !orgStructure.enableLifecycleTracking
    || (
      String(orgStructure.lifecycleField?.datasetColumn || '').trim()
      && Array.isArray(orgStructure.lifecycleMappings)
      && orgStructure.lifecycleMappings.length > 0
    );
  const cadenceCount = Array.isArray(cadenceConfigs)
    ? cadenceConfigs.filter(config => config?.frequency).length
    : 0;

  return [
    {
      key: 'company',
      title: 'Company details',
      detail: companyForm.name?.trim()
        ? `${companyForm.name} is configured`
        : 'Add the company name',
      status: companyForm.name?.trim() ? 'complete' : 'incomplete',
      stepIndex: 0,
    },
    {
      key: 'divisions',
      title: 'Forecasting scope',
      detail: divisions.length > 0
        ? `${divisions.length} division${divisions.length === 1 ? '' : 's'} ready`
        : 'Choose at least one forecasting division',
      status: divisions.length > 0 ? 'complete' : 'incomplete',
      stepIndex: 1,
    },
    {
      key: 'zones',
      title: 'Sales zones',
      detail: salesZones.length > 0
        ? `${salesZones.length} sales zone${salesZones.length === 1 ? '' : 's'} ready`
        : 'Add at least one sales zone',
      status: salesZones.length > 0 ? 'complete' : 'incomplete',
      stepIndex: 2,
    },
    {
      key: 'assignments',
      title: 'Division-zone coverage',
      detail: unassignedZones.length === 0
        ? 'Every sales zone is assigned'
        : `${unassignedZones.length} sales zone${unassignedZones.length === 1 ? '' : 's'} still need an assignment`,
      status: salesZones.length > 0 && unassignedZones.length === 0
        ? 'complete'
        : 'incomplete',
      stepIndex: 3,
    },
    {
      key: 'product-data',
      title: 'Product data',
      detail: skuCode
        ? `SKU code: ${skuCode}${skuDescription ? ` · Description: ${skuDescription}` : ''}`
        : 'Choose the SKU code column',
      status: skuCode ? (skuDescription ? 'complete' : 'warning') : 'incomplete',
      stepIndex: 4,
    },
    {
      key: 'lifecycle',
      title: 'Product lifecycle',
      detail: !orgStructure.enableLifecycleTracking
        ? 'Lifecycle tracking is off'
        : lifecycleReady
          ? `${orgStructure.lifecycleMappings.length} lifecycle value${orgStructure.lifecycleMappings.length === 1 ? '' : 's'} mapped`
          : 'Choose a lifecycle column and map its values',
      status: lifecycleReady ? 'complete' : 'warning',
      stepIndex: 4,
    },
    {
      key: 'cadence',
      title: 'Planning cadence',
      detail: cadenceCount > 0
        ? `${cadenceCount} cadence configuration${cadenceCount === 1 ? '' : 's'} saved`
        : 'Company defaults will be used',
      status: cadenceCount > 0 ? 'complete' : 'warning',
      stepIndex: 5,
    },
  ];
};

export const getStepHealthStatus = (
  health: SetupHealthItem[],
  stepIndex: number
): SetupHealthStatus => {
  const items = health.filter(item => item.stepIndex === stepIndex);
  if (items.some(item => item.status === 'incomplete')) return 'incomplete';
  if (items.some(item => item.status === 'warning')) return 'warning';
  return 'complete';
};
