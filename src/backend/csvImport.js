// Reads an uploaded CSV on the server.
//
// The browser only ever holds a sample of the file, so it cannot be the source
// of the rows that get stored. It sends the file and the user's choices
// (separator, formats, the role of each column it displayed), and everything
// here is worked out again from the file itself: once for the preview, limited
// to a sample, and once for the import, in full.

import {
  detectColumnRoles,
  parseCsvWithHeaders,
  parseDateWithFormat,
  parseNumberWithFormat,
  transposeData,
} from './utils.js';

export const PREVIEW_ROW_LIMIT = 100;
export const PREVIEW_COLUMN_LIMIT = 50;
const REPORTED_PROBLEM_LIMIT = 20;
const STRUCTURAL_ROLES = new Set(['Material Code', 'Description', 'Date', 'Ignore']);

// The request is well formed but the file or the choices cannot be imported.
// Carries what the user needs to fix it.
export class ImportValidationError extends Error {
  constructor(message, { details = null, problems = [], problemCount = problems.length } = {}) {
    super(message);
    this.name = 'ImportValidationError';
    this.details = details;
    this.problems = problems;
    this.problemCount = problemCount;
  }
}

export function readCsvTable({ csvData, separator, transpose }) {
  let { data, headers, separator: detectedSeparator } = parseCsvWithHeaders(csvData, separator || null);
  if (transpose) {
    ({ data, headers } = transposeData(data, headers));
  }
  return { data, headers, separator: detectedSeparator };
}

// A sales cell is valid only if it is a number in the chosen format. The
// preview marks cells with this same function, so what it shows as invalid is
// exactly what the import refuses.
export function parseSalesValue(rawValue, numberFormat) {
  const text = typeof rawValue === 'string' ? rawValue : String(rawValue ?? '');
  if (numberFormat) return parseNumberWithFormat(text, numberFormat);
  return text.trim() === '' ? NaN : Number(text.trim());
}

