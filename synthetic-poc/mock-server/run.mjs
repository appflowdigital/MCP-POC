// Phase 1 verification: instrument the mock MCP server, exercise every tool,
// and confirm each call is captured as a clean event via the local sink.
//
// Run:  node mock-server/run.mjs   (from synthetic-poc/)
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createWithinClient, instrument } from '../../within-mcp-sdk/dist/index.js';
import { createLocalSink } from '../local-sink.mjs';
import { buildServer, callTool, TOOL_NAMES, PREMIUM_TOOLS } from './server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const outFile = path.join(here, '..', 'data', 'phase1-events.jsonl');

const sink = createLocalSink(outFile);
const client = createWithinClient({
  vendorSlug: 'william-test',
  sdkApiKey: 'local-test',
  ingestBaseUrl: 'http://localhost:0', // never hit — sink intercepts
  fetch: sink.fetch,
  flush: { intervalMs: 5, maxBatchSize: 1 },
});

const server = buildServer();
instrument(server, client, {
  identity: { externalId: 'user_smoke', email: 'buyer@acme.com', company: 'Acme' },
  anonymousId: 'anon_smoke',
  sessionId: 'sess_smoke',
  aiClient: 'claude-desktop',
});

// Exercise every tool once, plus one deliberate not-found (error capture).
console.log('Exercising all tools against the mock server...\n');
await callTool(server, 'search_companies', { sector: 'fintech', limit: 3 });
await callTool(server, 'get_company_profile', { company_id: 'co_1000' });
await callTool(server, 'get_funding_rounds', { company_id: 'co_1000' });
await callTool(server, 'get_investors', { company_id: 'co_1000' });
await callTool(server, 'get_valuation', { company_id: 'co_1000' });      // premium
await callTool(server, 'get_headcount_trends', { company_id: 'co_1000' }); // premium
await callTool(server, 'get_company_profile', { company_id: 'co_DOESNOTEXIST' }); // error

await client.flushNow();
await new Promise((r) => setTimeout(r, 60));
await client.flushNow();

// Summarize what was captured.
const events = sink.records.filter((r) => r.path.endsWith('/mcp-events')).flatMap((r) => r.body.events);
const catalog = sink.records.find((r) => r.path.endsWith('/mcp-tool-catalog'));

console.log('=== Tool catalog reported:', catalog ? catalog.body.tools.length + ' tools' : 'NONE');
if (catalog) console.log('   ', catalog.body.tools.map((t) => t.name).join(', '));
console.log('\n=== Captured events:', events.length);
console.log('tool                     status   premium  args');
for (const e of events) {
  const premium = PREMIUM_TOOLS.has(e.tool_name) ? 'yes' : '-';
  console.log(
    `${(e.tool_name || '?').padEnd(24)} ${(e.result_status || '?').padEnd(8)} ${premium.padEnd(8)} ${JSON.stringify(e.tool_arguments || {})}`,
  );
}

const expected = TOOL_NAMES.length + 1; // 6 tools + 1 error call
const ok = events.length === expected &&
  TOOL_NAMES.every((n) => events.some((e) => e.tool_name === n)) &&
  events.some((e) => e.result_status === 'error');
console.log(`\nStable identity across events: ${new Set(events.map((e) => e.anonymous_id)).size === 1 ? 'yes (anon_smoke)' : 'NO'}`);
console.log(`\nPhase 1 check: ${ok ? 'PASS ✅  — every tool + error captured cleanly' : 'FAIL ❌'}`);
console.log('Wrote:', outFile);
