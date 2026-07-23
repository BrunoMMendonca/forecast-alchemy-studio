import React from 'react';
import { Download, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface OutlierExportImportProps {
  onExport: () => void;
  onImportClick: () => void;
  isExportDisabled: boolean;
}

export const OutlierExportImport: React.FC<OutlierExportImportProps> = ({
  onExport,
  onImportClick,
  isExportDisabled,
}) => (
  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
    <div>
      <p className="text-sm font-medium text-slate-800">Cleaning file</p>
      <p className="mt-0.5 text-xs text-slate-500">Round-trip corrections and notes when spreadsheet review is required.</p>
    </div>
    <div className="flex items-center gap-2">
      <Button type="button" size="sm" variant="outline" onClick={onImportClick}>
        <Upload className="mr-1.5 h-3.5 w-3.5" /> Import
      </Button>
      <Button type="button" size="sm" variant="outline" onClick={onExport} disabled={isExportDisabled}>
        <Download className="mr-1.5 h-3.5 w-3.5" /> Export
      </Button>
    </div>
  </div>
);
