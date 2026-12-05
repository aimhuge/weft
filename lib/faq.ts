import { REPO } from "./home";

// docs/FAQ.md on weft.zip: app/faq/page.tsx renders the whole file, components/home/FaqTeaser.tsx shows FAQ_HIGHLIGHTS
// on the home page. The file is written for GitHub, so it holds a little raw HTML (rows of <img> inside <p>) and
// paths relative to docs/. splitFaq() cuts the HTML rows out so react-markdown never sees raw HTML, and webSrc() /
// webHref() turn GitHub-relative paths into ones that work on the site.

export interface FaqImage {
  src: string;
  alt: string;
  width?: string;
}

export type FaqSegment = { kind: "markdown"; text: string } | { kind: "images"; images: FaqImage[] };

const IMG = /<img\s[^>]*>/g;

function attr(tag: string, name: string): string | undefined {
  return tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
}

export function parseImages(html: string): FaqImage[] {
  return (html.match(IMG) ?? []).flatMap((tag) => {
    const src = attr(tag, "src");
    if (!src) return [];
    const width = attr(tag, "width");
    return [{ src, alt: attr(tag, "alt") ?? "", ...(width ? { width } : {}) }];
  });
}

// The markdown between image rows, in order. A row is a <p>…</p> block of <img> tags or a lone <img> line.
export function splitFaq(md: string): FaqSegment[] {
  const out: FaqSegment[] = [];
  let text: string[] = [];
  const flush = () => {
    if (text.join("").trim()) out.push({ kind: "markdown", text: text.join("\n") });
    text = [];
  };
  const lines = md.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    const line = raw.trim();
    if (line === "<p>") {
      const row: string[] = [];
      for (i++; i < lines.length && (lines[i] ?? "").trim() !== "</p>"; i++) row.push(lines[i] ?? "");
      flush();
      out.push({ kind: "images", images: parseImages(row.join("\n")) });
    } else if (line.startsWith("<img ")) {
      flush();
      out.push({ kind: "images", images: parseImages(line) });
    } else {
      text.push(raw);
    }
  }
  flush();
  return out;
}

// ../public/brand/x.png (relative to docs/) is /brand/x.png on the site; anything else is left alone.
export function webSrc(src: string): string {
  return src.startsWith("../public/") ? src.slice("../public".length) : src;
}

// Anchors and absolute links stay; a path relative to docs/ (../README.md, architecture/secrets.md) opens on GitHub.
export function webHref(href: string): string {
  if (href.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(href)) return href;
  const parts: string[] = [];
  for (const part of `docs/${href}`.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return `${REPO}/blob/main/${parts.join("/")}`;
}

// GitHub's heading anchor, so the FAQ's own table of contents (#the-basics) works on the site too:
// lowercase, drop everything but letters, digits, spaces, hyphens and underscores, then each space becomes a hyphen.
export function headingId(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9 _-]/g, "")
    .replace(/ /g, "-");
}

// The plain text of a heading react-markdown hands over as children (strings, arrays, <code> elements).
export function textOf(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) return textOf((node as { props: { children?: unknown } }).props.children);
  return "";
}

export function questionCount(md: string): number {
  return md.match(/^### /gm)?.length ?? 0;
}

// The home page's short FAQ. Each question is a heading in docs/FAQ.md, so its "More" link lands on the full answer.
export interface FaqHighlight {
  question: string;
  answer: string;
  links?: { label: string; href: string }[];
}

export const FAQ_HIGHLIGHTS: FaqHighlight[] = [
  {
    question: "What is Weft?",
    answer:
      "A desktop board for researching, writing, and building with AI agents. Each card keeps a conversation beside the editor, research page, or prototype it produces.",
  },
  {
    question: "How is it different from just opening several terminals?",
    answer:
      "Every thread sits in Running, Needs you, Review or Done, so one look tells you which one is waiting on you. Threads show you the app in the pane, hand you a review tour, and keep out of each other's way in a shared folder.",
  },
  {
    question: "Do I need a Claude subscription?",
    answer:
      "Claude Code uses your Claude account. You can also use Codex with your ChatGPT account. Your provider plan determines which models and limits apply.",
  },
  {
    question: "Can a thread see my secrets?",
    answer:
      "The project vault stores keys encrypted on your device. An agent requests a key by name. When you approve a command, Weft passes the value to the process and masks it in the returned output.",
  },
  {
    question: "Does it work on Windows or Linux?",
    answer: "Weft runs on Windows (x64 and ARM64) and Apple silicon Macs. We’re looking for contributors to help bring the desktop app to Linux.",
    links: [
      { label: "Windows x64", href: "/download/windows" },
      { label: "Windows ARM64", href: "/download/windows?arch=arm64" },
      { label: "Help bring Weft to Linux", href: `${REPO}/blob/main/CONTRIBUTING.md` },
    ],
  },
  {
    question: "How much does Weft cost?",
    answer:
      "The desktop app is free to download. Pro is $20 a month per workspace and Team is $9 per seat a month. Claude Code and Codex use your own provider plans.",
  },
];
