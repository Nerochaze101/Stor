import { useCallback, useEffect, useState } from 'react';
import { AdminPage } from './components/AdminPage';
import { OverviewPage } from './components/OverviewPage';
import type { PublicStoreInfo } from './types';

type RoutePath = '/' | '/admin';

function resolveRoute(pathname: string): RoutePath {
  return pathname.startsWith('/admin') ? '/admin' : '/';
}

export default function App() {
  const [route, setRoute] = useState<RoutePath>(() =>
    typeof window !== 'undefined' ? resolveRoute(window.location.pathname) : '/'
  );
  const [token, setToken] = useState<string | null>(null);
  const [publicInfo, setPublicInfo] = useState<PublicStoreInfo | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(true);

  const navigate = useCallback((nextRoute: RoutePath) => {
    if (typeof window !== 'undefined' && window.location.pathname !== nextRoute) {
      window.history.pushState({}, '', nextRoute);
    }
    setRoute(nextRoute);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  const loadPublicInfo = useCallback(async () => {
    setLoadingInfo(true);
    try {
      const res = await fetch('/api/info');
      if (res.ok) {
        const data = (await res.json()) as PublicStoreInfo;
        setPublicInfo(data);
      }
    } catch {
      // Ignore network hiccup on initial info load
    } finally {
      setLoadingInfo(false);
    }
  }, []);

  useEffect(() => {
    loadPublicInfo();
  }, [loadPublicInfo, route]);

  useEffect(() => {
    const onPopState = () => {
      setRoute(resolveRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-4 py-3.5 sm:px-6 lg:px-8">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            AssetVault MCP
          </a>

          <nav className="flex items-center gap-6 text-sm font-medium text-slate-600">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                navigate('/');
              }}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${
                route === '/' ? 'text-slate-900 underline underline-offset-4' : ''
              }`}
            >
              Overview
            </a>
            <a
              href="/admin"
              onClick={(e) => {
                e.preventDefault();
                navigate('/admin');
              }}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${
                route === '/admin' ? 'text-slate-900 underline underline-offset-4' : ''
              }`}
            >
              Admin
            </a>
            <a
              href="#tools"
              onClick={(e) => {
                e.preventDefault();
                navigate('/');
                setTimeout(() => {
                  document.getElementById('tools')?.scrollIntoView({ behavior: 'smooth' });
                }, 50);
              }}
              className="hidden sm:inline-block whitespace-nowrap shrink-0 transition-colors hover:text-slate-900"
            >
              MCP Tools
            </a>
          </nav>

          <div className="shrink-0">
            {route === '/admin' && token ? (
              <button
                type="button"
                onClick={() => setToken(null)}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sign Out
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate('/admin')}
                className="min-h-[40px] rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Admin
              </button>
            )}
          </div>
        </div>
      </header>

      {route === '/admin' ? (
        <AdminPage token={token} onTokenChange={setToken} />
      ) : (
        <OverviewPage
          info={publicInfo}
          loading={loadingInfo}
          onNavigateAdmin={() => navigate('/admin')}
        />
      )}
    </div>
  );
}
