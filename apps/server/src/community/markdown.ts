import type { Element, Root, Text } from 'hast';
import rehypeSanitize, { type Options as SanitizeSchema } from 'rehype-sanitize';
import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { type Processor, unified } from 'unified';
import { visit } from 'unist-util-visit';

/**
 * The HW101 forum's allow-list (design: "Rendered on the server with a fixed allow-list of elements.
 * No raw HTML."). Raw HTML in a post is dropped before this runs (remark-rehype without
 * allowDangerousHtml); this is the second wall. Images come in plan 3b.
 */
const SCHEMA: SanitizeSchema = {
  tagNames: ['p', 'br', 'strong', 'em', 'del', 'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'a', 'hr', 'h3', 'h4', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
  attributes: {
    a: ['href'],
    code: [['className', /^language-[a-z0-9+#-]{1,30}$/]],
    ol: [['start', /^\d{1,6}$/]],
    th: [['align', 'left', 'center', 'right']],
    td: [['align', 'left', 'center', 'right']],
  },
  protocols: { href: ['http', 'https', 'mailto'] },
  strip: ['script', 'style'],
  clobberPrefix: '',
  required: {},
};

/** Headings stay below the page's own: # and ## become h3, the rest h4. */
const shiftHeadings = () => (tree: Root) => {
  visit(tree, 'element', (node: Element) => {
    if (/^h[12]$/.test(node.tagName)) node.tagName = 'h3';
    else if (/^h[3-6]$/.test(node.tagName)) node.tagName = 'h4';
  });
};

/** Links Members write are theirs: nofollow, user-generated, no opener. */
const markLinks = () => (tree: Root) => {
  visit(tree, 'element', (node: Element) => {
    if (node.tagName === 'a') node.properties = { ...node.properties, rel: ['nofollow', 'ugc', 'noopener'] };
  });
};

/**
 * GitHub's Markdown without footnotes: their links point at ids the allow-list removes, and two posts
 * on a page would share them. "[^1]" stays as typed (see footnotesAsTyped for "[^1]: https://…").
 */
function noFootnotes(this: Processor) {
  const data = this.data();
  (data.micromarkExtensions ??= []).push({ disable: { null: ['gfmFootnoteDefinition', 'gfmFootnoteCall', 'gfmPotentialFootnoteCall'] } });
}

const parser = unified().use(remarkParse);
type MdastRoot = ReturnType<typeof parser.parse>;
type PhrasingContent = Extract<MdastRoot['children'][number], { type: 'paragraph' }>['children'][number];

/**
 * Without footnotes, "[^1]: https://…" would be a link's definition, and vanish. It goes back to the
 * line that was typed, its address a link; "[^1]" then has no definition, so it stays text too.
 */
const footnotesAsTyped = () => (tree: MdastRoot) => {
  visit(tree, 'definition', (node, index, parent) => {
    if (!parent || index === undefined || !node.identifier.startsWith('^')) return;
    const children: PhrasingContent[] = [{ type: 'text', value: `[${node.label ?? node.identifier}]: ` }, { type: 'link', url: node.url, children: [{ type: 'text', value: node.url }] }];
    if (node.title) children.push({ type: 'text', value: ` "${node.title}"` });
    parent.children[index] = { type: 'paragraph', children };
  });
};

/** A link that leads off this page: another site (written "//host" too) or an email address. */
function leadsAway(href: unknown): boolean {
  try {
    const url = new URL(String(href ?? ''), 'https://here.invalid');
    return url.protocol === 'mailto:' || (/^https?:$/.test(url.protocol) && url.host !== 'here.invalid');
  } catch {
    return false;
  }
}

const processor = parser().use(remarkGfm).use(noFootnotes).use(footnotesAsTyped).use(remarkRehype).use(shiftHeadings).use(rehypeSanitize, SCHEMA).use(markLinks);
const stringify = unified().use(rehypeStringify);

/** A post's Markdown as safe HTML, with its link count (new-member limits) and its plain text (descriptions). */
export async function renderMarkdown(source: string): Promise<{ html: string; links: number; text: string }> {
  const tree = (await processor.run(processor.parse(source))) as Root;
  let links = 0;
  const words: string[] = [];
  visit(tree, (node) => {
    if (node.type === 'element' && (node as Element).tagName === 'a' && leadsAway((node as Element).properties.href)) links += 1;
    if (node.type === 'text') words.push((node as Text).value);
  });
  return { html: stringify.stringify(tree), links, text: words.join(' ').replace(/\s+/g, ' ').trim() };
}
