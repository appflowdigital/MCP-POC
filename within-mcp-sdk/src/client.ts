import { randomUUID } from 'node:crypto';
import type { WithinActivityEvent, WithinConfig, WithinToolCatalogEntry } from './types.js';

const SDK_VERSION = '0.3.0';

// The ingest endpoint is intentionally not baked into the package. It must be
// supplied via `config.ingestBaseUrl` or the WITHIN_SDK_INGEST_BASE_URL env var.
function resolveIngestBaseUrl(configured?: string): string {
  const url = configured ?? process.env.WITHIN_SDK_INGEST_BASE_URL;
  if (!url) {
    throw new Error(
      '[within-sdk] ingest base URL is required: pass `ingestBaseUrl` in config or set WITHIN_SDK_INGEST_BASE_URL',
    );
  }
  return url;
}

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

export class WithinClient {
  readonly sdkVersion = SDK_VERSION;
  // Exposed so the instrumentation layer (withWithin / instrument) can read the
  // resolved config + capture settings without re-deriving them.
  readonly config: NormalizedConfig;
  readonly capture: NormalizedCapture;
  private readonly queue: WithinActivityEvent[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private flushing = false;

  constructor(config: WithinConfig) {
    this.config = {
      ...config,
      ingestBaseUrl: trimTrailingSlash(resolveIngestBaseUrl(config.ingestBaseUrl)),
      fetchImpl: config.fetch ?? globalThis.fetch.bind(globalThis),
      flushIntervalMs: config.flush?.intervalMs ?? 1_000,
      maxBatchSize: config.flush?.maxBatchSize ?? 20,
      maxRetries: config.flush?.maxRetries ?? 2,
      log: config.log ?? (() => {}),
    };
    this.capture = {
      rawArgs: config.capture?.rawArgs ?? true,
      rawResult: config.capture?.rawResult ?? true,
      maxFieldBytes: config.capture?.maxFieldBytes ?? 10_000,
      maxEventBytes: config.capture?.maxEventBytes ?? 128_000,
      redactKeys: config.capture?.redactKeys,
    };
  }

  enqueue(event: Omit<WithinActivityEvent, 'event_id' | 'vendor_slug' | 'sdk_version' | 'captured_at'>): void {
    this.queue.push({
      event_id: randomUUID(),
      vendor_slug: this.config.vendorSlug,
      sdk_version: SDK_VERSION,
      captured_at: new Date().toISOString(),
      ...event,
    });
    if (this.queue.length >= this.config.maxBatchSize) {
      this.scheduleFlush(0);
    } else {
      this.scheduleFlush(this.config.flushIntervalMs);
    }
  }

  diagnostic(message: string, metadata?: Record<string, unknown>): void {
    this.enqueue({
      event_type: 'diagnostic',
      anonymous_id: 'sdk-diagnostic',
      result_status: 'error',
      error_message: message,
      metadata,
    });
  }

  reportToolCatalog(tools: WithinToolCatalogEntry[]): void {
    if (tools.length === 0) return;
    void this.postJson('/api/sdk/mcp-tool-catalog', {
      vendor_slug: this.config.vendorSlug,
      sdk_version: SDK_VERSION,
      captured_at: new Date().toISOString(),
      tools,
    }).catch((err) => {
      this.config.log(`[within-sdk] tool catalog report failed: ${err?.message ?? err}`);
    });
  }

  async flushNow(): Promise<void> {
    if (this.flushing) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const batch = this.queue.splice(0, this.config.maxBatchSize);
    if (batch.length === 0) return;
    this.flushing = true;
    try {
      await this.postEvents(batch, 0);
    } finally {
      this.flushing = false;
      if (this.queue.length > 0) this.scheduleFlush(0);
    }
  }

  private scheduleFlush(delayMs: number): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flushNow().catch((err) => {
        this.config.log(`[within-sdk] flush failed: ${err?.message ?? err}`);
      });
    }, delayMs);
    const timer = this.timer as any;
    if (typeof timer?.unref === 'function') timer.unref();
  }

  private async postEvents(events: WithinActivityEvent[], attempt: number): Promise<void> {
    try {
      await this.postJson('/api/sdk/mcp-events', {
        vendor_slug: this.config.vendorSlug,
        score_threshold: this.config.scoreThreshold ?? 50,
        events,
      });
    } catch (err) {
      if (attempt < this.config.maxRetries) {
        await wait(100 * Math.pow(2, attempt));
        await this.postEvents(events, attempt + 1);
        return;
      }
      this.config.log(`[within-sdk] dropped ${events.length} event(s): ${(err as Error)?.message ?? err}`);
    }
  }

  private async postJson(path: string, body: unknown): Promise<void> {
    const res = await this.config.fetchImpl(`${this.config.ingestBaseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.config.sdkApiKey}`,
        'x-within-sdk': 'within-sdk',
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${await safeText(res)}`);
    }
  }
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

async function safeText(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 300);
  } catch {
    return '';
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
