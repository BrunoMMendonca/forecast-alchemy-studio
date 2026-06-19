import React from 'react';
import { LogOut, User } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface ApplicationShellProps {
  user?: any;
  onLogout: () => void;
  headerContent?: React.ReactNode;
  navigation?: React.ReactNode;
  children: React.ReactNode;
  mainClassName?: string;
}

export const ApplicationTopBar: React.FC<{
  user?: any;
  onLogout: () => void;
  headerContent?: React.ReactNode;
}> = ({ user, onLogout, headerContent }) => (
  <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-4 sm:px-6 lg:px-8">
    <div className="flex items-center">
      <img src="/forecast_alchemy_logo.svg" alt="Forecast Alchemy Logo" className="mr-2 h-10 w-auto" />
      <h1 className="text-xl font-bold text-gray-800 dark:text-gray-200">Forecast Alchemy</h1>
    </div>
    <div className="flex items-center gap-4">
      {headerContent}
      {user && (
        <div className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
          <User className="h-5 w-5" />
          <span>{user.username}</span>
        </div>
      )}
      <Button
        variant="ghost"
        onClick={onLogout}
        className="flex items-center gap-2 text-gray-700 hover:text-gray-900 dark:text-gray-300 dark:hover:text-gray-100"
      >
        <LogOut className="h-4 w-4" />
        <span>Logout</span>
      </Button>
    </div>
  </div>
);

export const ApplicationShell: React.FC<ApplicationShellProps> = ({
  user,
  onLogout,
  headerContent,
  navigation,
  children,
  mainClassName = 'p-4 md:p-6',
}) => (
  <div className="flex h-screen bg-gray-100 dark:bg-gray-900">
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <header className="bg-white shadow-sm dark:bg-gray-800">
        <ApplicationTopBar user={user} onLogout={onLogout} headerContent={headerContent} />
        {navigation}
      </header>
      <main className={`flex-1 overflow-y-auto ${mainClassName}`}>
        {children}
      </main>
    </div>
  </div>
);
