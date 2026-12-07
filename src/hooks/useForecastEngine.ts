
import { useState, useCallback, useEffect } from 'react';
import { SalesData, ForecastResult } from '@/types/forecast';
import { ModelConfig } from '@/types/forecast';
import { generateForecasts as generateForecastsFromBackend } from '@/services/forecastService';

export const useForecastEngine = (
  selectedSKU: string,
  data: SalesData[],
  models: ModelConfig[],
  forecastPeriods: number,
  aiForecastModelOptimizationEnabled: boolean = true
) => {
  const [results, setResults] = useState<ForecastResult[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);

  const generateForecasts = useCallback(async () => {
    // Early return if no valid SKU or data
    if (!selectedSKU || selectedSKU.trim() === '' || !data.length) {
      console.log('useForecastEngine: No valid SKU or data, clearing results');
      setResults([]);
      return;
    }

    const enabledModels = models.filter(m => m.enabled);
    if (enabledModels.length === 0) {
      console.log('useForecastEngine: No enabled models, clearing results');
      setResults([]);
      return;
    }

    console.log('useForecastEngine: Generating forecasts for SKU:', selectedSKU, 'AI model optimization enabled:', aiForecastModelOptimizationEnabled);
    setIsGenerating(true);
    
    try {
      const forecastResults = await generateForecastsFromBackend({
        sku: selectedSKU,
        data,
        models,
        forecastPeriods
      });
      
      setResults(forecastResults);
    } catch (error) {
      console.error('Forecast generation failed:', error);
      setResults([]);
    } finally {
      setIsGenerating(false);
    }
  }, [selectedSKU, data, models, forecastPeriods, aiForecastModelOptimizationEnabled]);

  // Auto-generate forecasts when dependencies change, but only with valid SKU
  useEffect(() => {
    if (selectedSKU && selectedSKU.trim() !== '') {
      generateForecasts();
    } else {
      setResults([]);
    }
  }, [generateForecasts, selectedSKU]);

  return {
    results,
    isGenerating,
    regenerateForecasts: generateForecasts
  };
};
