import React, { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '../../ui/card';
import { Button } from '../../ui/button';
import { Badge } from '../../ui/badge';
import { CheckCircle, ArrowRight, Loader2, RotateCcw } from 'lucide-react';

interface SetupCompleteStepProps {
  company: any;
  pendingDivisions: any[];
  pendingClusters: any[];
  handleCompleteSetup: () => Promise<boolean>;
  hasSetupCsv?: boolean;
  importSetupCsv?: () => Promise<{ success: boolean; error?: string }>;
}

export const SetupCompleteStep: React.FC<SetupCompleteStepProps> = ({
  company,
  pendingDivisions,
  pendingClusters,
  handleCompleteSetup,
  hasSetupCsv = false,
  importSetupCsv,
}) => {
  const [status, setStatus] = useState<'saving' | 'success' | 'error'>('saving');
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const completeConfiguration = async () => {
    setStatus('saving');
    const success = await handleCompleteSetup();
    setStatus(success ? 'success' : 'error');
  };

  useEffect(() => {
    completeConfiguration();
  }, []);

  if (status === 'success') {
    return (
      <div className="max-w-4xl mx-auto">
        <Card className="border-green-200 shadow-lg">
          <CardContent className="flex flex-col items-center gap-5 py-14 text-center">
            <div className="rounded-full bg-green-100 p-4">
              <CheckCircle className="h-12 w-12 text-green-600" />
            </div>
            <div>
              <h2 className="text-2xl font-semibold text-gray-900">Setup successfully completed</h2>
              <p className="mt-2 text-gray-600">
                {company?.name || 'Your company'} is ready. You can now import datasets and create forecast cycles.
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
                Continue without importing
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
    <div className="max-w-4xl mx-auto">
      <Card className="border-0 shadow-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-3">
            <CheckCircle className="h-6 w-6 text-green-600" />
            Setup Complete
          </CardTitle>
          <p className="text-gray-600 dark:text-gray-400">
            Your organization is ready for forecasting
          </p>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="text-center p-4">
              <Badge variant="secondary" className="mb-2">
                {company?.name || 'Company'}
              </Badge>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Company configured
              </p>
            </div>
            <div className="text-center p-4">
              <Badge variant="secondary" className="mb-2">
                {pendingDivisions.length} Divisions
              </Badge>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Business units configured
              </p>
            </div>
            <div className="text-center p-4">
              <Badge variant="secondary" className="mb-2">
                {pendingClusters.length} Sales Zones
              </Badge>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Markets configured
              </p>
            </div>
          </div>
          
          <div className="text-center space-y-4">
            {status === 'saving' && (
              <div className="flex items-center justify-center text-sm text-blue-700">
                <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                Finishing organization setup…
              </div>
            )}
            {status === 'error' && (
              <div className="flex flex-col items-center gap-2 text-sm text-red-600">
                <span>Setup could not be completed. Review the configuration and try again.</span>
                <Button variant="outline" size="sm" onClick={completeConfiguration}>
                  <RotateCcw className="mr-2 h-4 w-4" />
                  Try again
                </Button>
              </div>
            )}
            <p className="text-sm text-gray-500 dark:text-gray-400">
              You can always modify your organization structure later in the settings
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
