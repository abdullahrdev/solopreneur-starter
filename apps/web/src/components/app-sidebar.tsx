'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type LucideIcon, Menu, PanelLeftClose, PanelLeft } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';

export type AppSidebarItem = {
  id: string;
  label: string;
  icon: LucideIcon;
  href?: string;
  active?: boolean;
  onSelect?: () => void;
};

type AppSidebarProps = {
  title: string;
  items: AppSidebarItem[];
  footerItems?: AppSidebarItem[];
  storageKey?: string;
};

function isItemActive(item: AppSidebarItem, pathname: string) {
  if (typeof item.active === 'boolean') return item.active;
  if (!item.href) return false;
  if (item.href === '/') return pathname === '/';
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

function SidebarNav({
  items,
  collapsed,
  pathname,
  onNavigate,
}: {
  items: AppSidebarItem[];
  collapsed: boolean;
  pathname: string;
  onNavigate?: () => void;
}) {
  return (
    <nav className="flex flex-col gap-1">
      {items.map((item) => {
        const active = isItemActive(item, pathname);
        const Icon = item.icon;
        const className = cn(
          'flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors',
          collapsed && 'justify-center px-2',
          active
            ? 'bg-muted font-semibold text-foreground'
            : 'font-normal text-muted-foreground hover:bg-muted/60 hover:text-foreground',
        );

        const content = (
          <>
            <Icon className="size-4 shrink-0" aria-hidden />
            <span className={cn(collapsed && 'sr-only')}>{item.label}</span>
          </>
        );

        if (item.href) {
          return (
            <Link
              key={item.id}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              title={collapsed ? item.label : undefined}
              className={className}
              onClick={onNavigate}
            >
              {content}
            </Link>
          );
        }

        return (
          <button
            key={item.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            title={collapsed ? item.label : undefined}
            className={cn(className, 'w-full text-left')}
            onClick={() => {
              item.onSelect?.();
              onNavigate?.();
            }}
          >
            {content}
          </button>
        );
      })}
    </nav>
  );
}

function SidebarPanel({
  title,
  items,
  footerItems,
  collapsed,
  pathname,
  onToggle,
  onNavigate,
  showHeader = true,
  showToggle,
}: {
  title: string;
  items: AppSidebarItem[];
  footerItems?: AppSidebarItem[];
  collapsed: boolean;
  pathname: string;
  onToggle?: () => void;
  onNavigate?: () => void;
  showHeader?: boolean;
  showToggle?: boolean;
}) {
  return (
    <div className="flex h-full flex-col gap-4">
      {showHeader ? (
        <div
          className={cn(
            'flex items-center gap-2',
            collapsed ? 'justify-center' : 'justify-between',
          )}
        >
          <p
            className={cn(
              'truncate text-sm font-semibold tracking-tight',
              collapsed && 'sr-only',
            )}
          >
            {title}
          </p>
          {showToggle && onToggle ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 w-8 shrink-0 p-0"
              onClick={onToggle}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {collapsed ? (
                <PanelLeft className="size-4" />
              ) : (
                <PanelLeftClose className="size-4" />
              )}
            </Button>
          ) : null}
        </div>
      ) : null}

      <SidebarNav
        items={items}
        collapsed={collapsed}
        pathname={pathname}
        onNavigate={onNavigate}
      />

      {footerItems && footerItems.length > 0 ? (
        <div className="mt-auto border-t pt-4">
          <SidebarNav
            items={footerItems}
            collapsed={collapsed}
            pathname={pathname}
            onNavigate={onNavigate}
          />
        </div>
      ) : null}
    </div>
  );
}

export function AppSidebar({
  title,
  items,
  footerItems,
  storageKey = 'app-sidebar-collapsed',
}: AppSidebarProps) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [hydrated, setHydrated] = React.useState(false);

  React.useEffect(() => {
    setHydrated(true);
    try {
      const stored = window.localStorage.getItem(storageKey);
      if (stored === '1') setCollapsed(true);
    } catch {
      // ignore storage failures
    }
  }, [storageKey]);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(storageKey, next ? '1' : '0');
      } catch {
        // ignore storage failures
      }
      return next;
    });
  }

  return (
    <>
      <div className="flex items-center gap-2 border-b px-4 py-3 md:hidden">
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 w-8 p-0"
              aria-label="Open navigation"
            >
              <Menu className="size-4" />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="p-4">
            <SheetHeader>
              <SheetTitle>{title}</SheetTitle>
            </SheetHeader>
            <SidebarPanel
              title={title}
              items={items}
              footerItems={footerItems}
              collapsed={false}
              pathname={pathname}
              onNavigate={() => setMobileOpen(false)}
              showHeader={false}
            />
          </SheetContent>
        </Sheet>
        <p className="text-sm font-semibold">{title}</p>
      </div>

      <aside
        className={cn(
          'hidden shrink-0 border-r bg-background transition-[width] duration-200 md:block',
          hydrated && collapsed ? 'w-16' : 'w-56',
        )}
      >
        <div className="sticky top-0 h-[calc(100vh-3.25rem)] p-3">
          <SidebarPanel
            title={title}
            items={items}
            footerItems={footerItems}
            collapsed={hydrated ? collapsed : false}
            pathname={pathname}
            onToggle={toggleCollapsed}
            showToggle
          />
        </div>
      </aside>
    </>
  );
}

export function AppShell({
  sidebar,
  children,
  contentClassName,
}: {
  sidebar: React.ReactNode;
  children: React.ReactNode;
  contentClassName?: string;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      {sidebar}
      <div className={cn('min-w-0 flex-1 p-4 md:p-6', contentClassName)}>
        {children}
      </div>
    </div>
  );
}
