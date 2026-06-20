import React, { useCallback, useEffect, useState } from 'react';
import { Globe2, Plus, Trash2 } from 'lucide-react';
import { Button } from '../../ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../ui/card';
import { Input } from '../../ui/input';
import { Label } from '../../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select';
import { SetupCsvDiscoveryPanel } from '../components/SetupCsvDiscoveryPanel';
import {
  distinctColumnValues,
  getDiscoveryHeaderVisibility,
  mergeDiscoveredSalesZones,
  suggestColumn,
  type SetupDiscoveryCsv,
} from '../setupCsvDiscovery';
import { toast } from 'sonner';
import { DateColumnVisibilityToggle } from '../components/DateColumnVisibilityToggle';
import { ColumnValuePreview } from '../components/ColumnValuePreview';
import { AdvancedSettings } from '../components/AdvancedSettings';

interface SalesZonesStepProps {
  salesZones: any[];
  divisions: any[];
  orgStructure: any;
  setOrgStructure: (updates: any) => void;
  discoveryCsv: SetupDiscoveryCsv | null;
  onDiscoveryCsvChange: (csv: SetupDiscoveryCsv) => void;
}

export const SalesZonesStep: React.FC<SalesZonesStepProps> = ({
  salesZones,
  divisions,
  orgStructure,
  setOrgStructure,
  discoveryCsv,
  onDiscoveryCsvChange,
}) => {
  const [name, setName] = useState('');
  const [countryCode, setCountryCode] = useState('');
  const [region, setRegion] = useState('');
  const [showDateColumns, setShowDateColumns] = useState(false);
  const selectedZoneColumn = orgStructure.setupCsvMappings?.salesZoneColumn || '';
  const zoneHeaderVisibility = getDiscoveryHeaderVisibility(
    discoveryCsv?.headers || [],
    showDateColumns
  );
  const importZoneColumn = useCallback((column: string) => {
    if (!discoveryCsv || !column) return;
    const divisionColumn = orgStructure.setupCsvMappings?.divisionColumn || '';
    const values = distinctColumnValues(discoveryCsv, column);
    const merged = mergeDiscoveredSalesZones({
      csv: discoveryCsv,
      column,
      divisionColumn,
      divisions,
      current: salesZones,
    });
    setOrgStructure({
      pendingClusters: merged,
      hasMultipleSalesZones: merged.length > 1,
      hasMultipleClusters: merged.length > 1,
      setupCsvMappings: {
        ...(orgStructure.setupCsvMappings || {}),
        salesZoneColumn: column,
      },
    });
    toast.success(
      `${values.length} sales zone${values.length === 1 ? '' : 's'} discovered`
      + (divisionColumn ? ' with division assignments' : '')
    );
  }, [
    discoveryCsv,
    divisions,
    orgStructure.setupCsvMappings,
    salesZones,
    setOrgStructure,
  ]);

  useEffect(() => {
    if (!discoveryCsv || selectedZoneColumn) return;
    const suggestion = suggestColumn(discoveryCsv.headers, [
      'sales zone', 'sales-zone', 'market', 'country', 'region',
    ]);
    if (suggestion) importZoneColumn(suggestion);
  }, [discoveryCsv, importZoneColumn, selectedZoneColumn]);

  const addZone = () => {
    const trimmedName = name.trim();
    if (!trimmedName || salesZones.some(zone => zone.name.toLowerCase() === trimmedName.toLowerCase())) return;
    const defaultDivision = divisions.length === 1 ? divisions[0] : null;
    const defaultDivisionId = defaultDivision
      ? (defaultDivision.id || -1)
      : null;
    setOrgStructure({
      pendingClusters: [
        ...salesZones,
        {
          name: trimmedName,
          description: '',
          countryCode: countryCode.trim().toUpperCase(),
          region: region.trim(),
          fieldMapping: 'Sales Zone',
          divisionIds: defaultDivisionId ? [defaultDivisionId] : [],
          divisionNames: defaultDivision ? [defaultDivision.name] : [],
          divisionId: defaultDivisionId || -1,
          divisionName: defaultDivision?.name || '',
        },
      ],
      hasMultipleSalesZones: salesZones.length > 0,
      hasMultipleClusters: salesZones.length > 0,
    });
    setName('');
    setCountryCode('');
    setRegion('');
  };

  return (
    <div className="mx-auto max-w-4xl">
      <Card className="border-0 shadow-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-3">
            <Globe2 className="h-6 w-6 text-blue-600" />
            Sales zones
          </CardTitle>
          <p className="text-sm text-gray-600">
            Define shared markets such as Portugal, Spain, or France. The same zone can serve several divisions.
          </p>
        </CardHeader>
        <CardContent className="space-y-6">
          <SetupCsvDiscoveryPanel
            csv={discoveryCsv}
            onCsvChange={onDiscoveryCsvChange}
            title="Discover sales zones from your CSV"
            description="Select the column containing markets or sales zones. Unique values are added immediately. If a Division column was selected earlier, assignments are inferred from the rows."
          >
            <div className="space-y-2">
              <Label htmlFor="sales-zone-discovery-column">Sales zone column</Label>
              <Select value={selectedZoneColumn} onValueChange={importZoneColumn}>
                <SelectTrigger id="sales-zone-discovery-column">
                  <SelectValue placeholder="Choose the column containing sales zones" />
                </SelectTrigger>
                <SelectContent>
                  {zoneHeaderVisibility.visibleHeaders.map(header => (
                    <SelectItem key={header} value={header}>{header}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <DateColumnVisibilityToggle
                dateColumnCount={zoneHeaderVisibility.dateHeaders.length}
                showDateColumns={showDateColumns}
                onShowDateColumnsChange={setShowDateColumns}
              />
              <ColumnValuePreview
                csv={discoveryCsv}
                column={selectedZoneColumn}
                label="Sales zones we found"
              />
            </div>
          </SetupCsvDiscoveryPanel>
          <AdvancedSettings
            title="Add a sales zone manually"
            description="Use this when a zone is missing from the sample CSV or you are configuring setup without a file."
          >
          <div className="grid gap-3 md:grid-cols-[1fr_120px_1fr_auto]">
            <div className="space-y-2">
              <Label>Sales zone name</Label>
              <Input value={name} onChange={event => setName(event.target.value)} placeholder="Portugal" />
            </div>
            <div className="space-y-2">
              <Label>Country code</Label>
              <Input value={countryCode} onChange={event => setCountryCode(event.target.value)} placeholder="PT" />
            </div>
            <div className="space-y-2">
              <Label>Region</Label>
              <Input value={region} onChange={event => setRegion(event.target.value)} placeholder="Southern Europe" />
            </div>
            <Button className="self-end" onClick={addZone} disabled={!name.trim()}>
              <Plus className="mr-2 h-4 w-4" />
              Add
            </Button>
          </div>
          </AdvancedSettings>

          <div className="space-y-2">
            {salesZones.map((zone, index) => (
              <div key={`${zone.name}-${index}`} className="flex items-center justify-between rounded-lg border p-3">
                <div>
                  <div className="font-medium">{zone.name}</div>
                  <div className="text-xs text-gray-500">
                    {[zone.countryCode, zone.region].filter(Boolean).join(' · ') || 'No geographic metadata'}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setOrgStructure({
                    pendingClusters: salesZones.filter((_, zoneIndex) => zoneIndex !== index),
                    deletedItems: zone.isExisting ? {
                      ...orgStructure.deletedItems,
                      clusters: [
                        ...(orgStructure.deletedItems?.clusters || []),
                        zone,
                      ],
                    } : orgStructure.deletedItems,
                  })}
                >
                  <Trash2 className="h-4 w-4 text-red-500" />
                </Button>
              </div>
            ))}
            {salesZones.length === 0 && (
              <div className="rounded-lg border border-dashed p-8 text-center text-sm text-gray-500">
                Add at least one sales zone.
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
