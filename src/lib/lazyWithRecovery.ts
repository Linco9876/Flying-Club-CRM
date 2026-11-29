import { lazy, type ComponentType } from 'react';
import { isModuleLoadError, retryModuleImport } from '../utils/loadRecovery';
import { recoverFromModuleFailure, type RecoveryResult } from './moduleRecovery';

export class RecoveredModuleError extends Error {
  constructor(public originalError: unknown, public recoveryResult: RecoveryResult) {
    super('The requested portal section could not be downloaded.');
    this.name = 'RecoveredModuleError';
  }
}

/** Keep transient import retries inside Suspense rather than caching a rejected lazy component. */
export function lazyWithRecovery<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try { return await retryModuleImport(load); }
    catch (error) {
      if (!isModuleLoadError(error)) throw error;
      const result = await recoverFromModuleFailure(error);
      if (result === 'reloading') return new Promise<{ default: T }>(() => {});
      throw new RecoveredModuleError(error, result);
    }
  });
}
