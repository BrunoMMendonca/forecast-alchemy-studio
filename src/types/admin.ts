export type AdminSeverity = 'critical' | 'warning' | 'info';

export interface AdminException {
  id: string;
  severity: AdminSeverity;
  category: string;
  title: string;
  description: string;
  href: string;
}

export interface AdminOverview {
  collectedAt: string;
  system: {
    ready: boolean;
    database: string;
    artifactStorage: { driver: string; ready: boolean };
    version: string;
  };
  metrics: {
    queueDepth: Record<string, number>;
    oldestPendingSeconds: number;
    staleLeases: number;
    failedRatioLastHour: number;
    workers: {
      fresh: number;
      stale: number;
      concurrencyLimit: number;
      activeJobs: number;
      memoryRssBytes: number;
    };
    apiMemoryRssBytes: number;
    ready: boolean;
  };
  counts: Record<string, number>;
  exceptions: AdminException[];
}

export interface AdminCompany {
  id: number;
  name: string;
  country?: string | null;
  company_size?: string | null;
  setup_completed: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  suspended_at?: string | null;
  suspension_reason?: string | null;
  user_count?: number;
  division_count?: number;
  sales_zone_count?: number;
  source_count?: number;
  stale_zone_count?: number;
  failed_job_count?: number;
  locked_user_count?: number;
  missing_version_count?: number;
  blocked_finalization_count?: number;
  exception_count?: number;
}

export interface RoleAssignment {
  roleType: 'company_admin' | 'division_admin' | 'sales_zone_admin' | 'analyst' | 'viewer';
  divisionId?: number | null;
  divisionName?: string | null;
  salesZoneId?: number | null;
  salesZoneName?: string | null;
}

export interface AdminUser {
  id: number;
  username: string;
  email: string;
  first_name?: string | null;
  last_name?: string | null;
  is_active: boolean;
  last_login?: string | null;
  locked_until?: string | null;
  active_sessions: number;
  sessions?: Array<{
    id: number;
    ipAddress?: string | null;
    userAgent?: string | null;
    createdAt: string;
    expiresAt: string;
    lastUsedAt?: string | null;
  }>;
  roles: RoleAssignment[];
}

export interface SupportSession {
  id: string;
  company_id: number;
  company_name: string;
  reason: string;
  status: string;
  expires_at: string;
  write_elevated_until?: string | null;
  accessLevel: 'read' | 'write';
}
