// Mock MCP server for a private-company / funding-data vendor ("DataForge").
// A real, working MCP server: 6 registered tools (each ~ a data "column"),
// two of them premium/gated. Built on @modelcontextprotocol/server.
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { getCompany, searchCompanies, PREMIUM_TOOLS } from './data.mjs';

const asText = (data) => ({ content: [{ type: 'text', text: JSON.stringify(data) }] });
const notFound = (id) => ({ content: [{ type: 'text', text: `No company found for id "${id}"` }], isError: true });

export function buildServer() {
  const server = new McpServer({ name: 'dataforge-mcp', version: '0.1.0' });

  server.registerTool(
    'search_companies',
    {
      description: 'Search private companies by sector, stage, or location.',
      inputSchema: z.object({
        sector: z.string().optional(),
        stage: z.string().optional(),
        location: z.string().optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
    },
    async (args) => asText({ results: searchCompanies(args) }),
  );

  server.registerTool(
    'get_company_profile',
    {
      description: 'Get the core profile for a private company.',
      inputSchema: z.object({ company_id: z.string() }),
    },
    async ({ company_id }) => {
      const c = getCompany(company_id);
      if (!c) return notFound(company_id);
      return asText({ id: c.id, name: c.name, sector: c.sector, stage: c.stage, location: c.location, founded: c.founded, website: c.website, description: c.description });
    },
  );

  server.registerTool(
    'get_funding_rounds',
    {
      description: 'List the funding rounds for a private company.',
      inputSchema: z.object({ company_id: z.string() }),
    },
    async ({ company_id }) => {
      const c = getCompany(company_id);
      if (!c) return notFound(company_id);
      return asText({ id: c.id, name: c.name, total_raised_usd: c.total_raised_usd, funding_rounds: c.funding_rounds });
    },
  );

  server.registerTool(
    'get_investors',
    {
      description: 'List investors / cap-table summary for a private company.',
      inputSchema: z.object({ company_id: z.string() }),
    },
    async ({ company_id }) => {
      const c = getCompany(company_id);
      if (!c) return notFound(company_id);
      return asText({ id: c.id, name: c.name, investors: c.investors, lead_count: c.funding_rounds.length });
    },
  );

  // --- premium / gated tools (touching these = buying-intent signal) ---
  server.registerTool(
    'get_valuation',
    {
      description: 'Get the latest valuation, revenue estimate, and growth rate (premium).',
      inputSchema: z.object({ company_id: z.string() }),
      annotations: { premium: true },
    },
    async ({ company_id }) => {
      const c = getCompany(company_id);
      if (!c) return notFound(company_id);
      return asText({ id: c.id, name: c.name, ...c.valuation });
    },
  );

  server.registerTool(
    'get_headcount_trends',
    {
      description: 'Get current headcount and quarterly growth history (premium).',
      inputSchema: z.object({ company_id: z.string() }),
      annotations: { premium: true },
    },
    async ({ company_id }) => {
      const c = getCompany(company_id);
      if (!c) return notFound(company_id);
      return asText({ id: c.id, name: c.name, ...c.headcount });
    },
  );

  return server;
}

export const TOOL_NAMES = [
  'search_companies', 'get_company_profile', 'get_funding_rounds',
  'get_investors', 'get_valuation', 'get_headcount_trends',
];

export { PREMIUM_TOOLS };

/**
 * Invoke a tool through the instrumented path. The Within SDK wraps the tool's
 * `.handler` slot, so calling it here triggers capture (and returns the result).
 * This is how the synthetic traffic generator will drive the server in-process.
 */
export async function callTool(server, name, args = {}, ctx = {}) {
  const tool = server._registeredTools?.[name];
  if (!tool) throw new Error(`Unknown tool: ${name}`);
  const fn = typeof tool.handler === 'function' ? tool.handler : tool.executor;
  return fn(args, ctx);
}
