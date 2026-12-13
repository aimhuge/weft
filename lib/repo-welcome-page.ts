import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import type { RunCommands, WelcomeInput, WelcomeSource } from "./repo-welcome";

// The welcome page's HTML (lib/repo-welcome.ts): a header saying what just happened, how to run it, then the repo's own
// docs rendered. micromark escapes any raw HTML in the Markdown, so a README can't run script in the pane. Narrow and
// fluid, for a pane a few hundred px wide on a 13" screen and for a phone.

const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => String(ENTITY[c]));

export function renderMarkdown(markdown: string): string {
  return micromark(markdown, { extensions: [gfm()], htmlExtensions: [gfmHtml()] });
}

const CSS = `
:root{color-scheme:light dark;--line:#8883;--muted:#8a8a8a;--accent:#c2410c}
*{box-sizing:border-box}body{margin:0;font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:760px;margin:0 auto;padding:20px 16px 48px}
.hero{border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin-bottom:20px}
.hero h1{font-size:20px;margin:0 0 4px}.hero p{margin:4px 0;color:var(--muted)}
.steps{list-style:none;padding:0;margin:12px 0 0;display:grid;gap:6px}
.steps li{display:flex;gap:8px;align-items:baseline}.steps .ok{color:#16a34a}.steps .todo{color:var(--accent)}
code{font:13px ui-monospace,Menlo,monospace;background:#8881;padding:1px 5px;border-radius:4px}
pre{overflow-x:auto;background:#8881;padding:10px;border-radius:8px}pre code{background:none;padding:0}
.doc img{max-width:100%}.doc table{border-collapse:collapse;display:block;overflow-x:auto}.doc td,.doc th{border:1px solid var(--line);padding:4px 8px}
.src{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em;margin:0 0 6px}
a{color:var(--accent)}`;

type PageInput = WelcomeInput & RunCommands & { source: WelcomeSource | null };

// The checklist under the title: what's done, and the one command left to type (the first card does it for you).
function steps({ folder, envWritten, install, dev }: PageInput): string {
  const items = [
    `<li><span class="ok">✓</span><span>Cloned into <code>${esc(folder)}</code></span></li>`,
    `<li><span class="ok">✓</span><span>Secrets in your 🔐 vault</span></li>`,
    envWritten
      ? `<li><span class="ok">✓</span><span><code>.env.local</code> written from the vault</span></li>`
      : `<li><span class="todo">•</span><span>Secrets stay in the vault; Weft can write <code>.env.local</code> from 🔐</span></li>`,
    install ? `<li><span class="todo">•</span><span>Install: <code>${esc(install)}</code></span></li>` : "",
    dev
      ? `<li><span class="todo">•</span><span>Start: <code>${esc(dev)}</code>. The first card on your board runs it for you.</span></li>`
      : `<li><span class="todo">•</span><span>The first card on your board works out how to run it.</span></li>`,
  ];
  return `<ul class="steps">${items.join("")}</ul>`;
}

export function welcomeHtml(input: PageInput): string {
  const { repo, from, folder, source } = input;
  const name = repo.split("/")[1] ?? repo;
  const sent = from ? `${esc(from)} sent you ${esc(repo)}.` : `${esc(repo)} is set up on this computer.`;
  const doc = source
    ? `<p class="src">From ${esc(source.file)}</p><article class="doc">${renderMarkdown(source.markdown)}</article>`
    : `<p class="src">No README yet</p><p>This repo has no README, docs/welcome.md or SOUL.md. Ask the first card for a tour.</p>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Welcome to ${esc(name)}</title><base href="file://${encodeURI(folder.endsWith("/") ? folder : `${folder}/`)}"><style>${CSS}</style></head>
<body><main><section class="hero"><h1>Welcome to ${esc(name)}</h1><p>${sent}</p>${steps(input)}</section>${doc}</main></body></html>`;
}
