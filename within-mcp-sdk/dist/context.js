import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
const storage = new AsyncLocalStorage();
export function getWithinContext() {
    return storage.getStore() ?? { anonymousId: randomUUID() };
}
export function runWithWithinContext(context, fn) {
    const next = {
        anonymousId: context.anonymousId ?? randomUUID(),
        ...context,
    };
    return storage.run(next, fn);
}
