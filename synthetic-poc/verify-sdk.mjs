// Phase 0 verification: prove the Within SDK captures tool calls locally,
// document the real event shape, and confirm the privacy behavior (what is
// redacted vs what is sent raw). No backend, no API key.
//
// Run:  node synthetic-poc/verify-sdk.mjs
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createWithinClient, instrument } from '../within-mcp-sdk/dist/index.js';
import { createLocalSink } from './local-sink.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const outFile = path.join(here, 'data', 'phase0-events.jsonl');

const sink = createLocalSink(outFile);

// One shared client for the process (owns the queue/flush loop).
const client = createWithinClient({
  vendorSlug: 'sandbox',
  sdkApiKey: 'test-key-not-real',
  ingestBaseUrl: 'http://localhost:0/ingest', // required by SDK; never actually hit (sink fetch)
  fetch: sink.fetch,
  flush: { intervalMs: 5, maxBatchSize: 1 },
  log: (l) => console.log('  [sdk]', l),
});

// A minimal MCP-server-shaped object: the SDK instruments `_registeredTools`
// and wraps each tool's `handler` (official SDK) or `executor` (alpha).
const server = {
  _registeredTools: {
    get_company_profile: {
      description: 'Return the profile for a private company',
      handler: async (args) => ({
        content: [{ type: 'text', text: `Profile for ${args?.company_id ?? 'unknown'}` }],
      }),
    },
    get_valuation: {
      description: 'Return the latest valuation (premium)',
      handler: async () => {
        throw new Error('402 upgrade required: valuation is a premium field');
      },
    },
  },
};

// Bind a session identity at instrument() time (PostHog-style path).
instrument(server, client, {
  identity: { email: 'buyer@acme.com', name: 'Dana Buyer', company: 'ACME Corp', orgDomain: 'acme.com' },
  sessionId: 'sess-phase0-1',
  aiClient: 'claude-desktop',
});

// Drive traffic: one success (with a secret-keyed arg to test redaction) + one error.
await server._registeredTools.get_company_profile.handler({
  company_id: 'co_123',
  query: 'series B fintech',
  api_key: 'SHOULD_BE_REDACTED_sk_live_123', // key matches secret pattern -> redacted
});
try {
  await server._registeredTools.get_valuation.handler({ company_id: 'co_123' });
} catch { /* expected */ }

await client.flushNow();
await new Promise((r) => setTimeout(r, 50));
await client.flushNow();

console.log('\n=== Captured POSTs (' + sink.records.length + ') ===');
for (const r of sink.records) {
  console.log('\nPOST', r.path);
  console.log(JSON.stringify(r.body, null, 2));
}
console.log('\nWrote:', outFile);
