import React, { useRef, useState } from 'react';
import { CheckCircle2, FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  parseSetupDiscoveryCsv,
  type SetupDiscoveryCsv,
} from '../setupCsvDiscovery';

interface SetupCsvDiscoveryPanelProps {
  csv: SetupDiscoveryCsv | null;
  onCsvChange: (csv: SetupDiscoveryCsv) => void;
  title: string;
  description: string;
  children?: React.ReactNode;
}

export const SetupCsvDiscoveryPanel: React.FC<SetupCsvDiscoveryPanelProps> = ({
  csv,
  onCsvChange,
  title,
  description,
  children,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const upload = async (file?: File) => {
    if (!file) return;
    setLoading(true);
    setError('');
    try {
      onCsvChange(await parseSetupDiscoveryCsv(file));
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : 'Could not read this CSV.');
    } finally {
      setLoading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <section className="space-y-4 rounded-lg border border-blue-200 bg-blue-50/40 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 font-medium text-slate-900">
            <FileSpreadsheet className="h-5 w-5 text-blue-600" />
            {title}
          </div>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">{description}</p>
        </div>
        <input
          ref={inputRef}
          className="hidden"
          type="file"
          accept=".csv,text/csv"
          onChange={event => upload(event.target.files?.[0])}
        />
        <Button type="button" variant="outline" onClick={() => inputRef.current?.click()}>
          {loading
            ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            : <Upload className="mr-2 h-4 w-4" />}
          {csv ? 'Use another CSV' : 'Upload sample CSV'}
        </Button>
      </div>
      {csv && (
        <div className="flex items-center gap-3 rounded border border-green-200 bg-green-50 p-3 text-sm">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-green-600" />
          <div>
            <Label className="font-medium">We read {csv.fileName}</Label>
            <p className="text-xs text-slate-600">
              {csv.rows.length.toLocaleString()} sampled rows · {csv.headers.length} columns.
              Confirm our suggestions below or choose another column.
            </p>
          </div>
        </div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {csv && children}
    </section>
  );
};
