export type ForecastCycleStatus = 'draft' | 'active' | 'locked' | 'completed' | 'archived';
export type ForecastCycleFrequency = 'weekly' | 'monthly' | 'quarterly' | 'yearly';

export interface ForecastCycle {
  id: number;
  division_id: number;
  name: string;
  description?: string | null;
  start_date: string;
  end_date?: string | null;
  cut_off_date?: string | null;
  status: ForecastCycleStatus;
  is_current: boolean;
  is_completed: boolean;
  frequency?: ForecastCycleFrequency | null;
  settings: Record<string, unknown>;
  inherited_from_cycle_id?: number | null;
  final_version: number;
  finalized_at?: string | null;
  zones: Array<{
    cycleZoneId: number;
    salesZoneId: number;
    salesZoneName: string;
    status: 'draft' | 'ready' | 'stale' | 'optimizing' | 'review' | 'finalized' | 'excluded';
    datasetSourceId?: number | null;
    datasetVersionId?: number | null;
    datasetVersion?: number | null;
    datasetName?: string | null;
    staleSkus?: string[];
    exclusionReason?: string | null;
    finalizedVersion: number;
    finalizedAt?: string | null;
  }>;
  active_jobs: number;
  failed_jobs: number;
  completed_jobs: number;
}
