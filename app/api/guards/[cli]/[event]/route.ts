import { postGuard } from "@/lib/cli-guard-http";

export async function POST(req: Request, { params }: { params: Promise<{ cli: string; event: string }> }) {
  const { cli, event } = await params;
  return postGuard(req, cli, event);
}
