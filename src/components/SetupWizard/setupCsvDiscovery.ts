import Papa from 'papaparse';

export interface SetupDiscoveryCsv {
  fileName: string;
  headers: string[];
  rows: Record<string, unknown>[];
}

export const parseSetupDiscoveryCsv = (file: File): Promise<SetupDiscoveryCsv> =>
  new Promise((resolve, reject) => {
    Papa.parse<Record<string, unknown>>(file, {
      header: true,
      skipEmptyLines: true,
      transformHeader: header => header.trim(),
      complete: result => {
        const headers = (result.meta.fields || []).filter(Boolean);
        if (result.errors.length > 0 && result.data.length === 0) {
          reject(new Error(result.errors[0]?.message || 'Could not parse this CSV.'));
          return;
        }
        if (headers.length === 0) {
          reject(new Error('The CSV does not contain a header row.'));
          return;
        }
        resolve({
          fileName: file.name,
          headers,
          rows: result.data.slice(0, 10_000),
        });
      },
      error: error => reject(error),
    });
  });

export const distinctColumnValues = (
  csv: SetupDiscoveryCsv,
  column: string
) => {
  const seen = new Set<string>();
  const values: string[] = [];
  for (const row of csv.rows) {
    const value = String(row[column] ?? '').trim();
    const key = value.toLocaleLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    values.push(value);
  }
  return values;
};

export const suggestColumn = (headers: string[], aliases: string[]) => {
  const normalizedAliases = aliases.map(alias => alias.toLowerCase().replace(/[^a-z0-9]/g, ''));
  return headers.find(header => {
    const normalized = header.toLowerCase().replace(/[^a-z0-9]/g, '');
    return normalizedAliases.includes(normalized);
  }) || '';
};

const monthNames = new Set([
  'jan', 'january', 'feb', 'february', 'mar', 'march', 'apr', 'april',
  'may', 'jun', 'june', 'jul', 'july', 'aug', 'august', 'sep', 'sept',
  'september', 'oct', 'october', 'nov', 'november', 'dec', 'december',
]);

const validCalendarDate = (year: number, month: number, day: number) => {
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
};

export const isLikelyDateHeader = (header: string) => {
  const value = header.trim().replace(/\s+/g, ' ');
  let match = value.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (match) return validCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]));

  match = value.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (match) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const year = Number(match[3]);
    return validCalendarDate(year, second, first) || validCalendarDate(year, first, second);
  }

  match = value.match(/^(\d{4})[-/.](\d{1,2})$/);
  if (match) return validCalendarDate(Number(match[1]), Number(match[2]), 1);

  match = value.match(/^(\d{1,2})[-/.](\d{4})$/);
  if (match) return validCalendarDate(Number(match[2]), Number(match[1]), 1);

  if (/^\d{4}[- ]?W(?:0?[1-9]|[1-4]\d|5[0-3])$/i.test(value)) return true;

  const words = value.toLowerCase().replace(/[,.-]/g, ' ').split(/\s+/);
  const monthIndex = words.findIndex(word => monthNames.has(word));
  const year = words.find(word => /^\d{4}$/.test(word));
  if (monthIndex >= 0 && year && Number(year) >= 1900 && Number(year) <= 2200) {
    const day = words.find(word => /^\d{1,2}$/.test(word));
    return !day || Number(day) <= 31;
  }
  return false;
};

export const getDiscoveryHeaderVisibility = (
  headers: string[],
  showDateColumns: boolean
) => {
  const dateHeaders = headers.filter(isLikelyDateHeader);
  return {
    dateHeaders,
    visibleHeaders: showDateColumns
      ? headers
      : headers.filter(header => !dateHeaders.includes(header)),
  };
};

export const mergeDiscoveredDivisions = (
  csv: SetupDiscoveryCsv,
  column: string,
  current: any[]
) => {
  const retained = current.filter(division => division.discoverySource !== 'setup-csv-division');
  const existingNames = new Set(retained.map(division => division.name.trim().toLowerCase()));
  const discovered = distinctColumnValues(csv, column)
    .filter(value => !existingNames.has(value.toLowerCase()))
    .map(value => ({
      name: value,
      description: `Discovered from ${csv.fileName}`,
      industry: '',
      fieldMapping: column,
      isExisting: false,
      sourceFile: csv.fileName,
      discoverySource: 'setup-csv-division',
    }));
  return [...retained, ...discovered];
};

