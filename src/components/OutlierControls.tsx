import React from 'react';
import { ChevronLeft, ChevronRight, Loader2, RotateCw, SlidersHorizontal } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { useSKUStore } from '@/store/skuStore';
import type { CleaningSkuCounts } from '@/types/cleaning';

interface OutlierControlsProps {
  skus: string[];
  threshold: number[];
  onThresholdChange: (threshold: number[]) => void;
  onThresholdCommit: (threshold: number[]) => void;
  onAnalyze: () => void;
  isAnalyzing: boolean;
  skuCounts?: CleaningSkuCounts[];
  descriptions?: Record<string, string>;
}

export const OutlierControls: React.FC<OutlierControlsProps> = ({
  skus,
  threshold,
  onThresholdChange,
  onThresholdCommit,
  onAnalyze,
  isAnalyzing,
  skuCounts = [],
  descriptions,
}) => {
  const selectedSKU = useSKUStore(state => state.selectedSKU);
  const setSelectedSKU = useSKUStore(state => state.setSelectedSKU);
  const currentIndex = skus.indexOf(selectedSKU);
  const countBySku = new Map(skuCounts.map(item => [item.skuCode, item]));
  const totalUnresolved = skuCounts.reduce((sum, item) => sum + item.unresolved, 0);

  return (
    <section className="enterprise-surface grid gap-5 p-4 lg:grid-cols-[minmax(0,1fr)_24rem]" aria-label="Cleaning controls">
      <div>
        <div className="mb-2 flex items-center justify-between gap-3">
          <label className="text-xs font-semibold text-slate-700">Product to review</label>
          <div className="flex items-center gap-2">
            {totalUnresolved > 0 && <Badge variant="destructive">{totalUnresolved} unresolved</Badge>}
            <span className="text-xs tabular-nums text-slate-400">
              {currentIndex >= 0 ? `${currentIndex + 1} of ${skus.length}` : `${skus.length} products`}
            </span>
          </div>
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
              {skus.map(sku => {
                const unresolved = countBySku.get(sku)?.unresolved || 0;
                const label = descriptions?.[sku] ? `${sku} · ${descriptions[sku]}` : sku;
                return (
                  <SelectItem key={sku} value={sku}>
                    {unresolved > 0 ? `${label} — ${unresolved} unresolved` : label}
                  </SelectItem>
                );
              })}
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
        <p className="mt-2 text-xs text-slate-500">Products with unresolved exceptions appear first.</p>
      </div>

      <div className="border-t border-slate-200 pt-4 lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0">
        <div className="flex items-center justify-between gap-3">
          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <SlidersHorizontal className="h-3.5 w-3.5" /> Detection sensitivity
          </label>
          <span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-semibold tabular-nums text-slate-700">Score ≥ {threshold[0].toFixed(1)}</span>
        </div>
        <Slider
          value={threshold}
          onValueChange={onThresholdChange}
          onValueCommit={onThresholdCommit}
          max={5}
          min={2}
          step={0.1}
          className="mt-3 w-full"
          aria-label="Robust anomaly detection threshold"
          disabled={isAnalyzing}
        />
        <div className="mt-3 flex items-center justify-between gap-3">
          <p className="text-xs leading-4 text-slate-500">Seasonality, trend, intermittent demand, zeros, and level shifts are assessed separately.</p>
          <Button type="button" size="sm" variant="outline" onClick={onAnalyze} disabled={isAnalyzing}>
            {isAnalyzing
              ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              : <RotateCw className="mr-1.5 h-3.5 w-3.5" />}
            Re-analyze
          </Button>
        </div>
      </div>
    </section>
  );
};