const toIsoDate = date => {
  const pad = number => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

export function parseDateHeader(header, dateFormat) {
  let parsed = null;
  try {
    parsed = dateFormat ? parseDateWithFormat(header, dateFormat) : new Date(header);
  } catch {
    parsed = null;
  }
  return parsed instanceof Date && !Number.isNaN(parsed.getTime()) ? toIsoDate(parsed) : null;
}

// The role of every column of the file. The client states the roles of the
// leading columns it displayed (`mappings`, in file order) and may state the
// rest (`columnRoles`); any column it says nothing about gets the role the
// server detects, which is what the preview suggested for it.
function resolveColumnRoles({ headers, dateFormat, mappings, columnRoles }) {
  const statedMappings = Array.isArray(mappings) ? mappings : [];
  const statedRoles = Array.isArray(columnRoles) ? columnRoles : [];
  const mismatch = detail => new ImportValidationError(
    'The column mapping does not match the file.',
    { details: `${detail} Go back to the preview so the mapping is rebuilt from this file.` }
  );
  if (statedMappings.length > headers.length) {
    throw mismatch(`The mapping describes ${statedMappings.length} columns but the file has ${headers.length}.`);
  }
  const detectedRoles = detectColumnRoles(headers, dateFormat).map(detected => detected.role);
  const usable = role => (typeof role === 'string' && role.trim() ? role : null);

  return headers.map((header, index) => {
    const mapping = statedMappings[index];
    const statedName = mapping?.originalName;
    // The preview replaces a header it could not read as a date with a marker
    // that starts with this sign, so such a name cannot be compared.
    if (typeof statedName === 'string' && !statedName.startsWith('❌') && statedName !== header) {
      throw mismatch(`Column ${index + 1} is "${header}" in the file but "${statedName}" in the mapping.`);
    }
    return usable(mapping?.role) || usable(statedRoles[index]) || detectedRoles[index];
  });
}

/**
 * Turns the whole file into rows ready to store, or throws
 * ImportValidationError describing what is wrong with it.
 *
 * Returns one entry per file row that has a material code and at least one
 * positive sale: `{ materialCode, description, attributes, values }`, where
 * `values[i]` is the sale for `dates[i]` and `attributes` maps each attribute
 * role to the row's value for it.
 */
export function buildImportTable({
  csvData,
  separator,
  transpose,
  dateFormat,
  numberFormat,
  mappings,
  columnRoles,
  dateRange,
}) {
  const { data, headers } = readCsvTable({ csvData, separator, transpose });
  if (headers.length === 0 || data.length === 0) {
    throw new ImportValidationError('The file has no data rows.', {
      details: 'Check that the separator matches the file and that there is a header line followed by data.',
    });
  }

  const roles = resolveColumnRoles({ headers, dateFormat, mappings, columnRoles });
  const materialIndex = roles.indexOf('Material Code');
  if (materialIndex === -1) {
    throw new ImportValidationError('A Material Code column mapping is required.');
  }
  const descriptionIndex = roles.indexOf('Description');
  const attributeColumns = roles
    .map((role, index) => ({ role, header: headers[index] }))
    .filter(column => !STRUCTURAL_ROLES.has(column.role));

  const hasDateRange = dateRange
    && typeof dateRange.start === 'number'
    && typeof dateRange.end === 'number';
  const dateColumns = roles
    .map((role, index) => ({ role, index, header: headers[index] }))
    .filter(column => column.role === 'Date'
      && (!hasDateRange || (column.index >= dateRange.start && column.index <= dateRange.end)));
  if (dateColumns.length === 0) {
    throw new ImportValidationError('No date columns were found.', {
      details: 'Map the columns that hold sales periods as dates.',
    });
  }

  const problems = [];
  let problemCount = 0;
  const report = problem => {
    problemCount += 1;
    if (problems.length < REPORTED_PROBLEM_LIMIT) problems.push(problem);
  };
  const formatLabel = dateFormat || 'a recognisable date';
  const dates = dateColumns.map(column => {
    const date = parseDateHeader(column.header, dateFormat);
    if (!date) {
      report({
        type: 'header',
        column: column.header,
        value: column.header,
        message: `Column "${column.header}" is mapped as a date but is not ${formatLabel}.`,
      });
    }
    return date;
  });

  const rows = [];
  const numberLabel = numberFormat ? `a number in the format ${numberFormat}` : 'a number';
  data.forEach((record, rowIndex) => {
    const materialCode = record[headers[materialIndex]];
    if (!materialCode) return;

    const values = new Array(dateColumns.length);
    let hasPositiveSale = false;
    dateColumns.forEach((column, position) => {
      const rawValue = record[column.header];
      const value = parseSalesValue(rawValue, numberFormat);
      if (!Number.isFinite(value)) {
        const shown = rawValue === undefined || rawValue === null ? '' : String(rawValue);
        report({
          type: 'value',
          row: rowIndex + 1,
          column: column.header,
          value: shown,
          materialCode: String(materialCode),
          message: `${materialCode}, column "${column.header}" (data row ${rowIndex + 1}): `
            + `${shown === '' ? 'an empty cell' : `"${shown}"`} is not ${numberLabel}.`,
        });
        return;
      }
      values[position] = value;
      if (value > 0) hasPositiveSale = true;
    });
    // A row without a single positive sale carries no demand history.
    if (!hasPositiveSale) return;

    const attributes = {};
    for (const column of attributeColumns) attributes[column.role] = record[column.header];
    rows.push({
      materialCode,
      description: descriptionIndex === -1 ? undefined : record[headers[descriptionIndex]],
      attributes,
      values,
    });
  });

  if (problemCount > 0) {
    const others = problemCount - 1;
    throw new ImportValidationError(
      `The file was not imported. ${problems[0].message}`
        + (others > 0 ? ` ${others} more problem${others === 1 ? '' : 's'} found.` : ''),
      {
        details: 'Nothing was stored. Fix the file, or change the date format, number format or column roles, and import again.',
        problems,
        problemCount,
      }
    );
  }

  return {
    headers,
    roles,
    mappings: headers.map((header, index) => ({ originalName: header, role: roles[index] })),
    dates,
    rows,
    totalRows: data.length,
    columns: [
      'Material Code',
      ...(descriptionIndex === -1 ? [] : ['Description']),
      ...attributeColumns.map(column => column.role),
      'Date',
      'Sales',
    ],
  };
}
