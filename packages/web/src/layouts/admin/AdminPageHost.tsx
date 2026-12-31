import {
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Activity } from 'react';
import { PageRouteProvider, usePageLocation, type Location, type PageRouteSnapshot } from '@/lib/page-route-context';
import { ListPageStateProvider } from '@/lib/list-page-state';
import { createRouteIndex } from '@/lib/route-index';
import type { Menu } from '@zenith/shared/identity';
import type { RouteAnimation } from '@/hooks/usePreferences';
import { useMenuPaths } from '@/hooks/queries/menus';
import { flattenMenus, isKnownMenuRoute } from '@/lib/menu-routes';
import { loadPageRegistry, readPageRegistry } from '@/lib/shell-prefetch';
import { attemptChunkReload } from '@/lib/chunk-reload';
import PageLoading from '@/components/PageLoading';
import FullPageRetry from '@/components/FullPageRetry';
import RouteSuspense from '@/layouts/RouteSuspense';
import RouteViewTransition from '@/layouts/RouteViewTransition';

const NotFoundPage = lazy(() => import('@/pages/not-found/NotFoundPage'));
const ForbiddenPage = lazy(() => import('@/pages/forbidden/ForbiddenPage'));
const EmbedPage = lazy(() => import('@/pages/embed/EmbedPage'));

const MAX_CACHE = 10;

function NotFoundOrForbidden() {
  const location = usePageLocation();
  const allPathsQuery = useMenuPaths();
  if (allPathsQuery.isPending) return <PageLoading />;
  if (allPathsQuery.isError) {
    return (
      <FullPageRetry
        title="页面目录加载失败"
        description="刷新目录后可重新判断此地址的访问状态。"
        error={allPathsQuery.error}
        retrying={allPathsQuery.isFetching}
        onRetry={() => void allPathsQuery.refetch()}
      />
    );
  }
  return isKnownMenuRoute(location.pathname, allPathsQuery.data) ? <ForbiddenPage /> : <NotFoundPage />;
}

function flattenEmbedMenus(menus: Menu[]): Menu[] {
  const result: Menu[] = [];
  for (const m of menus) {
    if (m.isExternal && m.embed && m.path) result.push(m);
    if (m.children?.length) result.push(...flattenEmbedMenus(m.children));
  }
  return result;
}

function loginVisibleRoutes(menus: Menu[]): Menu[] {
  const routes = flattenMenus(menus);
  const knownPaths = new Set(routes.map((route) => route.path));
  const extra: Menu[] = [
    {
      id: -13020,
      parentId: 13000,
      title: '我的应用',
      name: 'OpenMyApps',
      path: '/open-platform/my-apps',
      component: 'open-platform/my-apps/MyAppsPage',
      type: 'menu' as const,
      sort: 2,
      status: 'enabled' as const,
      visible: true,
      createdAt: '',
      updatedAt: '',
    },
    {
      id: -13090,
      parentId: 13000,
      title: 'API 调试台',
      name: 'OpenApiDebug',
      path: '/open-platform/debug',
      component: 'open-platform/debug/ApiDebugConsolePage',
      type: 'menu' as const,
      sort: 9,
      status: 'enabled' as const,
      visible: true,
      createdAt: '',
      updatedAt: '',
    },
  ].filter((route) => !knownPaths.has(route.path));
  return [...routes, ...extra];
}

interface ResolvedPage {
  params: Record<string, string>;
  render: () => ReactNode;
}

type PageResolution =
  | { kind: 'page'; page: ResolvedPage }
  | { kind: 'notFound' }
  | { kind: 'loading' }
  | { kind: 'registryError' };

interface CacheEntry {
  element: ReactElement | null;
  location: Location;
  version: number;
}

function pageScore(pattern: string): number {
  return pattern.split('/').reduce((score, segment) => {
    if (!segment) return score;
    if (segment === '*' || segment === '**' || segment.startsWith(':')) return score;
    return score + 1;
  }, 0);
}

export interface AdminPageHostProps {
  /** 当前是否处于服务端菜单驱动的动态路由；固定壳层路由激活时仅保留隐藏的保活页面。 */
  active: boolean;
  menus: Menu[];
  cacheEnabled: boolean;
  keepAlivePaths: ReadonlySet<string>;
  openPaths: ReadonlySet<string>;
  refreshVersion: Record<string, number>;
  animation?: RouteAnimation;
}

