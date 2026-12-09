import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

interface PageLoadEntry {
  loading: boolean;
  message?: string;
  detail?: string;
}

interface PageLoadContextValue {
  setPageLoadEntry: (id: symbol, entry: PageLoadEntry | null) => void;
}

const PageLoadContext = createContext<PageLoadContextValue | null>(null);

export const usePageLoadState = (loading: boolean, message?: string, detail?: string) => {
  const context = useContext(PageLoadContext);
  const idRef = useRef<symbol | null>(null);
  if (!idRef.current) {
    idRef.current = Symbol('page-load-entry');
  }

  useLayoutEffect(() => {
    if (!context || !loading) return undefined;
    context.setPageLoadEntry(idRef.current!, { loading: true, message, detail });
    return () => context.setPageLoadEntry(idRef.current!, null);
  }, [context, detail, loading, message]);
};

export const PageLoadGate: React.FC<{
  children: React.ReactNode;
  routeKey: string;
}> = ({ children, routeKey }) => <PageLoadBoundary key={routeKey}>{children}</PageLoadBoundary>;

const PageLoadBoundary: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [entries, setEntries] = useState<Map<symbol, PageLoadEntry>>(() => new Map());
  const [showProgress, setShowProgress] = useState(false);

  const setPageLoadEntry = useCallback((id: symbol, entry: PageLoadEntry | null) => {
    setEntries(current => {
      const next = new Map(current);
      if (!entry) {
        next.delete(id);
      } else {
        next.set(id, entry);
      }
      return next;
    });
  }, []);

  const loadingEntries = useMemo(
    () => Array.from(entries.values()).filter(entry => entry.loading),
    [entries]
  );
  const primaryEntry = loadingEntries[loadingEntries.length - 1];
  const isLoading = loadingEntries.length > 0;
  const contextValue = useMemo(() => ({ setPageLoadEntry }), [setPageLoadEntry]);

  useEffect(() => {
    if (!isLoading) {
      setShowProgress(false);
      return;
    }

    const timer = window.setTimeout(() => {
      setShowProgress(true);
    }, 600);

    return () => window.clearTimeout(timer);
  }, [isLoading]);

  return (
    <PageLoadContext.Provider value={contextValue}>
      <div className="relative min-h-[22rem]">
        {isLoading && showProgress && (
          <div role="status" className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden bg-blue-100 dark:bg-blue-950">
            <span className="sr-only">{primaryEntry?.message || 'Loading page data'} {primaryEntry?.detail}</span>
            <span aria-hidden="true" className="portal-load-indicator block h-full w-1/3 rounded-full bg-blue-600 dark:bg-blue-400" />
          </div>
        )}
        {children}
      </div>
    </PageLoadContext.Provider>
  );
};
