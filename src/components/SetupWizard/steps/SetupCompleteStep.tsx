import React, { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '../../ui/card';
import { Button } from '../../ui/button';
import { Badge } from '../../ui/badge';
import {
  ArrowRight,
  Building2,
  CalendarClock,
  CheckCircle,
  Database,
  Globe2,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import { SetupHealthSummary } from '../components/SetupHealthSummary';
import type { SetupHealthItem } from '../setupHealth';

interface SetupCompleteStepProps {
  company: any;
  companyForm: any;
  pendingDivisions: any[];
  pendingClusters: any[];
  orgStructure: any;
  cadenceConfigs: any[];
  healthItems: SetupHealthItem[];
  onEditStep: (stepIndex: number) => void;
  handleCompleteSetup: () => Promise<boolean>;
  hasSetupCsv?: boolean;
  importSetupCsv?: () => Promise<{ success: boolean; error?: string }>;
}

export const SetupCompleteStep: React.FC<SetupCompleteStepProps> = ({
  company,
  companyForm,
  pendingDivisions,
  pendingClusters,
  orgStructure,
  cadenceConfigs,
  healthItems,
  onEditStep,
  handleCompleteSetup,
  hasSetupCsv = false,
  importSetupCsv,
}) => {
  const [status, setStatus] = useState<'review' | 'saving' | 'success' | 'error'>('review');
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const requiredReady = healthItems.every(item => item.status !== 'incomplete');
  const skuCode = orgStructure.productIdentifiers?.skuCodeColumn
    || orgStructure.setupCsvMappings?.skuCodeColumn
    || 'Not selected';
  const skuDescription = orgStructure.productIdentifiers?.skuDescriptionColumn
    ?? orgStructure.setupCsvMappings?.skuDescriptionColumn
    ?? '';

  const completeConfiguration = async () => {
    setStatus('saving');
    const success = await handleCompleteSetup();
    setStatus(success ? 'success' : 'error');
  };

  if (status === 'success') {
    return (
      <div className="mx-auto max-w-4xl">
        <Card className="border-green-200 shadow-lg">
          <CardContent className="flex flex-col items-center gap-5 py-14 text-center">
            <div className="rounded-full bg-green-100 p-4">
              <CheckCircle className="h-12 w-12 text-green-600" />
            </div>
            <div>
              <h2 className="text-2xl font-semibold text-gray-900">Setup successfully completed</h2>
              <p className="mt-2 text-gray-600">
                {company?.name || companyForm?.name || 'Your company'} is ready. You can now import datasets and create forecast cycles.
              </p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row">
              {hasSetupCsv && importSetupCsv && (
                <Button
                  disabled={isImporting}
                  onClick={async () => {
                    setIsImporting(true);
                    setImportError(null);
                    const result = await importSetupCsv();
                    setIsImporting(false);
                    if (!result.success) {
                      setImportError(result.error || 'The dataset could not be imported.');
                      return;
                    }
                    sessionStorage.removeItem('setupWizardReloaded');
                    window.location.href = '/forecast';
                  }}
                  className="bg-green-600 hover:bg-green-700"
                >
                  {isImporting ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : null}
                  Use setup upload as first dataset
                </Button>
              )}
              <Button
                variant={hasSetupCsv ? 'outline' : 'default'}
                onClick={() => {
                  sessionStorage.removeItem('setupWizardReloaded');
                  window.location.href = '/forecast';
                }}
              >
                {hasSetupCsv ? 'Import later and continue' : 'Go to forecast workspace'}
                <ArrowRight className="ml-2 h-5 w-5" />
              </Button>
            </div>
            {importError && <p className="text-sm text-red-600">{importError}</p>}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Card className="border-0 shadow-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-3">
            <CheckCircle className="h-6 w-6 text-blue-600" />
            Review your organization setup
          </CardTitle>
          <p className="text-gray-600">
            This is what Forecast Alchemy will use for future imports and planning cycles.
            Review the detected configuration, edit anything that looks wrong, then finish setup.
          </p>
        </CardHeader>
        <CardContent className="space-y-6">
          <SetupHealthSummary items={healthItems} onEdit={onEditStep} />

          <div className="grid gap-4 md:grid-cols-2">
            <ReviewCard
              icon={Building2}
              title="Organization"
              stepIndex={0}
              onEdit={onEditStep}
              rows={[
                ['Company', companyForm?.name || company?.name || 'Not configured'],
                ['Divisions', pendingDivisions.map(item => item.name).join(', ') || 'None'],
              ]}
            />
            <ReviewCard
              icon={Globe2}
              title="Market coverage"
              stepIndex={3}
              onEdit={onEditStep}
              rows={pendingClusters.map(zone => [
                zone.name,
                (zone.divisionNames || []).join(', ') || 'Not assigned',
              ])}
            />
            <ReviewCard
              icon={Database}
              title="Product data"
              stepIndex={4}
              onEdit={onEditStep}
              rows={[
                ['SKU code', skuCode],
                ['Description', skuDescription || 'Not provided'],
                [
                  'Attributes',
                  (orgStructure.aggregatableFields || []).map((field: any) => field.name).join(', ') || 'None',
                ],
                [
                  'Lifecycle',
                  orgStructure.enableLifecycleTracking
                    ? `${orgStructure.lifecycleMappings?.length || 0} values mapped`
                    : 'Not tracked',
                ],
              ]}
            />
            <ReviewCard
              icon={CalendarClock}
              title="Planning cadence"
              stepIndex={5}
              onEdit={onEditStep}
              rows={(cadenceConfigs || []).length > 0
                ? cadenceConfigs.map(config => [
                    config.divisionName || 'Company default',
                    String(config.frequency || 'Monthly'),
                  ])
                : [['Company default', 'Monthly']]}
            />
          </div>

          {status === 'error' && (
            <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
              <span>Setup could not be completed. Your configuration is still saved as a draft.</span>
              <Button variant="outline" size="sm" onClick={completeConfiguration}>
                <RotateCcw className="mr-2 h-4 w-4" />
                Try again
              </Button>
            </div>
          )}

          <div className="flex flex-col items-end gap-2 border-t pt-5">
            <Button
              size="lg"
              disabled={!requiredReady || status === 'saving'}
              onClick={completeConfiguration}
            >
              {status === 'saving' && <Loader2 className="mr-2 h-5 w-5 animate-spin" />}
              Finish setup
            </Button>
            {!requiredReady && (
              <p className="text-xs text-amber-700">
                Resolve the “Needs attention” items above before finishing.
              </p>
            )}
            <p className="text-xs text-gray-500">
              All changes remain editable later from organization settings.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

const ReviewCard: React.FC<{
  icon: React.ElementType;
  title: string;
  rows: string[][];
  stepIndex: number;
  onEdit: (stepIndex: number) => void;
}> = ({ icon: Icon, title, rows, stepIndex, onEdit }) => (
  <div className="rounded-lg border bg-white p-4">
    <div className="mb-3 flex items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <Icon className="h-4 w-4 text-blue-600" />
        <h3 className="font-medium">{title}</h3>
      </div>
      <Button type="button" variant="link" size="sm" onClick={() => onEdit(stepIndex)}>
        Edit
      </Button>
    </div>
    <div className="space-y-2">
      {rows.map(([label, value], index) => (
        <div key={`${label}-${index}`} className="flex items-start justify-between gap-4 text-sm">
          <span className="text-slate-500">{label}</span>
          <span className="text-right font-medium text-slate-800">{value}</span>
        </div>
      ))}
    </div>
  </div>
);
