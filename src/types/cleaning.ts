export type CleaningDecisionType =
  | 'unresolved'
  | 'accept_suggestion'
  | 'keep_observed'
  | 'custom'
  | 'exclude';

export interface CleaningDecision {
  id: number;
  revisionId: number;
  skuCode: string;
  date: string;
  decision: CleaningDecisionType;
  isException: boolean;
  reviewRequired: boolean;
  originalValue: number;
  expectedValue: number | null;
  lowerBound: number | null;
  upperBound: number | null;
  score: number | null;
  confidence: number | null;
  suggestedValue: number | null;
  acceptedValue: number | null;
  reasonCode: string | null;
  explanation: string | null;
  note: string | null;
  method: string | null;
  methodVersion: string | null;
  updatedAt: string;
}

export interface CleaningRevision {
  id: number;
  cycleZoneId: number;
  revisionNumber: number;
  datasetVersionId: number;
  status: 'draft' | 'approved' | 'superseded';
  analysisMethod: string;
  analysisVersion: string;
  analysisConfig: Record<string, unknown>;
  analysisSummary: Record<string, unknown>;
  seriesHash: string | null;
  inheritedFromRevisionId: number | null;
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
  approvedBy: number | null;
}

export interface CleaningCounts {
  total: number;
  exceptions: number;
  unresolved: number;
  changed: number;
  excluded: number;
}

export interface CleaningSkuCounts extends CleaningCounts {
  skuCode: string;
}

export interface CycleZoneCleaningState {
  cycleZoneId: number;
  cycleId: number;
  salesZoneId: number;
  datasetVersionId: number | null;
  zoneStatus: string;
  revision: CleaningRevision | null;
  counts: CleaningCounts;
  skuCounts: CleaningSkuCounts[];
  appliedDecisions: CleaningDecision[];
  decisions: CleaningDecision[];
}

export interface CleaningDecisionUpdate {
  skuCode: string;
  date: string;
  decision: CleaningDecisionType;
  acceptedValue?: number | null;
  note?: string;
  expectedUpdatedAt?: string;
}

export interface CleaningWorkflowState {
  revisionId: number | null;
  revisionStatus: CleaningRevision['status'] | null;
  unresolved: number;
  exceptions: number;
  isLoading: boolean;
  isAnalyzing: boolean;
  isSaving: boolean;
  error?: string;
  canApprove: boolean;
}
