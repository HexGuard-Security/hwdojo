import { defaultValueCtx, Editor, editorViewCtx, remarkStringifyOptionsCtx, rootCtx, serializerCtx } from '@milkdown/kit/core';
import { history } from '@milkdown/kit/plugin/history';
import { commonmark } from '@milkdown/kit/preset/commonmark';
import { gfm } from '@milkdown/kit/preset/gfm';
import type { MilkdownPlugin } from '@milkdown/kit/ctx';
import { $nodeSchema, $remark } from '@milkdown/kit/utils';
import type { Nodes, Parents, Root, Table } from 'mdast';
import 'mdast-util-directive';
import remarkDirective from 'remark-directive';
import type { Processor } from 'unified';
import { SKIP, visit } from 'unist-util-visit';

/**
 * hwdojo's Markdown in Milkdown (ADR 0009, ticket #145): the build's own remark-directive grammar,
 * the house serializer settings from the editor research (#136), and nodes for callouts, figures
 * and `:kbd[…]`. Anything the build would refuse, or that the editor can't represent, becomes a raw
 * block or raw text that saves exactly as it came in.
 */

export const CALLOUTS = ['note', 'warning', 'legal'] as const;
export type CalloutKind = (typeof CALLOUTS)[number];

/** Whatever the editor can't edit is kept as its exact source, read-only, and written back verbatim. */
const remarkKeepUnknown = $remark('hwdojoKeepUnknown', () => () => (tree: Root, file: { value: unknown }) => {
  const source = String(file.value);
  const slice = (n: Nodes) => (n.position?.start.offset !== undefined && n.position.end.offset !== undefined ? source.slice(n.position.start.offset, n.position.end.offset) : null);
  visit(tree, (node, index, parent) => {
    if (!parent || typeof index !== 'number') return undefined;
    const raw = (block: boolean) => {
      const value = slice(node);
      if (value === null) return undefined;
      // Inline: commonmark's own `html` node, written back verbatim. Block: our raw block.
      (parent as Parents).children.splice(index, 1, { type: block ? 'hwdojoRawBlock' : 'html', value } as never);
      return [SKIP, index] as [typeof SKIP, number];
    };
    if (node.type === 'containerDirective' && !(CALLOUTS as readonly string[]).includes(node.name)) return raw(true);
    if (node.type === 'leafDirective' && node.name !== 'figure') return raw(true);
    if (node.type === 'textDirective' && node.name !== 'kbd') return raw(false);
    // A directive's attribute that isn't a plain value pair (`#id`, `.class`) can't be edited faithfully.
    if (node.type === 'leafDirective' && node.name === 'figure' && Object.keys(node.attributes ?? {}).some((k) => k === 'id' || k === 'class')) return raw(true);
    return undefined;
  });
});

/** The build's directive grammar, plus: don't escape `:` inside link destinations (`lesson:x`). */
const remarkHwdojoDirective = $remark('hwdojoDirective', () => function (this: Processor) {
  remarkDirective.call(this as never);
  const exts = (this.data() as Record<string, unknown>).toMarkdownExtensions as { unsafe?: { character: string; notInConstruct?: string[] }[] }[];
  for (const ext of exts ?? []) for (const u of ext.unsafe ?? []) if (u.character === ':') u.notInConstruct = [...(u.notInConstruct ?? []), 'destinationRaw', 'destinationLiteral', 'titleQuote', 'titleApostrophe'];
});

/** Compact GFM tables (`| a | b |` / `| --- | --- |`), as every hwdojo page writes them. */
const remarkCompactTables = $remark('hwdojoCompactTables', () => function (this: Processor) {
  const data = this.data() as Record<string, unknown>;
  const exts = (data.toMarkdownExtensions ??= []) as unknown[];
  exts.push({
    handlers: {
      table(node: Table, _parent: unknown, state: { containerPhrasing(n: unknown, info: unknown): string; enter(name: string): () => void }, info: unknown) {
        const exit = state.enter('table');
        const rows = node.children.map((row) => {
          const exitRow = state.enter('tableRow');
          const cells = row.children.map((cell) => {
            const exitCell = state.enter('tableCell');
            const text = state.containerPhrasing(cell, { ...(info as object), before: '|', after: '|' });
            exitCell();
            return text;
          });
          exitRow();
          return `| ${cells.join(' | ')} |`;
        });
        const align = (node.align ?? []).map((a) => (a === 'left' ? ':---' : a === 'right' ? '---:' : a === 'center' ? ':---:' : '---'));
        while (align.length < (node.children[0]?.children.length ?? 0)) align.push('---');
        exit();
        return [rows[0], `| ${align.join(' | ')} |`, ...rows.slice(1)].join('\n');
      },
    },
  });
});

