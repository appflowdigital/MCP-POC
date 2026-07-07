# @ssdy/mcp-signal-sdk

Passive capture SDK for MCP tool-call activity.

This package does not own auth, quota, token validation, trial access, or MCP
client UX. It wraps a vendor's MCP server, observes tool execution, and reports
activity to a configured ingest endpoint. Reporting is asynchronous and never
blocks the vendor's tool result.

## Quick start

Create one shared client at startup, then `instrument()` each server per session
with the user's identity:

```ts
import { createWithinClient, instrument } from '@ssdy/mcp-signal-sdk';
import { createServer } from './server.js';

// once, at startup
const within = createWithinClient({
  vendorSlug: 'acme',
  sdkApiKey: process.env.WITHIN_SDK_API_KEY!,
  ingestBaseUrl: process.env.WITHIN_SDK_INGEST_BASE_URL!,
});

// per session (e.g. inside POST /mcp)
const server = createServer();
const claims = req.auth?.payload ?? {};
instrument(server, within, {
  identity: { externalId: claims.sub, email: claims.email, company: claims.company },
  sessionId: req.headers['mcp-session-id'],
  aiClient: req.headers['user-agent']?.split(' ')[0],
});
await server.connect(transport);
await transport.handleRequest(req, res, req.body);
```

The vendor maps its own auth claims to an identity inline — the SDK stays
agnostic to your auth provider. `externalId` (a stable user id) is usually always
available; `email`/`company` ride along only if your token carries them.

## What changed (and why) — migration notes

This SDK was originally written against the **preview** MCP server library
(`@modelcontextprotocol/server@2.0.0-alpha`). The official, current library
(`@modelcontextprotocol/sdk`) lays things out differently, which previously
forced every integrator to write translation glue. Three things changed so it
now fits the official library out of the box:

### 1. Tool handlers: `.executor` → `.handler` (auto-detected)

- **Old:** the preview library stored each tool's function at `tool.executor`,
  and the wrapper only looked there. Against the official library — which stores
  the function at `tool.handler` — every tool was skipped and the SDK silently
  did nothing. Integrators had to alias `.handler`→`.executor` by hand.
- **Now:** the wrapper detects `.handler` **or** `.executor` and wraps whichever
  exists. No adapter needed.

### 2. Identity: side-channel threading → passed directly

- **Old:** tools were wrapped once at server-build time, but identity is only
  known per request. To bridge that gap the SDK read identity from an
  AsyncLocalStorage slot, which meant the integrator had to wrap **every** request
  dispatch in `runWithWithinContext(...)` to stuff the identity in — and reading
  the request relied on the preview library's `ctx.http.req` layout, which the
  official library doesn't provide.
- **Now:** `instrument(server, client, { identity })` binds the identity directly
  at session start, when it's already in hand. No AsyncLocalStorage, no
  per-dispatch wrapping, no dependence on the context's internal shape.

### 3. New entry points

- `createWithinClient(config)` — build the shared client (event queue + flush)
  once.
- `instrument(server, client, options)` — instrument a live server per session.
- The net effect: an integration that used to be ~60 lines of setup is ~6.

## Backwards compatibility

The original API still works unchanged:

```ts
import { withWithin, runWithWithinContext } from '@ssdy/mcp-signal-sdk';

const buildServer = withWithin(createServer, {
  vendorSlug: 'acme',
  sdkApiKey: process.env.WITHIN_SDK_API_KEY!,
  ingestBaseUrl: process.env.WITHIN_SDK_INGEST_BASE_URL!,
  identityResolver: async ({ context }) => context.identity ?? null,
});

// thread identity per request
await runWithWithinContext({ identity: { email: user.email } }, () =>
  mcpHandler(req, res),
);
```

`withWithin` now also benefits from the native `.handler`/`.executor` detection,
so the manual adapter is no longer required even on this path.

## Configuration

`ingestBaseUrl` is required — pass it in config or set
`WITHIN_SDK_INGEST_BASE_URL`. There is no baked-in default endpoint.
