import React, { useState } from 'react';
import { Globe2, Plus, Trash2 } from 'lucide-react';
import { Button } from '../../ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../ui/card';
import { Input } from '../../ui/input';
import { Label } from '../../ui/label';

interface SalesZonesStepProps {
  salesZones: any[];
  divisions: any[];
  orgStructure: any;
  setOrgStructure: (updates: any) => void;
}

export const SalesZonesStep: React.FC<SalesZonesStepProps> = ({
  salesZones,
  divisions,
  orgStructure,
  setOrgStructure,
}) => {
  const [name, setName] = useState('');
  const [countryCode, setCountryCode] = useState('');
  const [region, setRegion] = useState('');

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
