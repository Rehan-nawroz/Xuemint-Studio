import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { buildTools, type ToolDeps } from './tools.js';

export type ServerDeps = ToolDeps & { version: string };

/**
 * A fresh server per transport. Tools are described from the operation registry once at
 * construction, so a new operation shows up here without touching this file.
 */
export async function createServer(deps: ServerDeps): Promise<McpServer> {
  const server = new McpServer({ name: 'mintdit', version: deps.version });

  for (const tool of await buildTools(deps)) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations,
      },
      async (args: Record<string, unknown>) => {
        const result = await tool.run(args);
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          ...(result.ok ? {} : { isError: true }),
        };
      },
    );
  }

  return server;
}
