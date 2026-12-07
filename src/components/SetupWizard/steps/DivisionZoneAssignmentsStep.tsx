import React from 'react';
import { CheckCircle2, Link2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '../../ui/card';
import { Checkbox } from '../../ui/checkbox';
import { Label } from '../../ui/label';

interface DivisionZoneAssignmentsStepProps {
  divisions: any[];
  salesZones: any[];
  setOrgStructure: (updates: any) => void;
}

export const DivisionZoneAssignmentsStep: React.FC<DivisionZoneAssignmentsStepProps> = ({
  divisions,
  salesZones,
  setOrgStructure,
}) => {
  const updateAssignment = (zoneIndex: number, divisionId: number, divisionName: string, checked: boolean) => {
    const nextZones = salesZones.map((zone, index) => {
      if (index !== zoneIndex) return zone;
      const current = Array.isArray(zone.divisionIds) ? zone.divisionIds : [];
      const currentNames = Array.isArray(zone.divisionNames) ? zone.divisionNames : [];
      return {
        ...zone,
        divisionIds: checked
          ? [...new Set([...current, divisionId])]
          : current.filter((id: number) => id !== divisionId),
        divisionNames: checked
          ? [...new Set([...currentNames, divisionName])]
          : currentNames.filter((name: string) => name !== divisionName),
      };
    });
    setOrgStructure({ pendingClusters: nextZones });
  };

  return (
    <div className="mx-auto max-w-4xl">
      <Card className="border-0 shadow-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-3">
            <Link2 className="h-6 w-6 text-blue-600" />
            Division and sales-zone assignments
          </CardTitle>
          <p className="text-sm text-gray-600">
            Choose which sales zones each division forecasts. A zone may be assigned to several divisions.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          {salesZones.length > 0 && salesZones.every(
            zone => Array.isArray(zone.divisionIds) && zone.divisionIds.length > 0
          ) && (
            <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">
              <CheckCircle2 className="h-4 w-4" />
              Every sales zone has forecasting coverage. Review the suggestions below and adjust only if needed.
            </div>
          )}
          {salesZones.map((zone, zoneIndex) => (
            <div key={`${zone.name}-${zoneIndex}`} className="rounded-lg border p-4">
              <div className="mb-3 font-medium">{zone.name}</div>
              <div className="grid gap-3 sm:grid-cols-2">
                {divisions.map((division, divisionIndex) => {
                  const divisionId = division.id || -(divisionIndex + 1);
                  const checked = (zone.divisionIds || []).includes(divisionId);
                  return (
                    <Label key={`${zone.name}-${division.name}`} className="flex items-center gap-2 rounded border p-3">
                      <Checkbox
                        checked={checked}
                        onCheckedChange={value => updateAssignment(
                          zoneIndex,
                          divisionId,
                          division.name,
                          value === true
                        )}
                      />
                      {division.name}
                    </Label>
                  );
                })}
              </div>
              {(zone.divisionIds || []).length === 0 && (
                <p className="mt-2 text-xs text-amber-700">Assign this sales zone to at least one division.</p>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
};
