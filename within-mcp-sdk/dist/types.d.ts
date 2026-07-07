export interface WithinIdentity {
    email?: string;
    externalId?: string;
    name?: string;
    firstName?: string;
    lastName?: string;
    company?: string;
    orgDomain?: string;
    metadata?: Record<string, unknown>;
}
export interface WithinRuntimeContext {
    identity?: WithinIdentity | null;
    anonymousId?: string;
    aiClient?: string;
    protocolVersion?: string;
    sessionId?: string;
    request?: unknown;
    metadata?: Record<string, unknown>;
}
export interface IdentityResolverInput {
    context: WithinRuntimeContext;
    mcpContext?: unknown;
    toolName?: string;
    toolArguments?: unknown;
}
export interface WithinConfig {
    vendorSlug: string;
    sdkApiKey: string;
    ingestBaseUrl?: string;
    identityResolver?: (input: IdentityResolverInput) => WithinIdentity | null | Promise<WithinIdentity | null>;
    scoreThreshold?: number;
    capture?: {
        rawArgs?: boolean;
        rawResult?: boolean;
        maxFieldBytes?: number;
        maxEventBytes?: number;
        redactKeys?: string[];
    };
    flush?: {
        intervalMs?: number;
        maxBatchSize?: number;
        maxRetries?: number;
    };
    fetch?: typeof fetch;
    log?: (line: string) => void;
}
export interface WithinActivityEvent {
    event_id: string;
    event_type: 'tool_call' | 'diagnostic';
    vendor_slug: string;
    anonymous_id: string;
    identity?: WithinIdentity | null;
    tool_name?: string;
    tool_description?: string;
    tool_arguments?: unknown;
    /**
     * Explicit intent: the model's stated reason for calling this tool, captured
     * via an injected `context` schema field (see `captureIntent`). Undefined when
     * intent capture is off or the model omitted it.
     */
    intent?: string;
    tool_result?: unknown;
    result_status?: 'success' | 'error';
    error_message?: string;
    duration_ms?: number;
    ai_client?: string;
    protocol_version?: string;
    session_id?: string;
    sdk_version: string;
    captured_at: string;
    metadata?: Record<string, unknown>;
}
export interface WithinToolCatalogEntry {
    name: string;
    title?: string;
    description?: string;
    annotations?: unknown;
    input_schema_summary?: string;
    output_schema_summary?: string;
}
export type McpServerFactory<TServer = unknown> = () => TServer;