/** `:::note` / `:::warning` / `:::legal`, holding blocks. */
export const calloutSchema = $nodeSchema('callout', () => ({
  content: 'block+',
  group: 'block',
  defining: true,
  attrs: { kind: { default: 'note' } },
  parseDOM: [{ tag: 'aside[data-callout]', getAttrs: (dom) => ({ kind: (dom as HTMLElement).dataset.callout }) }],
  toDOM: (node) => ['aside', { 'data-callout': node.attrs.kind, class: `callout callout-${node.attrs.kind}` }, 0],
  parseMarkdown: {
    match: (node) => node.type === 'containerDirective' && (CALLOUTS as readonly string[]).includes(String(node.name)),
    runner: (state, node, type) => {
      state.openNode(type, { kind: node.name }).next(node.children).closeNode();
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'callout',
    runner: (state, node) => {
      state.openNode('containerDirective', undefined, { name: node.attrs.kind }).next(node.content).closeNode();
    },
  },
}));

/** `::figure[caption]{src alt}`: the caption is editable inline text; attributes keep their order. */
export const figureSchema = $nodeSchema('figure', () => ({
  content: 'inline*',
  group: 'block',
  defining: true,
  attrs: { attributes: { default: {} } },
  parseDOM: [{ tag: 'figure[data-figure]', contentElement: 'figcaption', getAttrs: (dom) => ({ attributes: JSON.parse((dom as HTMLElement).dataset.figure ?? '{}') }) }],
  toDOM: (node) => ['figure', { 'data-figure': JSON.stringify(node.attrs.attributes) }, ['figcaption', 0]],
  parseMarkdown: {
    match: (node) => node.type === 'leafDirective' && node.name === 'figure',
    runner: (state, node, type) => {
      state.openNode(type, { attributes: { ...((node.attributes as Record<string, string> | undefined) ?? {}) } }).next(node.children).closeNode();
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'figure',
    runner: (state, node) => {
      state.openNode('leafDirective', undefined, { name: 'figure', attributes: node.attrs.attributes }).next(node.content).closeNode();
    },
  },
}));

/** `:kbd[Ctrl+C]`. */
export const kbdSchema = $nodeSchema('kbd', () => ({
  content: 'text*',
  group: 'inline',
  inline: true,
  marks: '',
  parseDOM: [{ tag: 'kbd' }],
  toDOM: () => ['kbd', 0],
  parseMarkdown: {
    match: (node) => node.type === 'textDirective' && node.name === 'kbd',
    runner: (state, node, type) => {
      state.openNode(type).next(node.children).closeNode();
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'kbd',
    runner: (state, node) => {
      state.openNode('textDirective', undefined, { name: 'kbd' }).next(node.content).closeNode();
    },
  },
}));

/** Unknown directives, kept read-only and written back exactly (block level). */
export const rawBlockSchema = $nodeSchema('raw_block', () => ({
  group: 'block',
  atom: true,
  selectable: true,
  attrs: { value: { default: '' } },
  parseDOM: [{ tag: 'pre[data-raw]', getAttrs: (dom) => ({ value: (dom as HTMLElement).textContent ?? '' }) }],
  toDOM: (node) => ['pre', { 'data-raw': '', class: 'raw-block', contenteditable: 'false' }, node.attrs.value],
  parseMarkdown: {
    match: (node) => node.type === 'hwdojoRawBlock',
    runner: (state, node, type) => {
      state.addNode(type, { value: node.value });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'raw_block',
    runner: (state, node) => {
      state.addNode('html', undefined, node.attrs.value);
    },
  },
}));

export const STRINGIFY = { bullet: '-', emphasis: '*', strong: '*', rule: '-', fences: true } as const;

/** Every plugin hwdojo's editor needs to read and write its Markdown. */
export const hwdojoMarkdown: MilkdownPlugin[] = [remarkHwdojoDirective, remarkKeepUnknown, remarkCompactTables, calloutSchema, figureSchema, kbdSchema, rawBlockSchema].flat();

/** A configured editor (not yet created). */
export function hwdojoEditor(root: HTMLElement, markdown: string) {
  return Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, markdown);
      ctx.update(remarkStringifyOptionsCtx, (o) => ({ ...o, ...STRINGIFY }));
    })
    .use(commonmark)
    .use(gfm)
    .use(history)
    .use(hwdojoMarkdown);
}

/** The document as Markdown. */
export const toMarkdown = (editor: Editor) =>
  editor.action((ctx) => {
    const serializer = ctx.get(serializerCtx);
    return serializer(ctx.get(editorViewCtx).state.doc);
  });
