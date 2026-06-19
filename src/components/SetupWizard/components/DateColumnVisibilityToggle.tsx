import React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface DateColumnVisibilityToggleProps {
  dateColumnCount: number;
  showDateColumns: boolean;
  onShowDateColumnsChange: (show: boolean) => void;
}

export const DateColumnVisibilityToggle: React.FC<DateColumnVisibilityToggleProps> = ({
  dateColumnCount,
  showDateColumns,
  onShowDateColumnsChange,
}) => {
  if (dateColumnCount === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-dashed bg-white/70 p-3">
      <p className="text-xs text-slate-600">
        {dateColumnCount} probable date column{dateColumnCount === 1 ? '' : 's'} hidden.
        Date detection is conservative and can be overridden.
      </p>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => onShowDateColumnsChange(!showDateColumns)}
      >
        {showDateColumns
          ? <EyeOff className="mr-2 h-4 w-4" />
          : <Eye className="mr-2 h-4 w-4" />}
        {showDateColumns ? 'Hide dates' : 'Unhide dates'}
      </Button>
    </div>
  );
};
