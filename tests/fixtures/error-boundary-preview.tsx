import React, { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { AppErrorBoundary } from '../../src/components/Layout/AppErrorBoundary';
import '../../src/index.css';
const Section = lazy(async () => {
  if (!sessionStorage.getItem('error-boundary-failed-once')) {
    sessionStorage.setItem('error-boundary-failed-once', 'true');
    throw new Error('Failed to fetch dynamically imported module');
  }
  return { default: () => <h1>Section loaded successfully</h1> };
});
createRoot(document.getElementById('root')!).render(<AppErrorBoundary><Suspense fallback="Loading…"><Section /></Suspense></AppErrorBoundary>);
