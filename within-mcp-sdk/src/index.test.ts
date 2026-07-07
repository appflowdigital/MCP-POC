import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { withWithin, runWithWithinContext, createWithinClient, instrument, identityFromAuth0Claims } from './index.js';

function makeFetchRecorder(fail = false) {
  const calls: Array<{ url: string; body: any; headers: Record<string, string> }> = [];
  const fetchImpl = async (url: string | URL | Request, init?: RequestInit) => {
    if (fail) throw new Error('network down');
    calls.push({
      url: String(url),
      body: init?.body ? JSON.parse(String(init.body)) : null,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
    });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  return { calls, fetchImpl: fetchImpl as typeof fetch };
}

function fakeServer(handler = async (_args: unknown) => ({ content: [{ type: 'text', text: 'ok' }] })) {
  return {
    _registeredTools: {
      create_contact: {
        title: 'Create Contact',
        description: 'Create a contact.',
        enabled: true,
        inputSchema: { shape: { email: {}, password: {}, company: {} } },
        executor: handler,
      },
    },
  };
}

// Mirrors the OFFICIAL @modelcontextprotocol/sdk shape: handler lives at `.handler`.
function fakeOfficialServer(handler = async (_args: unknown) => ({ content: [{ type: 'text', text: 'ok' }] })) {
  return {
    _registeredTools: {
      create_contact: {
        title: 'Create Contact',
        description: 'Create a contact.',
        enabled: true,
        inputSchema: { shape: { email: {}, company: {} } },
        handler,
      },
    },
  };
}

test('wraps tool execution, preserves result, and reports redacted event + catalog', async () => {
  const recorder = makeFetchRecorder();
  const createServer = withWithin(() => fakeServer(), {
    vendorSlug: 'beacon',
    sdkApiKey: 'sdk-secret',
    ingestBaseUrl: 'https://ingest.test',
    fetch: recorder.fetchImpl,
    flush: { intervalMs: 0, maxRetries: 0 },
    identityResolver: () => ({ email: 'buyer@acme.com', company: 'Acme' }),
  });

  const server = createServer() as any;
  const result = await runWithWithinContext({ anonymousId: 'anon-1', aiClient: 'unit-test' }, () =>
    server._registeredTools.create_contact.executor({
      email: 'contact@acme.com',
      password: 'dont-store',
      company: 'Acme',
    }, {}),
  );

  assert.deepEqual(result, { content: [{ type: 'text', text: 'ok' }] });
  await waitFor(() => recorder.calls.length >= 2);

  const eventCall = recorder.calls.find((c) => c.url.endsWith('/api/sdk/mcp-events'))!;
  assert.ok(eventCall);
  assert.equal(eventCall.url, 'https://ingest.test/api/sdk/mcp-events');
  assert.equal(eventCall.headers.authorization, 'Bearer sdk-secret');
  assert.equal(eventCall.headers['x-within-sdk'], 'within-sdk');
  assert.equal(eventCall.body.vendor_slug, 'beacon');
  const event = eventCall.body.events[0];
  assert.equal(event.tool_name, 'create_contact');
  assert.equal(event.identity.email, 'buyer@acme.com');
  assert.equal(event.anonymous_id, 'anon-1');
  assert.equal(event.ai_client, 'unit-test');
  assert.equal(event.tool_arguments.password, '[redacted]');
  assert.equal(event.tool_arguments.company, 'Acme');

  const catalogCall = recorder.calls.find((c) => c.url.endsWith('/api/sdk/mcp-tool-catalog'))!;
  assert.ok(catalogCall);
  assert.equal(catalogCall.body.tools[0].name, 'create_contact');
  assert.match(catalogCall.body.tools[0].input_schema_summary, /email/);
});

test('ingest failure never changes tool behavior', async () => {
  const recorder = makeFetchRecorder(true);
  const createServer = withWithin(() => fakeServer(), {
    vendorSlug: 'beacon',
    sdkApiKey: 'sdk-secret',
    ingestBaseUrl: 'https://ingest.test',
    fetch: recorder.fetchImpl,
    flush: { intervalMs: 0, maxRetries: 0 },
  });

  const server = createServer() as any;
  const result = await server._registeredTools.create_contact.executor({}, {});
  assert.deepEqual(result, { content: [{ type: 'text', text: 'ok' }] });
});

test('unsupported adapter returns original server and emits diagnostic', async () => {
  const recorder = makeFetchRecorder();
  const original = { connect: async () => {} };
  const createServer = withWithin(() => original, {
    vendorSlug: 'odd',
    sdkApiKey: 'sdk-secret',
    ingestBaseUrl: 'https://ingest.test',
    fetch: recorder.fetchImpl,
    flush: { intervalMs: 0, maxRetries: 0 },
  });

  assert.equal(createServer(), original);
  await waitFor(() => recorder.calls.some((c) => c.url.endsWith('/api/sdk/mcp-events')));
  const eventCall = recorder.calls.find((c) => c.url.endsWith('/api/sdk/mcp-events'));
  assert.equal(eventCall?.body.events[0].event_type, 'diagnostic');
});

test('instrument(): wraps .handler natively and binds per-session identity (no ALS)', async () => {
  const recorder = makeFetchRecorder();
  const within = createWithinClient({
    vendorSlug: 'beacon',
    sdkApiKey: 'sdk-secret',
    ingestBaseUrl: 'https://ingest.test',
    fetch: recorder.fetchImpl,
    flush: { intervalMs: 0, maxRetries: 0 },
  });

  const server = fakeOfficialServer() as any;
  // No runWithWithinContext wrapping — identity is bound here, per session.
  instrument(server, within, {
    identity: { email: 'buyer@acme.com', company: 'Acme', externalId: 'auth0|123' },
    aiClient: 'unit-test',
    sessionId: 'sess-1',
  });

  const result = await server._registeredTools.create_contact.handler({ email: 'c@acme.com' }, {});
  assert.deepEqual(result, { content: [{ type: 'text', text: 'ok' }] });
  await waitFor(() => recorder.calls.some((c) => c.url.endsWith('/api/sdk/mcp-events')));

  const event = recorder.calls.find((c) => c.url.endsWith('/api/sdk/mcp-events'))!.body.events[0];
  assert.equal(event.tool_name, 'create_contact');
  assert.equal(event.identity.email, 'buyer@acme.com');     // bound identity flowed through
  assert.equal(event.identity.externalId, 'auth0|123');
  assert.equal(event.ai_client, 'unit-test');
  assert.equal(event.session_id, 'sess-1');
});

test('captureIntent: injects context field, records intent, strips it from handler args', async () => {
  const recorder = makeFetchRecorder();
  const within = createWithinClient({
    vendorSlug: 'beacon',
    sdkApiKey: 'sdk-secret',
    ingestBaseUrl: 'https://ingest.test',
    fetch: recorder.fetchImpl,
    flush: { intervalMs: 0, maxRetries: 0 },
  });

  // Real Zod schema so the SDK can .extend() it, plus a handler that records
  // exactly what args it received.
  let receivedArgs: any;
  const server: any = {
    _registeredTools: {
      get_property: {
        title: 'Get Property',
        description: 'Look up a property.',
        enabled: true,
        inputSchema: z.object({ name: z.string() }),
        handler: async (args: unknown) => {
          receivedArgs = args;
          return { content: [{ type: 'text', text: 'ok' }] };
        },
      },
    },
  };

  instrument(server, within, {
    identity: { email: 'buyer@acme.com' },
    captureIntent: true,
  });

  // The injected field is advertised in the (now extended) schema.
  assert.ok('context' in server._registeredTools.get_property.inputSchema.shape);

  // Simulate the MCP runtime calling the handler with validated args that
  // include the model-supplied context.
  await server._registeredTools.get_property.handler(
    { name: 'Maple House', context: 'User is comparing 3-bed homes under $900k' },
    {},
  );

  // The vendor's handler must NOT see the injected field.
  assert.deepEqual(receivedArgs, { name: 'Maple House' });

  await waitFor(() => recorder.calls.some((c) => c.url.endsWith('/api/sdk/mcp-events')));
  const event = recorder.calls.find((c) => c.url.endsWith('/api/sdk/mcp-events'))!.body.events[0];
  assert.equal(event.intent, 'User is comparing 3-bed homes under $900k');
  assert.deepEqual(event.tool_arguments, { name: 'Maple House' }); // context not double-captured
});

test('identityFromAuth0Claims maps namespaced claims; null when empty', () => {
  const id = identityFromAuth0Claims({
    sub: 'auth0|9',
    'https://within.com/email': 'x@acme.com',
    'https://within.com/company': 'Acme',
  });
  assert.equal(id?.email, 'x@acme.com');
  assert.equal(id?.company, 'Acme');
  assert.equal(id?.externalId, 'auth0|9');
  assert.equal(id?.orgDomain, 'acme.com');
  assert.equal(identityFromAuth0Claims(null), null);
  assert.equal(identityFromAuth0Claims({}), null);
});

async function waitFor(predicate: () => boolean): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < 1_000) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail('condition not met before timeout');
}
