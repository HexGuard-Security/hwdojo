import { parse } from 'yaml';

/** Splits `---` YAML frontmatter from a Markdown body. */
export function splitFrontmatter(source: string): { data: unknown; body: string } | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source);
  if (!match) return null;
  return { data: parse(match[1] ?? '') ?? {}, body: match[2] ?? '' };
}
