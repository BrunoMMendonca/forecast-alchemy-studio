import React, { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

interface OverrideReasonDialogProps {
  open: boolean;
  draftKey: string;
  initialReason?: string | null;
  title: string;
  description: string;
  confirmLabel?: string;
  onOpenChange: (open: boolean) => void;
  onConfirm: (reason: string) => Promise<void>;
}

const storageKey = (draftKey: string) => `forecast-alchemy:override-reason:${draftKey}`;

export const OverrideReasonDialog: React.FC<OverrideReasonDialogProps> = ({
  open,
  draftKey,
  initialReason,
  title,
  description,
  confirmLabel = 'Apply override',
  onOpenChange,
  onConfirm,
}) => {
  const [reason, setReason] = useState('');
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const key = useMemo(() => storageKey(draftKey), [draftKey]);

  useEffect(() => {
    if (!open) return;
    try {
      const draft = localStorage.getItem(key);
      setReason(draft ?? initialReason ?? '');
      setSaveState(draft || initialReason ? 'saved' : 'idle');
    } catch {
      setReason(initialReason ?? '');
      setSaveState('error');
    }
    setSubmitError(null);
  }, [initialReason, key, open]);

  useEffect(() => {
    if (!open) return;
    setSaveState('saving');
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(key, reason);
        setSaveState('saved');
      } catch {
        setSaveState('error');
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [key, open, reason]);

  const confirm = async () => {
    const trimmedReason = reason.trim();
    if (!trimmedReason || saveState === 'saving' || saveState === 'error') return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await onConfirm(trimmedReason);
      localStorage.removeItem(key);
      onOpenChange(false);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'The override could not be saved.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={submitting ? undefined : onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Textarea
            autoFocus
            value={reason}
            onChange={event => setReason(event.target.value)}
            placeholder="Explain the business or planning reason for this override."
            aria-label="Override reason"
            rows={5}
          />
          <div
            className="flex min-h-5 items-center gap-1.5 text-xs text-muted-foreground"
            role="status"
            aria-live="polite"
          >
            {saveState === 'saving' && <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving draft…</>}
            {saveState === 'saved' && <><Check className="h-3.5 w-3.5 text-emerald-600" /> Draft saved</>}
            {saveState === 'error' && <><TriangleAlert className="h-3.5 w-3.5 text-destructive" /> Draft could not be saved</>}
          </div>
          {submitError && (
            <p className="text-sm text-destructive" role="alert">{submitError}</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button
            onClick={confirm}
            disabled={!reason.trim() || saveState !== 'saved' || submitting}
          >
            {submitting && <Loader2 className="animate-spin" />}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
