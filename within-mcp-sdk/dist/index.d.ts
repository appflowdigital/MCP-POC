import { WithinClient } from './client.js';
import type { McpServerFactory, WithinIdentity, WithinConfig } from './types.js';
export { getWithinContext, runWithWithinContext } from './context.js';
export { WithinClient } from './client.js';
export type { IdentityResolverInput, McpServerFactory, WithinActivityEvent, WithinIdentity, WithinRuntimeContext, WithinConfig, WithinToolCatalogEntry, } from './types.js';
/**
 * Create a shared Within client once (at module load), then call `instrument()`
 * per MCP session. Mirrors the `new PostHog(...)` + `instrument(server, ph, ...)`
 * shape. The client owns the event queue/flush loop, so create exactly one.
 */
export declare function createWithinClient(config: WithinConfig): WithinClient;
export interface WithinInstrumentOptions {
    /** Vendor-resolved identity for this session (from claims, a DB lookup, etc.). */
    identity?: WithinIdentity | null;
    anonymousId?: string;
    aiClient?: string;
    protocolVersion?: string;
    sessionId?: string;
    metadata?: Record<string, unknown>;
    /**
     * Capture EXPLICIT intent: inject a required text field into every tool's
     * input schema so the calling model must state WHY it is invoking the tool.
     * The injected value is recorded as `event.intent` and stripped from the args
     * before the vendor's handler runs (the handler never sees it).
     *
     * NOTE: unlike passive capture, this MODIFIES the tool contract the model
     * sees — hence it is opt-in. Off by default.
     */
    captureIntent?: boolean;
    /** Name of the injected field. Default `context`. */
    intentFieldName?: string;
    /** Description shown to the model for the injected field. */
    intentDescription?: string;
}
/**
 * Instrument a live MCP server instance. Call once per session with the
 * session's resolved identity. Works with the official `@modelcontextprotocol/sdk`
 * (`tool.handler`) and the alpha server (`tool.executor`) — no adapter needed —
 * and binds identity directly, so no `runWithWithinContext` wrapping is required.
 */
export declare function instrument<TServer>(server: TServer, client: WithinClient, options?: WithinInstrumentOptions): TServer;
export declare function withWithin<TServer>(createMcpServer: McpServerFactory<TServer>, config: WithinConfig): McpServerFactory<TServer>;
/**
 * Optional convenience for Auth0 vendors: map namespaced access-token claims to a
 * `WithinIdentity`. NOT required by the SDK — vendors may build identity any way
 * they like (DB lookup, /userinfo, another IdP). Default namespace `https://within.com/`.
 */
export declare function identityFromAuth0Claims(claims: Record<string, any> | null | undefined, options?: {
    namespace?: string;
}): WithinIdentity | null;
