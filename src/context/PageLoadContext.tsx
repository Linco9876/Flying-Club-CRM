import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PortalSectionLoader } from '../components/Layout/PortalSectionLoader';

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
    if (!context) return undefined;
    context.setPageLoadEntry(idRef.current!, { loading, message, detail });
    return () => context.setPageLoadEntry(idRef.current!, null);
  }, [context, detail, loading, message]);
};

export const PageLoadGate: React.FC<{
  children: React.ReactNode;
  routeKey: string;
}> = ({ children, routeKey }) => <PageLoadBoundary key={routeKey}>{children}</PageLoadBoundary>;

const PageLoadBoundary: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [entries, setEntries] = useState<Map<symbol, PageLoadEntry>>(() => new Map());
  const [showOverlay, setShowOverlay] = useState(false);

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
      setShowOverlay(false);
      return;
    }

    const timer = window.setTimeout(() => {
      setShowOverlay(true);
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [isLoading]);

  const overlayVisible = isLoading && showOverlay;

  return (
    <PageLoadContext.Provider value={contextValue}>
      <div className="relative min-h-[22rem]">
        <div className={overlayVisible ? 'invisible' : undefined}>
          {children}
        </div>
        {overlayVisible && (
          <div className="absolute inset-0 z-30 bg-gray-50 dark:bg-[#0f1117]">
            <PortalSectionLoader
              message={primaryEntry?.message || 'Loading this page'}
              detail={primaryEntry?.detail || 'Preparing the latest club information before opening the page...'}
            />
          </div>
        )}
      </div>
    </PageLoadContext.Provider>
  );
};
