import React from 'react';
import { Badge } from '@/components/ui/badge';
import { distinctColumnValues, type SetupDiscoveryCsv } from '../setupCsvDiscovery';

export const ColumnValuePreview: React.FC<{
  csv: SetupDiscoveryCsv | null;
  column?: string;
  label?: string;
  limit?: number;
}> = ({ csv, column, label = 'Detected values', limit = 5 }) => {
  if (!csv || !column || !csv.headers.includes(column)) return null;
  const values = distinctColumnValues(csv, column);
  if (values.length === 0) return null;
  return (
    <div className="rounded-md border bg-white p-3" aria-label={`${label} preview`}>
      <div className="mb-2 flex items-center justify-between text-xs text-slate-500">
        <span>{label}</span>
        <span>{values.length} unique</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {values.slice(0, limit).map(value => (
          <Badge key={value} variant="secondary">{value}</Badge>
        ))}
        {values.length > limit && (
          <Badge variant="outline">+{values.length - limit} more</Badge>
        )}
      </div>
    </div>
  );
};
