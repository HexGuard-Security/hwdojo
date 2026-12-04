import type { Nodes, Root } from 'mdast';
import 'mdast-util-directive';
import { toString } from 'mdast-util-to-string';
import remarkDirective from 'remark-directive';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

/** A top-level block of a page as readers see it: its kind and its text, for comparing versions (#149). */
export interface TextBlock {
  kind: string;
  text: string;
}

const kindOf = (node: Nodes): string => {
  if (node.type === 'heading') return `heading${node.depth}`;
  if (node.type === 'containerDirective' || node.type === 'leafDirective') return node.name;
  return node.type;
};

/** Reads a Markdown body with the build's grammar into blocks of plain text: what the rendered page says. */
export function textBlocks(body: string): TextBlock[] {
  const tree = unified().use(remarkParse).use(remarkGfm).use(remarkDirective).parse(body) as Root;
  return tree.children.flatMap((node): TextBlock[] => {
    if (node.type === 'html' || node.type === 'definition') return [];
    if (node.type === 'list') return node.children.map((item) => ({ kind: 'list item', text: toString(item, { includeImageAlt: true }).trim() }));
    if (node.type === 'table') return node.children.map((row) => ({ kind: 'table row', text: row.children.map((c) => toString(c)).join(' | ') }));
    if (node.type === 'leafDirective' && node.name === 'figure') {
      const attrs = (node.attributes ?? {}) as Record<string, string>;
      return [{ kind: 'figure', text: `${toString(node)}${attrs.alt ? ` [${attrs.alt}]` : ''}` }];
    }
    const text = toString(node, { includeImageAlt: true }).trim();
    return text ? [{ kind: kindOf(node), text }] : [];
  });
}
