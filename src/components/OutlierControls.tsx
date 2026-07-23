import React from 'react';
import { ChevronLeft, ChevronRight, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { useSKUStore } from '@/store/skuStore';

interface OutlierControlsProps {
  skus: string[];
  threshold: number[];
  onThresholdChange: (threshold: number[]) => void;
  treatZeroAsOutlier: boolean;
  setTreatZeroAsOutlier: (checked: boolean) => void;
  descriptions?: Record<string, string>;
}

export const OutlierControls: React.FC<OutlierControlsProps> = ({
  skus,
  threshold,
  onThresholdChange,
  treatZeroAsOutlier,
  setTreatZeroAsOutlier,
  descriptions,
}) => {
  const selectedSKU = useSKUStore(state => state.selectedSKU);
  const setSelectedSKU = useSKUStore(state => state.setSelectedSKU);
  const currentIndex = skus.indexOf(selectedSKU);

  return (
    <section className="enterprise-surface grid gap-5 p-4 lg:grid-cols-[minmax(0,1fr)_22rem]" aria-label="Cleaning controls">
      <div>
        <div className="mb-2 flex items-center justify-between gap-3">
          <label className="text-xs font-semibold text-slate-700">Product to review</label>
          <span className="text-xs tabular-nums text-slate-400">
            {currentIndex >= 0 ? `${currentIndex + 1} of ${skus.length}` : `${skus.length} products`}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => currentIndex > 0 && setSelectedSKU(skus[currentIndex - 1])}
            disabled={currentIndex <= 0}
            aria-label="Previous product"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Select value={selectedSKU} onValueChange={setSelectedSKU}>
            <SelectTrigger className="min-w-0 flex-1 bg-white">
              <SelectValue placeholder="Choose a product" />
            </SelectTrigger>
            <SelectContent>
              {skus.map(sku => (
                <SelectItem key={sku} value={sku}>
                  {descriptions?.[sku] ? `${sku} · ${descriptions[sku]}` : sku}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => currentIndex >= 0 && currentIndex < skus.length - 1 && setSelectedSKU(skus[currentIndex + 1])}
            disabled={currentIndex < 0 || currentIndex >= skus.length - 1}
            aria-label="Next product"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="border-t border-slate-200 pt-4 lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0">
        <div className="flex items-center justify-between gap-3">
          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <SlidersHorizontal className="h-3.5 w-3.5" /> Detection sensitivity
          </label>
          <span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-semibold tabular-nums text-slate-700">Z ≥ {threshold[0].toFixed(1)}</span>
        </div>
        <Slider
          value={threshold}
          onValueChange={onThresholdChange}
          max={4}
          min={1}
          step={0.1}
          className="mt-3 w-full"
          aria-label="Z-score detection threshold"
        />
        <div className="mt-3 flex items-center gap-2">
          <Checkbox
            id="treat-zero-as-outlier"
            checked={treatZeroAsOutlier}
            onCheckedChange={checked => setTreatZeroAsOutlier(checked === true)}
          />
          <label htmlFor="treat-zero-as-outlier" className="cursor-pointer text-xs text-slate-600">Flag zero-demand periods</label>
        </div>
      </div>
    </section>
  );
};
