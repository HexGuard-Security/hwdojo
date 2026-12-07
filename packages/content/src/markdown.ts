import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { t } from '@hwdojo/shared';
import rehypeShiki from '@shikijs/rehype';
import type { Element, ElementContent, Root as HastRoot } from 'hast';
import type { Root as MdastRoot } from 'mdast';
import 'mdast-util-directive';
import rehypeSlug from 'rehype-slug';
import rehypeStringify from 'rehype-stringify';
import remarkDirective from 'remark-directive';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';
import { SKIP, visit } from 'unist-util-visit';
import { type MediaOutput, renderImage, sourceTooLarge } from './media.ts';

/** The internal link references: `lesson:<path>/<lesson>`, `path:<path>`, `lab:<lab>`, `article:<article>`, `term:<term>`. */
export type LinkScheme = 'lesson' | 'lab' | 'path' | 'article' | 'term';

/** Result of resolving a `lesson:`, `lab:`, `path:` or `article:` reference. */
/**
 * A link resolves to a URL, fails (an error), or points at something not live yet (a Draft): then
 * it shows as plain text, with a warning, until that page is published.
 */
export type LinkResolution = { url: string } | { error: string } | { unlinked: string };

export interface RenderContext {
  /** File being rendered, relative to the content root (for problem reports). */
  file: string;
  /** Folder that relative media paths resolve against. */
  dir: string;
  resolveLink(scheme: LinkScheme, target: string): LinkResolution;
  media: MediaOutput;
  error(message: string): void;
  warn(message: string): void;
  /** Absolute paths of media files this document referenced. */
  referencedMedia: Set<string>;
  /** Site pages (not content) this document may link to by path, e.g. "/pricing". Only the legal pages use it. */
  sitePaths?: readonly string[];
}

const CALLOUTS = new Set(['note', 'warning', 'legal']);

/** Fixed directive set: `:::note|warning|legal`, `::figure[caption]{src alt}`, `:kbd[keys]`. */
function remarkHwdojoDirectives(ctx: RenderContext) {
  return (tree: MdastRoot) => {
    visit(tree, (node, index, parent) => {
      if (node.type === 'containerDirective') {
        if (!CALLOUTS.has(node.name)) {
          ctx.error(`Unknown block directive ":::${node.name}" (allowed: ${[...CALLOUTS].join(', ')})`);
          return;
        }
        const name = node.name as 'note' | 'warning' | 'legal';
        node.data = { hName: 'aside', hProperties: { className: ['callout', `callout-${name}`], role: 'note' } };
        node.children.unshift({
          type: 'paragraph',
          data: { hProperties: { className: ['callout-title'] } },
          children: [{ type: 'strong', children: [{ type: 'text', value: t(`callout.${name}`) }] }],
        });
        return;
      }
      if (node.type === 'leafDirective') {
        if (node.name !== 'figure') {
          ctx.error(`Unknown directive "::${node.name}" (allowed: figure)`);
          return;
        }
        const src = node.attributes?.src;
        const alt = node.attributes?.alt;
        const caption = node.children;
        if (!src) ctx.error('figure needs a src attribute');
        if (!alt) ctx.error(`figure ${src ?? ''} needs a non-empty alt attribute`);
        if (caption.length === 0) ctx.error(`figure ${src ?? ''} needs a caption: ::figure[Caption]{src=… alt=…}`);
        node.data = { hName: 'figure' };
        node.children = [
          { type: 'image', url: src ?? '', alt: alt ?? '' },
          { type: 'emphasis', data: { hName: 'figcaption' }, children: caption },
        ];
        return;
      }
      if (node.type === 'textDirective') {
        if (node.name === 'kbd') {
          node.data = { hName: 'kbd' };
          return;
        }
        // Not ours (for example "10:30" or "note:this"): put the text back.
        if (parent && typeof index === 'number') {
          const label = node.children.map((c) => ('value' in c ? c.value : '')).join('');
          parent.children.splice(index, 1, { type: 'text', value: `:${node.name}${label ? `[${label}]` : ''}` });
          return [SKIP, index];
        }
      }
      return undefined;
    });
  };
}

function rehypeHwdojoLinksAndMedia(ctx: RenderContext) {
  return async (tree: HastRoot) => {
    const images: { node: Element; parent: Element | HastRoot; index: number }[] = [];

    visit(tree, 'element', (node, index, parent) => {
      if (node.tagName === 'a') {
        const href = String(node.properties.href ?? '');
        const ref = /^(lesson|lab|path|article|term):(.+)$/.exec(href);
        if (ref) {
          const result = ctx.resolveLink(ref[1] as LinkScheme, ref[2] ?? '');
          if ('error' in result) ctx.error(`Link ${href}: ${result.error}`);
          else if ('unlinked' in result) {
            ctx.warn(`Link ${href}: ${result.unlinked}`);
            node.tagName = 'span';
            node.properties = {};
          } else node.properties.href = result.url;
        } else if (ctx.sitePaths?.includes(href.replace(/#.*$/, ''))) {
          // A fixed site page, allowed by name.
        } else if (href.startsWith('http://')) {
          ctx.warn(`Insecure link ${href}: use https:// if the site supports it`);
        } else if (!/^(https:\/\/|mailto:|#)/.test(href)) {
          ctx.error(`Link ${href}: use lesson:, path:, lab:, article: or term: references for internal links, or a full https:// URL`);
        }
      }
      if (node.tagName === 'img' && parent && typeof index === 'number') {
        images.push({ node, parent: parent as Element | HastRoot, index });
      }
    });

    for (const { node, parent, index } of images) {
      const src = String(node.properties.src ?? '');
      const alt = String(node.properties.alt ?? '').trim();
      if (!alt) ctx.error(`Image ${src} needs alt text`);
      if (/^[a-z]+:/i.test(src) || src.startsWith('/')) {
        ctx.error(`Image ${src}: images must be files next to the Lesson (no external images)`);
        continue;
      }
      const file = resolve(ctx.dir, src);
      if (!existsSync(file)) {
        ctx.error(`Image ${src} does not exist`);
        continue;
      }
      ctx.referencedMedia.add(file);
      if (sourceTooLarge(file)) {
        ctx.error(`Image ${src} is larger than 10 MB: resize or compress the source`);
        continue;
      }
      parent.children[index] = (await renderImage(file, alt, ctx.media)) as ElementContent;
    }
  };
}

/** Code blocks scroll sideways when a line is long, so every one is keyboard-focusable (Shiki marks the ones it highlights; this covers the rest). */
function rehypeFocusableCode() {
  return (tree: HastRoot) => {
    visit(tree, 'element', (node) => {
      if (node.tagName === 'pre' && node.properties.tabIndex === undefined) node.properties.tabIndex = 0;
    });
  };
}

/** Renders a Markdown body to HTML with the hwdojo rules applied. Raw HTML in Markdown is dropped. */
export async function renderMarkdown(body: string, ctx: RenderContext): Promise<string> {
  const file = await unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkDirective)
    .use(remarkHwdojoDirectives, ctx)
    .use(remarkRehype)
    .use(rehypeSlug)
    .use(rehypeHwdojoLinksAndMedia, ctx)
    .use(rehypeShiki, { themes: { light: 'github-light-default', dark: 'github-dark-default' }, defaultColor: false })
    .use(rehypeFocusableCode)
    .use(rehypeStringify)
    .process(body);
  return String(file);
}
