import { mcpMethodNotAllowed, postMcp } from "@/lib/cli-mcp-http";

export async function POST(req: Request, { params }: { params: Promise<{ server: string }> }) {
  return postMcp(req, (await params).server);
}

// Streaming and session deletion are optional for a stateless MCP server.
export const GET = mcpMethodNotAllowed;
export const DELETE = GET;
