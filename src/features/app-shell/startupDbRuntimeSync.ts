import { measurePhase } from '@shared';
// Keeps app-shell startup DB runtime application deterministic across overlapping sync operations.
import type { BrowserDbRuntime, PreparedSqliteSnapshot } from '@db';

import type { StartupFreshnessDecision } from './startupFreshnessService';

export type StartupDbRuntimeSyncResult = 'applied' | 'superseded';

export interface PreparedSnapshotSlot {
  set(next: PreparedSqliteSnapshot): void;
  get(): PreparedSqliteSnapshot | undefined;
  take(): PreparedSqliteSnapshot | undefined;
  dispose(): void;
}

export const createPreparedSnapshotSlot = (signal?: AbortSignal): PreparedSnapshotSlot => {
  let prepared: PreparedSqliteSnapshot | null = null;
  const disposeCurrent = (): void => {
    prepared?.dispose();
    prepared = null;
  };
  signal?.addEventListener('abort', disposeCurrent, { once: true });

  return {
    set(next: PreparedSqliteSnapshot): void {
      disposeCurrent();
      prepared = next;
    },
    get(): PreparedSqliteSnapshot | undefined {
      return prepared ?? undefined;
    },
    take(): PreparedSqliteSnapshot | undefined {
      const current = prepared;
      prepared = null;
      return current ?? undefined;
    },
    dispose(): void {
      signal?.removeEventListener('abort', disposeCurrent);
      disposeCurrent();
    },
  };
};

export const syncDbRuntimeForStartupDecision = async (
  dbRuntime: Pick<BrowserDbRuntime, 'open' | 'close'>,
  decision: StartupFreshnessDecision,
  shouldApply: () => boolean,
  preparedSnapshot?: PreparedSqliteSnapshot,
): Promise<StartupDbRuntimeSyncResult> => {
  if (decision.kind !== 'ready') {
    if (!shouldApply()) {
      return 'superseded';
    }

    dbRuntime.close();
    return 'applied';
  }

  if (!shouldApply()) {
    return 'superseded';
  }

  if (decision.reuseRuntime === true) return 'applied';

  await measurePhase('runtime-open', () =>
    dbRuntime.open(decision.snapshot.dbBytes, {
      canApply: shouldApply,
      ...(preparedSnapshot === undefined ? {} : { preparedSnapshot }),
    }),
  );

  return shouldApply() ? 'applied' : 'superseded';
};
