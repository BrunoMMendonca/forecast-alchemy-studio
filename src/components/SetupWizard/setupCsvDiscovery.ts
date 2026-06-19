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
