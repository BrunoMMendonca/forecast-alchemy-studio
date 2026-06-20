import React, { useState, useMemo } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceLine } from 'recharts';
import { Download, Edit3, Trash2, TrendingUp, CheckCircle } from 'lucide-react';
import { NormalizedSalesData, ForecastResult } from '@/types/forecast';
import { useToast } from '@/hooks/use-toast';
import { exportForecastResults, generateSOPSummary, ExportOptions } from '@/utils/exportUtils';
import { useGlobalSettings } from '@/hooks/useGlobalSettings';
import { useSKUStore } from '@/store/skuStore';

interface ForecastFinalizationProps {
  historicalData: NormalizedSalesData[];
  cleanedData: NormalizedSalesData[];
  forecastResults: ForecastResult[];
  onFinalize?: (payload: {
    forecasts: ForecastResult[];
    selectedModels: Record<string, string>;
    manualOverrides: Record<string, EditableForecast[]>;
  }) => Promise<void> | void;
}

interface EditableForecast {
  date: string;
  value: number;
  isEdited: boolean;
}

export const ForecastFinalization: React.FC<ForecastFinalizationProps> = ({
  historicalData,
  cleanedData,
  forecastResults,
  onFinalize,
}) => {
  const [editMode, setEditMode] = useState(false);
  const [editableForecasts, setEditableForecasts] = useState<Record<string, EditableForecast[]>>({});
  const [finalizedModels, setFinalizedModels] = useState<Record<string, string>>({});
  const [showExportSection, setShowExportSection] = useState(false);
  const [exportMode, setExportMode] = useState<'all_models' | 'single_forecast'>('single_forecast');
  const [selectedModel, setSelectedModel] = useState<string>('auto_select_best');
  const { toast } = useToast();
  const { csvSeparator } = useGlobalSettings();

  const skus = useMemo(() => {
    return Array.from(new Set(forecastResults.map(r => r.sku))).sort();
  }, [forecastResults]);

  const descriptions = useMemo(() => {
    const map: Record<string, string> = {};
    (cleanedData.length > 0 ? cleanedData : historicalData).forEach(d => {
      const sku = String(d.sku ?? d['Material Code']);
      if (d.Description && !map[sku]) map[sku] = String(d.Description);
    });
    return map;
  }, [cleanedData, historicalData]);

  const selectedSKU = useSKUStore(state => state.selectedSKU);
  const setSelectedSKU = useSKUStore(state => state.setSelectedSKU);

  // Auto-select first SKU when results change
  React.useEffect(() => {
    if (skus.length > 0 && !selectedSKU) {
      setSelectedSKU(skus[0]);
    }
  }, [skus, selectedSKU, setSelectedSKU]);

  // Review has already selected one model per SKU. Finalize only prepares values and exports.
  React.useEffect(() => {
    const newEditableForecasts: Record<string, EditableForecast[]> = {};
    const newFinalizedModels: Record<string, string> = {};
    
    skus.forEach(sku => {
      const selectedResult = forecastResults.find(r => r.sku === sku);

      if (selectedResult?.predictions) {
          newEditableForecasts[sku] = selectedResult.predictions.map(p => ({
            date: p.date,
            value: p.value,
            isEdited: false
          }));
          newFinalizedModels[sku] = selectedResult.model;
      }
    });
    
    setEditableForecasts(newEditableForecasts);
    setFinalizedModels(newFinalizedModels);
  }, [forecastResults, skus]);

  const chartData = useMemo(() => {
    if (!selectedSKU) return [];

    const skuHistorical = cleanedData
      .filter(d => d.sku === selectedSKU)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
      .map(d => ({
        date: d.date,
        historical: d.sales,
        type: 'historical'
      }));

    const skuForecasts = editableForecasts[selectedSKU] || [];
    const forecastData = skuForecasts.map(f => ({
      date: f.date,
      forecast: f.value,
      type: 'forecast',
      isEdited: f.isEdited
    }));

    return [...skuHistorical, ...forecastData];
  }, [cleanedData, selectedSKU, editableForecasts]);

  const handleEditForecast = (index: number, newValue: number) => {
    if (!selectedSKU) return;
    
    setEditableForecasts(prev => ({
      ...prev,
      [selectedSKU]: prev[selectedSKU].map((forecast, i) => 
        i === index 
          ? { ...forecast, value: newValue, isEdited: true }
          : forecast
      )
    }));
  };

  const handleRemoveForecastPoint = (index: number) => {
    if (!selectedSKU) return;
    
    setEditableForecasts(prev => ({
      ...prev,
      [selectedSKU]: prev[selectedSKU].filter((_, i) => i !== index)
    }));
    
    toast({
      title: "Forecast Point Removed",
      description: "The selected forecast point has been removed",
    });
  };

  const handleAddForecastPoint = () => {
    if (!selectedSKU || !editableForecasts[selectedSKU]) return;
    
    const lastForecast = editableForecasts[selectedSKU][editableForecasts[selectedSKU].length - 1];
    if (!lastForecast) return;
    
    const lastDate = new Date(lastForecast.date);
    const newDate = new Date(lastDate);
    newDate.setMonth(newDate.getMonth() + 1);
    
    const newForecast: EditableForecast = {
      date: newDate.toISOString().split('T')[0],
      value: lastForecast.value,
      isEdited: true
    };
    
    setEditableForecasts(prev => ({
      ...prev,
      [selectedSKU]: [...prev[selectedSKU], newForecast]
    }));
    
    toast({
      title: "Forecast Point Added",
      description: "A new forecast point has been added",
    });
  };

  const handleFinalizeForecast = async () => {
    const unfinalized = skus.filter(sku => !finalizedModels[sku]);
    if (unfinalized.length > 0) {
      toast({
        title: "Complete Model Selection",
        description: `Please select models for: ${unfinalized.join(', ')}`,
        variant: "destructive",
      });
      return;
    }

    const selectedForecasts = skus.flatMap(sku => {
      const selected = forecastResults.find(result =>
        result.sku === sku && result.model === finalizedModels[sku]
      );
      if (!selected) return [];
      return [{
        ...selected,
        predictions: (editableForecasts[sku] || selected.predictions).map(prediction => ({
          date: prediction.date,
          value: prediction.value,
        })),
      }];
    });
    await onFinalize?.({
      forecasts: selectedForecasts,
      selectedModels: finalizedModels,
      manualOverrides: editableForecasts,
    });
    setShowExportSection(true);
    toast({
      title: "Forecast Finalized",
      description: "Ready to proceed with export options",
    });
  };

  const handleExport = (format: 'csv' | 'json') => {
    if (forecastResults.length === 0) return;

    const exportOptions: ExportOptions = {
      format,
      mode: exportMode,
      selectedModel: exportMode === 'single_forecast' && selectedModel !== 'auto_select_best' ? selectedModel : undefined,
      includeAccuracy: true,
      includeConfidenceIntervals: false
    };

    exportForecastResults(forecastResults, exportOptions, undefined, csvSeparator);
    
    toast({
      title: "Export Complete",
      description: `Forecast data exported as ${format.toUpperCase()}`,
    });
  };

  const sopSummary = generateSOPSummary(forecastResults);

  if (forecastResults.length === 0) {
    return (
      <div className="text-center py-8 text-slate-500">
        <TrendingUp className="h-12 w-12 mx-auto mb-4 text-slate-300" />
        <p>No forecast results to finalize.</p>
        <p className="text-sm">Generate forecasts first to proceed with finalization.</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Review owns model selection. Finalize owns value adjustments and the immutable snapshot. */}
      <div className="space-y-6">
        <div className="flex items-center gap-3">
          <div className="flex items-center justify-center w-8 h-8 bg-blue-100 rounded-full">
            <span className="text-sm font-semibold text-blue-600">1</span>
          </div>
          <div>
            <h2 className="text-xl font-semibold text-slate-800">Final adjustments</h2>
            <p className="text-sm text-slate-500">
              Model decisions are locked in from Review. Adjust final values here before creating the finalization snapshot.
            </p>
          </div>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-4 justify-between">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <Label>SKU:</Label>
              <Select value={selectedSKU} onValueChange={setSelectedSKU}>
                <SelectTrigger className="w-48">
                  <SelectValue placeholder="Select SKU">
                    {selectedSKU ? (() => {
                      const desc = descriptions[selectedSKU];
                      return desc ? `${selectedSKU} - ${desc}` : selectedSKU;
                    })() : ''}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {skus.map(sku => {
                    const desc = descriptions[sku];
                    return (
                      <SelectItem key={sku} value={sku}>
                        {desc ? `${sku} - ${desc}` : sku}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>
            
            <Button
              variant={editMode ? "default" : "outline"}
              onClick={() => setEditMode(!editMode)}
            >
              <Edit3 className="h-4 w-4 mr-2" />
              {editMode ? 'Save Changes' : 'Edit Forecast'}
            </Button>
          </div>

          <div className="flex items-center gap-2">
            <Badge variant="secondary">
              Review selection: {finalizedModels[selectedSKU] || 'None'}
            </Badge>
          </div>
        </div>

        {/* Visualization */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="h-5 w-5 text-blue-600" />
              Historical vs Forecast - {selectedSKU}
            </CardTitle>
            <CardDescription>
              Review your selected forecast before finalizing
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-96">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis 
                    dataKey="date" 
                    stroke="#64748b"
                    fontSize={12}
                    tickFormatter={(value) => {
                      try {
                        return new Date(value).toLocaleDateString('en-US', { 
                          month: 'short', 
                          day: 'numeric' 
                        });
                      } catch {
                        return value;
                      }
                    }}
                  />
                  <YAxis 
                    stroke="#64748b"
                    fontSize={12}
                    tickFormatter={(value) => Math.round(value).toLocaleString()}
                  />
                  <Tooltip 
                    formatter={(value: number, name: string) => [
                      value.toLocaleString(), 
                      name === 'historical' ? 'Historical Sales' : 'Forecast'
                    ]}
                    labelFormatter={(label) => {
                      try {
                        return new Date(label).toLocaleDateString();
                      } catch {
                        return label;
                      }
                    }}
                  />
                  <Legend />
                  
                  <Line
                    type="monotone"
                    dataKey="historical"
                    stroke="#3b82f6"
                    strokeWidth={2}
                    dot={false}
                    name="Historical Sales"
                  />
                  <Line
                    type="monotone"
                    dataKey="forecast"
                    stroke="#10b981"
                    strokeWidth={2}
                    strokeDasharray="5 5"
                    dot={{ fill: '#10b981', strokeWidth: 2, r: 3 }}
                    name="Forecast"
                  />
                  
                  {chartData.length > 0 && cleanedData.filter(d => d.sku === selectedSKU).length > 0 && (
                    <ReferenceLine 
                      x={cleanedData.filter(d => d.sku === selectedSKU).slice(-1)[0]?.date} 
                      stroke="#64748b" 
                      strokeDasharray="2 2"
                    />
                  )}
                </LineChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        {/* Edit Forecast Table */}
        {editMode && selectedSKU && editableForecasts[selectedSKU] && (
          <Card>
            <CardHeader>
              <CardTitle>Edit Forecast Values</CardTitle>
              <CardDescription>
                Modify individual forecast points or add/remove periods
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 max-h-60 overflow-y-auto">
                  {editableForecasts[selectedSKU].map((forecast, index) => (
                    <div key={index} className="flex items-center gap-2 p-2 border rounded">
                      <div className="flex-1">
                        <Label className="text-xs text-slate-500">{forecast.date}</Label>
                        <Input
                          type="number"
                          value={forecast.value}
                          onChange={(e) => handleEditForecast(index, parseFloat(e.target.value) || 0)}
                          className="h-8"
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        {forecast.isEdited && (
                          <Badge variant="outline" className="text-xs">
                            Edited
                          </Badge>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleRemoveForecastPoint(index)}
                          className="h-6 w-6 p-0"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
                
                <Button onClick={handleAddForecastPoint} variant="outline" className="w-full">
                  Add Forecast Period
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Approved selection summary */}
        <Card>
          <CardHeader>
            <CardTitle>Approved selection summary</CardTitle>
            <CardDescription>
              These are the model decisions accepted in Review.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className="text-left p-2">SKU</th>
                    <th className="text-left p-2">Model</th>
                    <th className="text-center p-2">Accuracy</th>
                      <th className="text-right p-2">Total Forecast</th>
                      <th className="text-right p-2">Avg per Period</th>
                      <th className="text-center p-2">Periods</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sopSummary.map((summary, index) => (
                      <tr key={index} className="border-b hover:bg-slate-50">
                        <td className="p-2 font-medium">{summary.sku}</td>
                        <td className="p-2">{finalizedModels[summary.sku] || summary.recommendedModel}</td>
                        <td className="p-2">
                          <Badge variant={summary.accuracy > 80 ? 'default' : 'secondary'}>
                            {summary.accuracy.toFixed(1)}%
                          </Badge>
                        </td>
                        <td className="p-2 text-right font-mono">
                          {summary.totalForecast.toLocaleString()}
                        </td>
                        <td className="p-2 text-right font-mono">
                          {summary.avgPeriodForecast.toFixed(0)}
                        </td>
                        <td className="p-2 text-center">{summary.forecastPeriods}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
          </CardContent>
        </Card>
        <div className="flex justify-end">
          <Button onClick={handleFinalizeForecast} disabled={showExportSection}>
            <CheckCircle className="mr-2 h-4 w-4" />
            {showExportSection ? 'Forecast finalized' : 'Finalize forecast'}
          </Button>
        </div>
      </div>

      {/* Step 2: Export Section */}
      {showExportSection && (
        <div className="space-y-6">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-8 h-8 bg-green-100 rounded-full">
              <span className="text-sm font-semibold text-green-600">2</span>
            </div>
            <h2 className="text-xl font-semibold text-slate-800">Export Forecast Results</h2>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Export Options</CardTitle>
              <CardDescription>
                Choose your preferred export format and options
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div className="flex gap-4">
                  <Button onClick={() => handleExport('csv')} className="flex-1">
                    <Download className="h-4 w-4 mr-2" />
                    Export as CSV
                  </Button>
                  <Button onClick={() => handleExport('json')} className="flex-1">
                    <Download className="h-4 w-4 mr-2" />
                    Export as JSON
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
};
