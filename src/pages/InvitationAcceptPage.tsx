import React, { useState } from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiJson } from '@/lib/apiClient';
import { AuthenticationShell } from '@/components/AuthenticationShell';

const InvitationAcceptPage: React.FC = () => {
  const { token } = useParams();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [complete, setComplete] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (password.length < 8) return setError('Password must contain at least 8 characters.');
    if (password !== confirmation) return setError('Passwords do not match.');
    setIsSubmitting(true);
    setError('');
    try {
      await apiJson('/api/auth/invite/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invitationToken: token, newPassword: password }),
      });
      setComplete(true);
    } catch (submissionError) {
      setError(submissionError instanceof Error ? submissionError.message : 'Invitation acceptance failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthenticationShell>
      <Card className="w-full max-w-md shadow-card">
        <CardHeader>
          <p className="enterprise-kicker">Company invitation</p>
          <CardTitle>{complete ? 'Account ready' : 'Accept your invitation'}</CardTitle>
          <CardDescription>
            {complete ? 'Your Forecast Alchemy account has been created.' : 'Choose a password to activate your company account.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {complete ? (
            <div className="space-y-5">
              <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-emerald-800">
                <CheckCircle2 className="h-5 w-5" />
                You can now sign in with your invited email address.
              </div>
              <Button asChild className="w-full"><Link to="/login">Go to login</Link></Button>
            </div>
          ) : (
            <form className="space-y-4" onSubmit={submit}>
              <div className="space-y-2">
                <Label htmlFor="invitation-password">Password</Label>
                <Input id="invitation-password" type="password" required minLength={8} value={password} onChange={event => setPassword(event.target.value)} autoComplete="new-password" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="invitation-confirmation">Confirm password</Label>
                <Input id="invitation-confirmation" type="password" required minLength={8} value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="new-password" />
              </div>
              {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
              <Button type="submit" className="w-full" disabled={isSubmitting || !token}>
                {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Activate account
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </AuthenticationShell>
  );
};

export default InvitationAcceptPage;
