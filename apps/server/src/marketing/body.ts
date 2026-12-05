/**
 * A Campaign's body (#171): the block editor's email-safe Markdown, read into simple blocks the
 * email frame can draw. Paragraphs, `##` headings, bullet and numbered lists, **bold**, *italic*,
 * links, and a button: a paragraph that is only a bold link. Anything else is kept as plain text.
 * hwdojo links get `utm_source=email&utm_medium=email&utm_campaign=<tag>`, so visits are counted per
 * Campaign and never per person; other links are left exactly as written.
 */
export type Inline = { text: string; bold?: boolean; italic?: boolean; href?: string };
export type Block =
  | { kind: 'paragraph'; parts: Inline[] }
  | { kind: 'heading'; parts: Inline[] }
  | { kind: 'list'; ordered: boolean; items: Inline[][] }
  | { kind: 'button'; text: string; href: string };

const OWN_HOSTS = new Set(['hwdojo.com', 'www.hwdojo.com', 'staging.hwdojo.com']);

/** Adds the Campaign tag to hwdojo links; leaves every other link alone. */
export function tagLink(href: string, tag: string): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return href;
  }
  if (!OWN_HOSTS.has(url.hostname) || (url.protocol !== 'https:' && url.protocol !== 'http:')) return href;
  url.searchParams.set('utm_source', 'email');
  url.searchParams.set('utm_medium', 'email');
  url.searchParams.set('utm_campaign', tag);
  return url.toString();
}

/** Only http(s) and mailto links survive; anything else is shown as its text. */
const safeHref = (href: string) => (/^(https?:\/\/|mailto:)/i.test(href.trim()) ? href.trim() : null);

function inline(src: string, tag: string): Inline[] {
  const out: Inline[] = [];
  const re = /\*\*\[([^\]]+)\]\(([^)\s]+)\)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*|_([^_]+)_/g;
  let last = 0;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    if (m.index > last) out.push({ text: src.slice(last, m.index) });
    if (m[1] !== undefined) {
      const href = safeHref(m[2]!);
      out.push(href ? { text: m[1], bold: true, href: tagLink(href, tag) } : { text: m[1], bold: true });
    } else if (m[3] !== undefined) {
      const href = safeHref(m[4]!);
      out.push(href ? { text: m[3], href: tagLink(href, tag) } : { text: m[3] });
    } else if (m[5] !== undefined) out.push({ text: m[5], bold: true });
    else out.push({ text: (m[6] ?? m[7])!, italic: true });
    last = re.lastIndex;
  }
  if (last < src.length) out.push({ text: src.slice(last) });
  // Markdown's escapes (\* \_ \[) read as the character itself.
  return out.map((p) => ({ ...p, text: p.text.replace(/\\([\\`*_[\]()#+\-.!])/g, '$1') }));
}

export function parseBody(markdown: string, tag: string): Block[] {
  const blocks: Block[] = [];
  for (const chunk of markdown.replace(/\r\n/g, '\n').split(/\n{2,}/)) {
    const lines = chunk.split('\n').filter((l) => l.trim() !== '');
    if (!lines.length) continue;
    const first = lines[0]!.trim();
    const button = /^\*\*\[([^\]]+)\]\(([^)\s]+)\)\*\*$/.exec(lines.length === 1 ? first : '');
    if (button && safeHref(button[2]!)) {
      blocks.push({ kind: 'button', text: button[1]!, href: tagLink(safeHref(button[2]!)!, tag) });
    } else if (/^#{1,6}\s/.test(first) && lines.length === 1) {
      blocks.push({ kind: 'heading', parts: inline(first.replace(/^#{1,6}\s+/, ''), tag) });
    } else if (lines.every((l) => /^\s*[-*+]\s/.test(l) || /^\s{2,}\S/.test(l))) {
      blocks.push({ kind: 'list', ordered: false, items: lines.filter((l) => /^\s*[-*+]\s/.test(l)).map((l) => inline(l.replace(/^\s*[-*+]\s+/, ''), tag)) });
    } else if (lines.every((l) => /^\s*\d+[.)]\s/.test(l) || /^\s{2,}\S/.test(l))) {
      blocks.push({ kind: 'list', ordered: true, items: lines.filter((l) => /^\s*\d+[.)]\s/.test(l)).map((l) => inline(l.replace(/^\s*\d+[.)]\s+/, ''), tag)) });
    } else {
      blocks.push({ kind: 'paragraph', parts: inline(lines.join(' ').trim(), tag) });
    }
  }
  return blocks;
}

const plain = (parts: Inline[]) => parts.map((p) => (p.href ? `${p.text} (${p.href})` : p.text)).join('');

/** The plain-text part. */
export function bodyText(blocks: Block[]): string {
  return blocks
    .map((b) => {
      if (b.kind === 'button') return `${b.text}: ${b.href}`;
      if (b.kind === 'heading') return plain(b.parts).toUpperCase();
      if (b.kind === 'list') return b.items.map((it, i) => `${b.ordered ? `${i + 1}.` : '-'} ${plain(it)}`).join('\n');
      return plain(b.parts);
    })
    .join('\n\n');
}
