import { asText } from "@/lib/format";
import { fail, guard } from "@/lib/guard";
import { firstCardPrompt, writeWelcome } from "@/lib/repo-welcome";
import { defaultBackend, listProjects } from "@/lib/settings";

// A repo's welcome page, for a computer that just set it up from a vault sent to it (lib/repo-welcome.ts): writes the
// page under ~/.weft/show/welcome and answers its file:// URL, how to install and start the repo, and the first card's
// prompt and backend (your default). Only for a folder already on the board, so the route can't be pointed at any folder on disk.
export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const folder = asText(body.folder).trim();
    const repo = asText(body.repo).trim();
    if (!listProjects().some((p) => p.path === folder)) return Response.json({ error: "Add that folder to the board first." }, { status: 400 });
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return Response.json({ error: "Pick a repo like owner/name." }, { status: 400 });
    const input = { folder, repo, from: asText(body.from).trim() || undefined, envWritten: body.envWritten === true };
    const welcome = writeWelcome(input);
    return Response.json({ ...welcome, prompt: firstCardPrompt({ ...input, ...welcome }), backend: defaultBackend() });
  } catch (err) {
    return fail(err);
  }
}
