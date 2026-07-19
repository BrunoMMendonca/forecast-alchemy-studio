import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, SearchX } from 'lucide-react';
import { AuthenticationShell } from '@/components/AuthenticationShell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

const NotFound = () => {
  const location = useLocation();

  useEffect(() => {
    console.error('404 Error: User attempted to access non-existent route:', location.pathname);
  }, [location.pathname]);

  return (
    <AuthenticationShell>
      <Card className="w-full max-w-[440px] shadow-card">
        <CardHeader>
          <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
            <SearchX className="h-5 w-5" />
          </span>
          <p className="enterprise-kicker">Error 404</p>
          <CardTitle className="text-2xl">This page does not exist</CardTitle>
          <p className="text-sm leading-6 text-slate-600">The address may be outdated, or you may not have access to this area.</p>
        </CardHeader>
        <CardContent>
          <Button asChild className="w-full"><Link to="/"><ArrowLeft className="h-4 w-4" />Return home</Link></Button>
        </CardContent>
      </Card>
    </AuthenticationShell>
  );
};

export default NotFound;
