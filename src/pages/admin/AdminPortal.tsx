import React from 'react';
import { Activity, Building2, ClipboardList, Gauge, LogOut, Shield, Waypoints } from 'lucide-react';
import { NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { ApplicationTopBar } from '@/components/ApplicationShell';
import { clearSupportSession } from '@/lib/apiClient';
import { AdminOverviewPage } from './AdminOverviewPage';
import { AdminCompaniesPage } from './AdminCompaniesPage';
import { AdminCompanyPage } from './AdminCompanyPage';
import { AdminOperationsPage } from './AdminOperationsPage';
import { AdminAuditPage } from './AdminAuditPage';

const links = [
  { to: '/admin', end: true, label: 'Overview', icon: Gauge },
  { to: '/admin/companies', label: 'Companies', icon: Building2 },
  { to: '/admin/operations', label: 'Jobs & workers', icon: Activity },
  { to: '/admin/audit', label: 'Audit', icon: ClipboardList },
];

const AdminPortal: React.FC<{ user?: any }> = ({ user }) => {
  const navigate = useNavigate();
  const logout = () => {
    clearSupportSession();
    localStorage.removeItem('sessionToken');
    localStorage.removeItem('refreshToken');
    window.location.href = '/login';
  };

  return (
    <div className="flex h-svh min-h-0 flex-col bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <ApplicationTopBar
          user={user}
          onLogout={logout}
          headerContent={
            <div className="flex items-center gap-2">
              <span className="hidden items-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-2 py-1 text-xs font-medium text-violet-700 sm:flex">
                <Shield className="h-3.5 w-3.5" /> Platform admin
              </span>
              <Button variant="outline" size="sm" onClick={() => navigate('/forecast')}>
                <Waypoints className="mr-2 h-4 w-4" /> Forecast sandbox
              </Button>
            </div>
          }
        />
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="relative hidden w-60 shrink-0 border-r border-slate-200 bg-white p-3 md:block">
          <div className="mb-3 border-b border-slate-100 px-3 pb-4 pt-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">Control plane</p>
            <p className="mt-1 text-sm font-medium text-slate-800">Management by exception</p>
          </div>
          <nav className="space-y-1" aria-label="Platform administration">
            {links.map(({ to, end, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) => `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition ${
                  isActive ? 'bg-blue-50 font-medium text-blue-800' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-950'
                }`}
              >
                <Icon className="h-4 w-4" /> {label}
              </NavLink>
            ))}
          </nav>
          <Button variant="ghost" className="absolute bottom-5 justify-start text-slate-600 hover:bg-slate-100 hover:text-slate-950" onClick={logout}>
            <LogOut className="mr-2 h-4 w-4" /> Logout
          </Button>
        </aside>
        <div className="min-w-0 flex-1 overflow-y-auto">
          <div className="border-b border-slate-200 bg-white px-4 py-2 md:hidden">
            <nav className="flex gap-1 overflow-x-auto" aria-label="Platform administration">
              {links.map(({ to, end, label }) => (
                <NavLink key={to} to={to} end={end} className={({ isActive }) => `whitespace-nowrap rounded-lg px-3 py-2 text-sm ${isActive ? 'bg-blue-50 font-medium text-blue-800' : 'text-slate-600'}`}>
                  {label}
                </NavLink>
              ))}
            </nav>
          </div>
          <Routes>
            <Route index element={<AdminOverviewPage />} />
            <Route path="companies" element={<AdminCompaniesPage />} />
            <Route path="companies/:companyId" element={<AdminCompanyPage />} />
            <Route path="operations" element={<AdminOperationsPage />} />
            <Route path="audit" element={<AdminAuditPage />} />
          </Routes>
        </div>
      </div>
    </div>
  );
};

export default AdminPortal;
