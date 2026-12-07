import React, { useCallback, useEffect, useState } from 'react';
import { Clock3, Eye, ShieldCheck, X } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { AdminActionDialog } from './AdminActionDialog';
import {
  apiJson,
  clearSupportSession,
  getSupportSessionId,
} from '@/lib/apiClient';

interface AuthenticationContext {
  effectiveCompany: { id: number; name: string; is_active: boolean } | null;
  supportSession: {
    id: string;
    reason: string;
    accessLevel: 'read' | 'write';
    expiresAt: string;
    writeElevatedUntil?: string | null;
  } | null;
}

const remainingLabel = (deadline?: string | null) => {
  if (!deadline) return '0:00';
  const seconds = Math.max(0, Math.floor((new Date(deadline).getTime() - Date.now()) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

export const SupportModeBanner: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [context, setContext] = useState<AuthenticationContext | null>(null);
  const [, setTick] = useState(0);
  const [elevateOpen, setElevateOpen] = useState(false);
  const [endOpen, setEndOpen] = useState(false);

  const loadContext = useCallback(async () => {
    if (!getSupportSessionId()) {
      setContext(null);
      return;
    }
    try {
      setContext(await apiJson<AuthenticationContext>('/api/auth/context'));
    } catch {
      if (!getSupportSessionId()) setContext(null);
    }
  }, []);

  useEffect(() => {
    loadContext();
    const changed = () => loadContext();
    const expired = (event: Event) => {
      const companyId = (event as CustomEvent).detail?.companyId;
      setContext(null);
      navigate(companyId ? `/admin/companies/${companyId}` : '/admin', { replace: true });
    };
    window.addEventListener('support-session-changed', changed);
    window.addEventListener('support-session-expired', expired);
    return () => {
      window.removeEventListener('support-session-changed', changed);
      window.removeEventListener('support-session-expired', expired);
    };
  }, [loadContext, navigate]);

  useEffect(() => {
    if (!context?.supportSession) return;
    const timer = window.setInterval(() => setTick(value => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [context?.supportSession]);

  useEffect(() => {
    const expiresAt = context?.supportSession?.expiresAt;
    if (!expiresAt) return;
    const remainingMs = Math.max(0, new Date(expiresAt).getTime() - Date.now());
    const timeout = window.setTimeout(() => loadContext(), remainingMs + 50);
    const contextPoll = window.setInterval(() => loadContext(), 5000);
    return () => {
      window.clearTimeout(timeout);
      window.clearInterval(contextPoll);
    };
  }, [context?.supportSession?.expiresAt, loadContext]);

  const support = context?.supportSession;
  const effectiveAccess = support?.accessLevel === 'write'
    && support.writeElevatedUntil
    && new Date(support.writeElevatedUntil).getTime() > Date.now()
    ? 'write'
    : 'read';

  if (!support || location.pathname.startsWith('/admin')) return null;
  const companyId = context?.effectiveCompany?.id;
  const companyName = context?.effectiveCompany?.name || 'Customer company';

  return (
    <>
      <div className="sticky top-0 z-[80] flex min-h-11 items-center justify-between gap-4 border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-950">
        <div className="flex min-w-0 items-center gap-3">
          {effectiveAccess === 'write'
            ? <ShieldCheck className="h-5 w-5 shrink-0 text-red-600" />
            : <Eye className="h-5 w-5 shrink-0 text-amber-700" />}
          <div className="min-w-0">
            <span className="font-semibold">Support mode · {companyName}</span>
            <span className="ml-2 text-amber-800">
              {effectiveAccess === 'write' ? 'Write elevated' : 'Read-only'}
            </span>
          </div>
          <span className="hidden items-center gap-1 rounded-full bg-white/70 px-2 py-1 text-xs sm:flex">
            <Clock3 className="h-3.5 w-3.5" />
            {remainingLabel(effectiveAccess === 'write' ? support.writeElevatedUntil : support.expiresAt)}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {effectiveAccess === 'read' && context?.effectiveCompany?.is_active && (
            <Button size="sm" variant="outline" onClick={() => setElevateOpen(true)}>
              Elevate write access
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setEndOpen(true)}>
            <X className="mr-1 h-4 w-4" /> End support
          </Button>
        </div>
      </div>
      <AdminActionDialog
        open={elevateOpen}
        onOpenChange={setElevateOpen}
        title="Elevate support access"
        description="This grants temporary company-admin-equivalent write access for at most 10 minutes. Every mutation is audited."
        actionLabel="Elevate access"
        destructive
        onConfirm={async reason => {
          await apiJson(`/api/admin/support-sessions/${support.id}/elevate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reason }),
          });
          await loadContext();
        }}
      />
      <AdminActionDialog
        open={endOpen}
        onOpenChange={setEndOpen}
        title="End support session"
        description="The customer context will be removed from this browser tab immediately."
        actionLabel="End and return to admin"
        onConfirm={async reason => {
          await apiJson(`/api/admin/support-sessions/${support.id}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reason }),
          });
          clearSupportSession();
          navigate(companyId ? `/admin/companies/${companyId}` : '/admin');
        }}
      />
    </>
  );
};
