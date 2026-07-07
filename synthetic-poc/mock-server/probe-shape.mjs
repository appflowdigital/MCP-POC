// Confirm the alpha McpServer tool shape + that the Within SDK instruments it.
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { createWithinClient, instrument } from '../../within-mcp-sdk/dist/index.js';
import { createLocalSink } from '../local-sink.mjs';

let server;
try {
  server = new McpServer({ name: 'mock', version: '0.1.0' });
} catch (e) {
  console.log('ctor {name,version} failed:', e.message, '\n-> trying positional');
  server = new McpServer('mock', '0.1.0');
}

const registered = server.registerTool(
  'get_company_profile',
  { description: 'Get a company profile', inputSchema: z.object({ company_id: z.string() }) },
  async (args) => ({ content: [{ type: 'text', text: `Profile for ${args.company_id}` }] }),
);

const reg = server._registeredTools;
const t = reg?.get_company_profile;
console.log('server keys:', Object.keys(server));
console.log('_registeredTools names:', reg && Object.keys(reg));
console.log('tool keys:', t && Object.keys(t));
console.log('typeof executor:', t && typeof t.executor, '| typeof handler:', t && typeof t.handler, '| typeof callback:', t && typeof t.callback);
console.log('inputSchema ctor:', t?.inputSchema?.constructor?.name, '| has .shape:', !!t?.inputSchema?.shape);

// Now instrument + invoke, confirm capture lands in the sink.
const sink = createLocalSink();
const client = createWithinClient({
  vendorSlug: 'sandbox', sdkApiKey: 'test', ingestBaseUrl: 'http://localhost:0',
  fetch: sink.fetch, flush: { intervalMs: 5, maxBatchSize: 1 },
});
instrument(server, client, { identity: { externalId: 'user_1' }, anonymousId: 'anon_1', sessionId: 'sess_1' });

// The SDK wraps `.handler` first (its detection order), so invoke THAT slot.
const slot = typeof t.handler === 'function' ? 'handler' : 'executor';
console.log('\ninvoking via slot:', slot, '| __withinWrapped:', t.__withinWrapped);
const result = await reg.get_company_profile[slot]({ company_id: 'co_42' }, {});
console.log('tool result:', JSON.stringify(result));
await client.flushNow(); await new Promise(r => setTimeout(r, 30)); await client.flushNow();

const eventPost = sink.records.find(r => r.path.endsWith('/mcp-events'));
console.log('\ncaptured event?', !!eventPost);
if (eventPost) console.log(JSON.stringify(eventPost.body.events[0], null, 2));
