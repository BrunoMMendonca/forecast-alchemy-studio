import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, LogIn, UserPlus } from 'lucide-react';
import { AuthenticationShell } from '@/components/AuthenticationShell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

const OnboardingPage = () => {
  const navigate = useNavigate();

  return (
    <AuthenticationShell footer={<>Need help? <a className="font-medium text-blue-600 hover:text-blue-700" href="mailto:support@forecastalchemy.com">Contact support</a></>}>
      <div className="w-full max-w-[560px]">
        <div className="mb-7">
          <p className="enterprise-kicker">Get started</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">Choose how you want to continue</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">Create a company workspace or return to an organization you already use.</p>
        </div>
        <div className="grid gap-4">
          <Card className="transition-colors hover:border-blue-300">
            <CardHeader className="flex-row items-start gap-4 space-y-0 pb-3">
              <div className="rounded-lg bg-blue-50 p-2.5 text-blue-700"><UserPlus className="h-5 w-5" /></div>
              <div>
                <CardTitle className="text-base">Create a company workspace</CardTitle>
                <p className="mt-1 text-sm leading-6 text-slate-600">Create the owner account, then configure divisions, sales zones, product data, and planning cadence.</p>
              </div>
            </CardHeader>
            <CardContent className="pt-0">
              <Button className="w-full justify-between" onClick={() => navigate('/register')}>
                Create workspace <ArrowRight className="h-4 w-4" />
              </Button>
            </CardContent>
          </Card>
          <Card className="transition-colors hover:border-slate-300">
            <CardHeader className="flex-row items-start gap-4 space-y-0 pb-3">
              <div className="rounded-lg bg-slate-100 p-2.5 text-slate-700"><LogIn className="h-5 w-5" /></div>
              <div>
                <CardTitle className="text-base">Use an existing account</CardTitle>
                <p className="mt-1 text-sm leading-6 text-slate-600">Sign in to continue planning or use an invitation sent by your company administrator.</p>
              </div>
            </CardHeader>
            <CardContent className="pt-0">
              <Button variant="outline" className="w-full justify-between" onClick={() => navigate('/login')}>
                Log in <ArrowRight className="h-4 w-4" />
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </AuthenticationShell>
  );
};

export default OnboardingPage;