export default function AdminPageHost({
  active,
  menus,
  cacheEnabled,
  keepAlivePaths,
  openPaths,
  refreshVersion,
  animation,
}: Readonly<AdminPageHostProps>) {
  const location = usePageLocation();
  const pathname = location.pathname;
  const [registry, setRegistry] = useState(readPageRegistry);
  const [registryError, setRegistryError] = useState<Error>();

  const startRegistry = useCallback(() => {
    setRegistryError(undefined);
    void loadPageRegistry().then(setRegistry, (error) => {
      if (attemptChunkReload(error)) return;
      setRegistryError(error instanceof Error ? error : new Error(String(error)));
    });
  }, []);

  useEffect(() => {
    if (active && !registry) startRegistry();
  }, [active, registry, startRegistry]);

  const dynamicRoutes = useMemo(() => loginVisibleRoutes(menus), [menus]);
  const embedRoutes = useMemo(() => flattenEmbedMenus(menus), [menus]);
  const routeCandidates = useMemo(() => {
    if (!registry) return [];
    return dynamicRoutes
      .flatMap((menu) => {
        if (!menu.path) return [];
        return [
          {
            path: menu.path,
            componentName: menu.component,
            score: pageScore(menu.path),
            Component: registry.lazyPageComponent(menu.component),
          },
        ];
      })
      .sort((a, b) => b.score - a.score);
  }, [dynamicRoutes, registry]);
  const routeIndex = useMemo(() => createRouteIndex(routeCandidates), [routeCandidates]);

  const resolution = useMemo<PageResolution>(() => {
    if (!active) return { kind: 'notFound' };
    const embed = embedRoutes.find((menu) => pathname === `/embed/${menu.id}`);
    if (embed) {
      return {
        kind: 'page',
        page: { params: {}, render: () => <EmbedPage src={embed.path!} title={embed.title} /> },
      };
    }
    if (!registry) {
      return registryError ? { kind: 'registryError' } : { kind: 'loading' };
    }

    for (const { route: candidate, params } of routeIndex.match(pathname)) {
      if (!candidate.Component) {
        console.warn(`[Router] Component not found for path: ${candidate.path} -> ${candidate.componentName}`);
        continue;
      }
      const Page = candidate.Component;
      return { kind: 'page', page: { params, render: () => <Page /> } };
    }
    return { kind: 'notFound' };
  }, [active, embedRoutes, pathname, registry, registryError, routeIndex]);

  const [committedCache, setCommittedCache] = useState(() => new Map<string, CacheEntry>());
  const scrollPositions = useRef(new Map<string, number>());
  const prevPathRef = useRef<string | null>(null);
  const currentVersion = refreshVersion[pathname] ?? 0;
  const isCacheable = active && cacheEnabled && resolution.kind === 'page' && keepAlivePaths.has(pathname);

  const createElement = useCallback((page: ResolvedPage, path: string, snapshotLocation: Location): ReactElement => {
    const snapshot: PageRouteSnapshot = {
      pathname: path,
      params: page.params,
      location: snapshotLocation,
    };
    return (
      <PageRouteProvider snapshot={snapshot}>
        <ListPageStateProvider>
          <RouteSuspense>{page.render()}</RouteSuspense>
        </ListPageStateProvider>
      </PageRouteProvider>
    );
  }, []);

  const cache = useMemo(() => {
    const next = new Map(committedCache);
    for (const key of next.keys()) {
      if (!cacheEnabled || !keepAlivePaths.has(key) || (key !== pathname && !openPaths.has(key))) next.delete(key);
    }
    if (active) {
      const existing = next.get(pathname);
      next.delete(pathname);
      if (isCacheable && resolution.kind === 'page') {
        next.set(
          pathname,
          existing && existing.version === currentVersion && existing.location === location
            ? existing
            : { element: createElement(resolution.page, pathname, location), location, version: currentVersion },
        );
      }
    }
    while (next.size > MAX_CACHE) {
      const oldest = next.keys().next();
      if (oldest.done) break;
      next.delete(oldest.value);
    }
    const previous = [...committedCache.keys()];
    if (
      next.size === previous.length &&
      [...next].every(([key, value], index) => key === previous[index] && committedCache.get(key) === value)
    ) {
      return committedCache;
    }
    return next;
  }, [
    active,
    cacheEnabled,
    committedCache,
    createElement,
    currentVersion,
    isCacheable,
    keepAlivePaths,
    location,
    openPaths,
    pathname,
    resolution,
  ]);

  useLayoutEffect(() => setCommittedCache(cache), [cache]);

  useLayoutEffect(() => {
    const container = document.querySelector<HTMLElement>('.admin-content');
    const prev = prevPathRef.current;
    if (container && prev && prev !== pathname && openPaths.has(prev))
      scrollPositions.current.set(prev, container.scrollTop);
    if (container && prev !== pathname) container.scrollTop = scrollPositions.current.get(pathname) ?? 0;
    for (const key of scrollPositions.current.keys())
      if (key !== pathname && !openPaths.has(key)) scrollPositions.current.delete(key);
    prevPathRef.current = pathname;
  }, [pathname, openPaths]);

  const currentContent = useMemo<ReactNode>(() => {
    if (resolution.kind === 'page') {
      return createElement(resolution.page, pathname, location);
    }
    if (resolution.kind === 'loading') {
      return <PageLoading inline />;
    }
    if (resolution.kind === 'registryError') {
      return (
        <FullPageRetry
          title="页面组件加载失败"
          description="请重试加载页面组件。"
          error={registryError}
          onRetry={startRegistry}
        />
      );
    }
    return (
      <RouteSuspense>
        <NotFoundOrForbidden />
      </RouteSuspense>
    );
  }, [resolution, pathname, location, createElement, registryError, startRegistry]);

  return (
    <>
      {[...cache.entries()].map(([path, entry]) => (
        <Activity key={`${path}:${entry.version}`} mode={active && path === pathname ? 'visible' : 'hidden'}>
          <RouteViewTransition animation={animation}>
            <div style={{ height: '100%' }}>{entry.element}</div>
          </RouteViewTransition>
        </Activity>
      ))}
      {active && !isCacheable && (
        <RouteViewTransition key={`${pathname}:${currentVersion}`} animation={animation}>
          <div style={{ height: '100%' }}>{currentContent}</div>
        </RouteViewTransition>
      )}
    </>
  );
}
