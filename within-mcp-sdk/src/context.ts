import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { WithinRuntimeContext } from './types.js';

const storage = new AsyncLocalStorage<WithinRuntimeContext>();

export function getWithinContext(): WithinRuntimeContext {
  return storage.getStore() ?? { anonymousId: randomUUID() };
}

export function runWithWithinContext<T>(
  context: WithinRuntimeContext,
  fn: () => T,
): T {
  const next: WithinRuntimeContext = {
    anonymousId: context.anonymousId ?? randomUUID(),
    ...context,
  };
  return storage.run(next, fn);
}
