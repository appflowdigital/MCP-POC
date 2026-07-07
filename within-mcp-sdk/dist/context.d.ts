import type { WithinRuntimeContext } from './types.js';
export declare function getWithinContext(): WithinRuntimeContext;
export declare function runWithWithinContext<T>(context: WithinRuntimeContext, fn: () => T): T;
