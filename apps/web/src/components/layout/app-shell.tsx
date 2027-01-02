import { ContentIsland, SidebarDrawer, SidebarProvider, ThemeToggle } from '@nocoo/basalt';
import { AppHeader, AppHeaderMenuButton, ProjectLinks } from '@nocoo/basalt/components/app-header';
import {
  AppMain,
  AppShell as BasaltAppShell,
  AppSkipLink,
} from '@nocoo/basalt/components/app-shell';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';

import { Sidebar } from './sidebar';

interface AppShellProps {
  children: React.ReactNode;
  breadcrumbs?: { label: string; href?: string }[];
  wallMode?: boolean;
}

const MOBILE_NAV_ID = 'fundly-mobile-nav';

function AppShellInner({ children, breadcrumbs = [], wallMode = false }: AppShellProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const { pathname } = useLocation();

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  // The last crumb is the current page title in AppHeader
  const fullCrumbs = [{ label: '首页', href: '/' }, ...breadcrumbs];
  const currentTitle = fullCrumbs.length > 1 ? fullCrumbs[fullCrumbs.length - 1]?.label : undefined;
  const ancestorCrumbs =
    fullCrumbs.length > 1
      ? fullCrumbs.slice(0, -1).map((c) => ({ label: c.label, href: c.href }))
      : [];

  return (
    <SidebarProvider collapsed={collapsed} onCollapsedChange={setCollapsed}>
      <BasaltAppShell>
        <AppSkipLink>跳至主内容</AppSkipLink>
        {!wallMode ? (
          <div className="hidden md:flex">
            <Sidebar />
          </div>
        ) : null}

        {!wallMode ? (
          <SidebarDrawer
            open={mobileOpen}
            onOpenChange={setMobileOpen}
            id={MOBILE_NAV_ID}
            returnFocusRef={menuButtonRef}
            title="导航菜单"
          >
            <Sidebar mobile onNavigate={() => setMobileOpen(false)} />
          </SidebarDrawer>
        ) : null}

        <AppMain>
          {!wallMode ? (
            <AppHeader
              leading={
                <AppHeaderMenuButton
                  ref={menuButtonRef}
                  className="md:hidden"
                  label="打开导航菜单"
                  aria-haspopup="dialog"
                  aria-expanded={mobileOpen}
                  aria-controls={mobileOpen ? MOBILE_NAV_ID : undefined}
                  onClick={() => setMobileOpen(true)}
                />
              }
              breadcrumbs={ancestorCrumbs}
              breadcrumbsLabel="面包屑导航"
              title={currentTitle}
              titleAs="span"
              actions={
                <>
                  <ProjectLinks
                    github="nocoo/fundly"
                    hexly="fundly"
                    name="Fundly"
                    githubLabel="GitHub 仓库"
                    hexlyLabel="hexly.ai 上的 Fundly"
                    newTabLabel="(在新标签页打开)"
                  />
                  <ThemeToggle
                    aria-label="切换主题"
                    labels={{
                      light: '切换为浅色主题',
                      dark: '切换为深色主题',
                      system: '跟随系统主题',
                    }}
                  />
                </>
              }
            />
          ) : null}

          <ContentIsland mobileSurface={wallMode ? 'edge-to-edge' : 'inset'}>
            {children}
          </ContentIsland>
        </AppMain>
      </BasaltAppShell>
    </SidebarProvider>
  );
}

export function AppShell({ children, breadcrumbs = [], wallMode = false }: AppShellProps) {
  return (
    <AppShellInner breadcrumbs={breadcrumbs} wallMode={wallMode}>
      {children}
    </AppShellInner>
  );
}