export const mergeDiscoveredSalesZones = ({
  csv,
  column,
  divisionColumn,
  divisions,
  current,
}: {
  csv: SetupDiscoveryCsv;
  column: string;
  divisionColumn?: string;
  divisions: any[];
  current: any[];
}) => {
  const retained = current.filter(zone => zone.discoverySource !== 'setup-csv-sales-zone');
  const existingNames = new Set(retained.map(zone => zone.name.trim().toLowerCase()));
  const divisionIds = new Map(divisions.map((division, index) => [
    division.name.trim().toLowerCase(),
    division.id || -(index + 1),
  ]));
  const assignments = new Map<string, Set<string>>();
  for (const row of csv.rows) {
    const zone = String(row[column] ?? '').trim();
    const division = divisionColumn ? String(row[divisionColumn] ?? '').trim() : '';
    if (!zone) continue;
    if (!assignments.has(zone.toLowerCase())) assignments.set(zone.toLowerCase(), new Set());
    if (division) assignments.get(zone.toLowerCase())?.add(division);
  }
  const discovered = distinctColumnValues(csv, column)
    .filter(value => !existingNames.has(value.toLowerCase()))
    .map(value => {
      const divisionNames = [...(assignments.get(value.toLowerCase()) || [])]
        .filter(divisionName => divisionIds.has(divisionName.toLowerCase()));
      return {
        name: value,
        description: `Discovered from ${csv.fileName}`,
        countryCode: '',
        region: '',
        fieldMapping: column,
        divisionNames,
        divisionIds: divisionNames.map(divisionName => divisionIds.get(divisionName.toLowerCase())),
        divisionId: divisionNames.length === 1
          ? divisionIds.get(divisionNames[0].toLowerCase())
          : -1,
        divisionName: divisionNames.length === 1 ? divisionNames[0] : '',
        sourceFile: csv.fileName,
        discoverySource: 'setup-csv-sales-zone',
      };
    });
  return [...retained, ...discovered];
};

export const mergeDiscoveredAggregatableFields = (
  columns: string[],
  current: any[]
) => {
  const retained = current.filter(field => field.discoverySource !== 'setup-csv-aggregatable');
  const retainedColumns = new Set(
    retained.map(field => String(field.datasetColumn || '').toLowerCase())
  );
  const discovered = columns
    .filter(column => !retainedColumns.has(column.toLowerCase()))
    .map(column => ({
      id: `csv-${column.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      name: column,
      datasetColumn: column,
      discoverySource: 'setup-csv-aggregatable',
    }));
  return [...retained, ...discovered];
};

export type LifecyclePhase = 'launch' | 'stable' | 'end-of-life';

export const suggestLifecyclePhase = (value: string): LifecyclePhase => {
  const normalized = value.trim().toLowerCase().replace(/[_-]+/g, ' ');
  const matches = (terms: string[]) => terms.some(term => normalized.includes(term));

  if (matches([
    'end of life', 'eol', 'sunset', 'discontinued', 'phase out', 'phaseout',
    'obsolete', 'retired', 'decline',
  ])) {
    return 'end-of-life';
  }
  if (matches([
    'launch', 'new', 'introduction', 'intro', 'emerging', 'pre launch',
  ])) {
    return 'launch';
  }
  return 'stable';
};

export const mergeDiscoveredLifecycleMappings = (
  csv: SetupDiscoveryCsv,
  column: string,
  current: any[]
) => {
  const discoveredSource = 'setup-csv-lifecycle';
  const retained = current.filter(mapping => mapping.discoverySource !== discoveredSource);
  const retainedValues = new Set(
    retained.map(mapping => String(mapping.value || '').trim().toLowerCase())
  );
  const previousDiscovered = new Map(
    current
      .filter(mapping => mapping.discoverySource === discoveredSource)
      .map(mapping => [String(mapping.value || '').trim().toLowerCase(), mapping])
  );
  const values = csv.headers.includes(column) ? distinctColumnValues(csv, column) : [];
  const discovered = values
    .filter(value => !retainedValues.has(value.toLowerCase()))
    .map(value => {
      const previous = previousDiscovered.get(value.toLowerCase());
      return {
        id: previous?.id
          || `csv-lifecycle-${encodeURIComponent(value.toLowerCase())}`,
        value,
        phase: previous?.phase || suggestLifecyclePhase(value),
        isCustom: false,
        sourceFile: csv.fileName,
        sourceColumn: column,
        discoverySource: discoveredSource,
      };
    });

  return [...retained, ...discovered];
};

export const applyConfiguredProductIdentifierRoles = ({
  headers,
  roles,
  skuCodeColumn,
  skuDescriptionColumn,
}: {
  headers: string[];
  roles: string[];
  skuCodeColumn?: string;
  skuDescriptionColumn?: string;
}) => {
  const normalize = (value: string | undefined) => String(value || '').trim().toLowerCase();
  const codeIndex = headers.findIndex(header => normalize(header) === normalize(skuCodeColumn));
  const descriptionIndex = skuDescriptionColumn
    ? headers.findIndex(header => normalize(header) === normalize(skuDescriptionColumn))
    : -1;

  return roles.map((role, index) => {
    if (index === codeIndex) return 'Material Code';
    if (index === descriptionIndex) return 'Description';
    if (role === 'Material Code' && codeIndex >= 0) return 'Ignore';
    if (role === 'Description' && descriptionIndex >= 0) return 'Ignore';
    return role;
  });
};
