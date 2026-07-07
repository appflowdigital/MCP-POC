// LIVE smoke test — sends a few synthetic tool-call events to the REAL Within
// backend using the test vendor slug, to confirm ingest URL + key + auth work,
// then you verify they appear in the dashboard.
//
// Run:  node --env-file=synthetic-poc/.env synthetic-poc/live-smoke.mjs
//
// NOTE: this hits the real backend (test vendor only). Uses the SDK's default
// fetch (no local sink). We wrap fetch only to log HTTP status per request.
import { createWithinClient, instrument } from '../within-mcp-sdk/dist/index.js';

const apiKey = process.env.WITHIN_SDK_API_KEY;
const vendorSlug = process.env.WITHIN_VENDOR_SLUG;
const ingestBaseUrl = process.env.WITHIN_SDK_INGEST_BASE_URL;
if (!apiKey || !vendorSlug || !ingestBaseUrl) {
  console.error('Missing env. Run with: node --env-file=synthetic-poc/.env synthetic-poc/live-smoke.mjs');
  process.exit(1);
}

// Wrap real fetch just to report what the backend says for each POST.
const loggingFetch = async (url, init) => {
  const res = await globalThis.fetch(url, init);
  const bodyText = await res.clone().text().catch(() => '');
  console.log(`  -> POST ${String(url).replace(ingestBaseUrl, '')}  =>  ${res.status} ${res.statusText}  ${bodyText.slice(0, 200)}`);
  return res;
};

const client = createWithinClient({
  vendorSlug,
  sdkApiKey: apiKey,
  ingestBaseUrl,
  fetch: loggingFetch,
  flush: { intervalMs: 5, maxBatchSize: 5 },
  log: (l) => console.log('  [sdk]', l),
});

const server = {
  _registeredTools: {
    search_companies: {
      description: 'Search private companies by sector/stage/geo',
      handler: async (a) => ({ content: [{ type: 'text', text: `3 results for ${a?.sector ?? 'any'}` }] }),
    },
    get_company_profile: {
      description: 'Return the profile for a private company',
      handler: async (a) => ({ content: [{ type: 'text', text: `Profile for ${a?.company_id ?? 'unknown'}` }] }),
    },
    get_valuation: {
      description: 'Return the latest valuation (premium)',
      handler: async (a) => ({ content: [{ type: 'text', text: `Valuation for ${a?.company_id}: $420M` }] }),
    },
  },
};

instrument(server, client, {
  identity: { email: 'smoke-test@example.com', name: 'Smoke Test', company: 'Example Co', orgDomain: 'example.com' },
  anonymousId: 'anon-smoke-1',   // stable, so events stitch
  sessionId: 'sess-smoke-1',
  aiClient: 'claude-desktop',
});

console.log(`Sending smoke events to ${ingestBaseUrl} as vendor "${vendorSlug}"...\n`);
await server._registeredTools.search_companies.handler({ sector: 'fintech', stage: 'series-b' });
await server._registeredTools.get_company_profile.handler({ company_id: 'co_123' });
await server._registeredTools.get_valuation.handler({ company_id: 'co_123' });

await client.flushNow();
await new Promise((r) => setTimeout(r, 300));
await client.flushNow();
console.log('\nDone. Now check the dashboard for vendor "william-test" to confirm the events + any lead/score appear.');
