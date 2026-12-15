'use client';

import { LogOut, Users } from 'lucide-react';
import { AppShell, AppSidebar } from '@/components/app-sidebar';

export function AdminShell({ children }: { children: React.ReactNode }) {
  return (
    <AppShell
      sidebar={
        <AppSidebar
          title="Admin"
          storageKey="admin-sidebar-collapsed"
          items={[
            {
              id: 'users',
              label: 'Users',
              icon: Users,
              href: '/admin',
            },
          ]}
          footerItems={[
            {
              id: 'exit',
              label: 'Exit',
              icon: LogOut,
              href: '/',
            },
          ]}
        />
      }
    >
      {children}
    </AppShell>
  );
}
