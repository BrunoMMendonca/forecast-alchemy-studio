import React from 'react';
import { ChevronDown, LogOut, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

interface ApplicationShellProps {
  user?: any;
  onLogout: () => void;
  headerContent?: React.ReactNode;
  navigation?: React.ReactNode;
  children: React.ReactNode;
  mainClassName?: string;
}

const getDisplayName = (user?: any) => {
  const fullName = [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim();
  return fullName || user?.username || user?.email || 'Account';
};

const getInitials = (user?: any) => {
  const displayName = getDisplayName(user);
  return displayName
    .split(/\s+/)
    .slice(0, 2)
    .map(part => part.charAt(0).toUpperCase())
    .join('');
};

export const ApplicationTopBar: React.FC<{
  user?: any;
  onLogout: () => void;
  headerContent?: React.ReactNode;
}> = ({ user, onLogout, headerContent }) => (
  <div className="flex h-16 w-full items-center gap-4 px-4 sm:px-6">
    <a
      href="/forecast"
      className="group flex shrink-0 items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
      aria-label="Forecast Alchemy home"
    >
      <img src="/forecast_alchemy_logo.svg" alt="" className="h-8 w-8" />
      <div className="hidden leading-none sm:block">
        <p className="text-[15px] font-semibold tracking-[-0.02em] text-slate-950">Forecast Alchemy</p>
        <p className="mt-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">Planning workspace</p>
      </div>
    </a>

    <div className="ml-auto flex min-w-0 items-center gap-2">
      {headerContent}
      {user && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              className="h-10 max-w-[220px] gap-2 rounded-lg px-2 text-slate-700 hover:bg-slate-100"
              aria-label="Open account menu"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-xs font-semibold text-white">
                {getInitials(user)}
              </span>
              <span className="hidden min-w-0 text-left md:block">
                <span className="block truncate text-sm font-medium leading-4 text-slate-900">{getDisplayName(user)}</span>
                <span className="block truncate text-[11px] font-normal leading-4 text-slate-500">
                  {user?.is_super_admin ? 'Platform administrator' : 'Forecast workspace'}
                </span>
              </span>
              <ChevronDown className="hidden h-3.5 w-3.5 text-slate-400 md:block" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64 p-2">
            <DropdownMenuLabel className="px-2 py-2 font-normal">
              <span className="block truncate text-sm font-medium text-slate-900">{getDisplayName(user)}</span>
              <span className="mt-0.5 block truncate text-xs text-slate-500">{user?.email || user?.username}</span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onLogout} className="h-9 text-slate-700">
              <LogOut className="mr-2 h-4 w-4" />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {!user && (
        <Button variant="ghost" onClick={onLogout} className="gap-2 text-slate-600">
          <UserRound className="h-4 w-4" />
          Sign out
        </Button>
      )}
    </div>
  </div>
);

export const ApplicationShell: React.FC<ApplicationShellProps> = ({
  user,
  onLogout,
  headerContent,
  navigation,
  children,
  mainClassName,
}) => (
  <div className="flex h-svh min-h-0 flex-col bg-slate-50 text-slate-950">
    <a
      href="#application-main"
      className="fixed left-4 top-2 z-[100] -translate-y-16 rounded-md bg-slate-950 px-3 py-2 text-sm font-medium text-white transition-transform focus:translate-y-0"
    >
      Skip to content
    </a>
    <header className="relative z-30 shrink-0 border-b border-slate-200/90 bg-white/95 backdrop-blur">
      <ApplicationTopBar user={user} onLogout={onLogout} headerContent={headerContent} />
    </header>
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      {navigation}
      <main
        id="application-main"
        className={cn('min-w-0 flex-1 overflow-y-auto bg-slate-50', mainClassName)}
      >
        {children}
      </main>
    </div>
  </div>
);
