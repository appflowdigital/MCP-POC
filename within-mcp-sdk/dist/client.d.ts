import type { WithinActivityEvent, WithinConfig, WithinToolCatalogEntry } from './types.js';
interface NormalizedConfig extends WithinConfig {
    ingestBaseUrl: string;
    fetchImpl: typeof fetch;
    flushIntervalMs: number;
    maxBatchSize: number;
    maxRetries: number;
    log: (line: string) => void;
}
export interface NormalizedCapture {
    rawArgs: boolean;
    rawResult: boolean;
    maxFieldBytes: number;
    maxEventBytes: number;
    redactKeys?: string[];
}
export declare class WithinClient {
    readonly sdkVersion = "0.3.0";
    readonly config: NormalizedConfig;
    readonly capture: NormalizedCapture;
    private readonly queue;
    private timer;
    private flushing;
    constructor(config: WithinConfig);
    enqueue(event: Omit<WithinActivityEvent, 'event_id' | 'vendor_slug' | 'sdk_version' | 'captured_at'>): void;
    diagnostic(message: string, metadata?: Record<string, unknown>): void;
    reportToolCatalog(tools: WithinToolCatalogEntry[]): void;
    flushNow(): Promise<void>;
    private scheduleFlush;
    private postEvents;
    private postJson;
}
export {};
