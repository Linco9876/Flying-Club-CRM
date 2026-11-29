import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { isModuleLoadError } from '../../utils/loadRecovery';
import { manuallyReloadPortal, recoverFromModuleFailure, type RecoveryResult } from '../../lib/moduleRecovery';
import { RecoveredModuleError } from '../../lib/lazyWithRecovery';

interface AppErrorBoundaryState {
  hasError: boolean;
  error?: Error;
  recovering?: boolean;
  result?: RecoveryResult;
}

export class AppErrorBoundary extends React.Component<React.PropsWithChildren, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { hasError: false };
  private mounted = false;
  componentDidMount() { this.mounted = true; }
  componentWillUnmount() { this.mounted = false; }
  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { hasError: true, error, recovering: !(error instanceof RecoveredModuleError) && isModuleLoadError(error), result: error instanceof RecoveredModuleError ? error.recoveryResult : undefined };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('App module crashed:', error, info);
    if (!(error instanceof RecoveredModuleError) && isModuleLoadError(error)) {
      void recoverFromModuleFailure(error).then(result => {
        if (this.mounted) this.setState({ result, recovering: result === 'reloading' });
      });
    }
  }
  render() {
    if (!this.state.hasError) return this.props.children;
    const moduleFailure = this.state.error instanceof RecoveredModuleError || isModuleLoadError(this.state.error);
    if (this.state.recovering) return <div className="flex items-center gap-3 p-6 text-sm text-slate-600" role="status"><RefreshCw className="h-5 w-5 animate-spin" />Checking for a portal update…</div>;
    return <div className="p-6"><div className="max-w-2xl rounded-xl border border-amber-200 bg-white p-6 shadow-sm" role="alert">
      <div className="flex items-start gap-3">
        <div className="rounded-full bg-amber-100 p-2"><AlertTriangle className="h-5 w-5 text-amber-700" /></div>
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-semibold text-gray-900">This section could not load</h1>
          <p className="mt-2 text-sm text-gray-600">{this.state.result === 'unsaved'
            ? 'Automatic refresh was paused because you may have unsaved work. Save any open forms before refreshing. Drafts already saved on this device are kept.'
            : this.state.result === 'offline' || !navigator.onLine
              ? 'You appear to be offline. Check your connection, then try again.'
              : this.state.result === 'already-tried'
                ? 'Automatic recovery has already been attempted. We have stopped retrying to avoid a refresh loop.'
                : 'This section could not be loaded. You can try again, or return to another section of the portal.'}</p>
          <button type="button" onClick={() => moduleFailure ? manuallyReloadPortal() : this.setState({ hasError: false, error: undefined, result: undefined, recovering: false })}
            className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
            <RefreshCw className="h-4 w-4" />Try again
          </button>
          {moduleFailure && <p className="mt-2 text-xs text-gray-500">This reloads the portal to download fresh application files.</p>}
        </div>
      </div>
    </div></div>;
  }
}
