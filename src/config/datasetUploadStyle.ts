export type DatasetUploadStyle = 'combined' | 'separate';
export type DivisionUploadStyle = DatasetUploadStyle;
export type SalesZoneUploadStyle = DatasetUploadStyle;

export const DIVISION_UPLOAD_STYLES = {
  combined: {
    label: 'Combined division upload',
    description: 'One file may contain several divisions. Forecast Alchemy splits it by the mapped Division column.',
    scopeLabel: 'Detect and split from the Division column',
  },
  separate: {
    label: 'Separate division uploads',
    description: 'Choose one division for each uploaded file.',
    scopeLabel: 'Choose the Division for this file',
  },
} as const;

export const DATASET_UPLOAD_STYLES = {
  combined: {
    label: 'Combined sales-zone upload',
    description: 'One file may contain several sales zones. Forecast Alchemy splits it into one version per zone.',
    scopeLabel: 'Detect and split from the Sales Zone column',
  },
  separate: {
    label: 'Separate sales-zone uploads',
    description: 'Choose the Sales Zone represented by each uploaded file.',
    scopeLabel: 'Choose the Sales Zone for this file',
  },
} as const;

type LegacyUploadConfig = {
  divisionUploadStyle?: string | null;
  salesZoneUploadStyle?: string | null;
  importLevel?: string | null;
  divisionCsvType?: string | null;
};

export const getDivisionUploadStyle = (
  config: LegacyUploadConfig | null | undefined
): DivisionUploadStyle => {
  if (config?.divisionUploadStyle === 'combined' || config?.divisionUploadStyle === 'separate') {
    return config.divisionUploadStyle;
  }
  return config?.importLevel === 'division' && config?.divisionCsvType === 'withoutDivisionColumn'
    ? 'separate'
    : 'combined';
};

export const getSalesZoneUploadStyle = (
  config: LegacyUploadConfig | null | undefined
): SalesZoneUploadStyle => {
  if (config?.salesZoneUploadStyle === 'combined' || config?.salesZoneUploadStyle === 'separate') {
    return config.salesZoneUploadStyle;
  }
  return config?.importLevel === 'division' && config?.divisionCsvType === 'withoutDivisionColumn'
    ? 'separate'
    : 'combined';
};

/** @deprecated Use getSalesZoneUploadStyle. */
export const getDatasetUploadStyle = getSalesZoneUploadStyle;

export const getOrganizationUploadConfig = ({
  divisionStyle,
  salesZoneStyle,
}: {
  divisionStyle: DivisionUploadStyle;
  salesZoneStyle: SalesZoneUploadStyle;
}) => ({
  divisionUploadStyle: divisionStyle,
  salesZoneUploadStyle: salesZoneStyle,
  // Transitional compatibility for older setup/import code.
  importLevel: divisionStyle === 'combined' ? 'company' as const : 'division' as const,
  divisionCsvType: divisionStyle === 'combined'
    ? 'withDivisionColumn' as const
    : 'withoutDivisionColumn' as const,
});
