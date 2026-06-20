import React, { useEffect, useState } from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

export const AdvancedSettings: React.FC<{
  title?: string;
  description?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}> = ({
  title = 'Customize manually',
  description = 'Use these controls when the detected setup does not match your organization.',
  defaultOpen = false,
  children,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  useEffect(() => {
    if (defaultOpen) setOpen(true);
  }, [defaultOpen]);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-lg border bg-white">
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost" className="h-auto w-full justify-between p-4 text-left">
          <span className="flex items-start gap-3">
            <SlidersHorizontal className="mt-0.5 h-4 w-4 text-slate-500" />
            <span>
              <span className="block font-medium">{title}</span>
              <span className="mt-1 block text-xs font-normal text-slate-500">{description}</span>
            </span>
          </span>
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t p-4">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
};
