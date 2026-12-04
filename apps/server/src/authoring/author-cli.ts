/**
 * The authoring CLI for agents (spec #139, ticket #154), over the authoring API. It needs only
 * Node: no database, no checkout of the content.
 *
 *   export HWDOJO_URL=https://hwdojo.com HWDOJO_AGENT_TOKEN=hwa_…
 *   node author-cli.ts list
 *   node author-cli.ts push lesson.md --item 42 [--media figure.png …] [--publish --note "What changed"]
 *   node author-cli.ts push lesson.md --new lesson --path getting-started [--publish …]
 *
 * The Markdown file's frontmatter sets the fields (title, summary, minutes, search fields, …) and
 * its body the words. Pushing writes the item's working Revision, as an Editor's autosave does;
 * --publish then runs the same Publish check and, if it passes, asks for Publish.
 */
import { readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { parse } from 'yaml';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { item: { type: 'string' }, new: { type: 'string' }, path: { type: 'string' }, media: { type: 'string', multiple: true }, publish: { type: 'boolean' }, note: { type: 'string' } },
});

const base = process.env.HWDOJO_URL?.replace(/\/+$/, '');
const token = process.env.HWDOJO_AGENT_TOKEN;
const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};
if (!base || !token) fail('Set HWDOJO_URL and HWDOJO_AGENT_TOKEN.');

/** One authoring API call. Node's http(s) rather than fetch, which refuses some ports (4190 among them). */
function api<T>(path: string, init: { method?: string; json?: unknown; bytes?: Uint8Array } = {}): Promise<T> {
  const url = new URL(`${base}/api/authoring${path}`);
  const method = init.method ?? (init.json === undefined && !init.bytes ? 'GET' : 'POST');
  const body = init.json !== undefined ? Buffer.from(JSON.stringify(init.json)) : init.bytes ? Buffer.from(init.bytes) : undefined;
  const headers: Record<string, string> = { authorization: `Bearer ${token}`, ...(body ? { 'content-type': init.json !== undefined ? 'application/json' : 'application/octet-stream', 'content-length': String(body.length) } : {}) };
  return new Promise((resolveCall) => {
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, { method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        let parsed: T & { code?: string; message?: string; errors?: string[] };
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        } catch {
          parsed = {} as typeof parsed;
        }
        const status = res.statusCode ?? 0;
        if (status >= 400) fail(`${method} ${path}: ${status} ${parsed.code ?? ''} ${parsed.message ?? ''}${parsed.errors ? `\n${parsed.errors.map((e) => `  ${e}`).join('\n')}` : ''}`.trim());
        resolveCall(parsed);
      });
    });
    req.on('error', (e) => fail(`${method} ${path}: ${e.message}`));
    if (body) req.write(body);
    req.end();
  });
}

/** Frontmatter and body, as the content files write them. */
function readMarkdown(file: string): { fields: Record<string, unknown>; body: string } {
  const text = readFileSync(file, 'utf8');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return { fields: {}, body: text };
  // A page's state changes by Publish, never from a file.
  const fields = { ...((parse(m[1]!) ?? {}) as Record<string, unknown>) };
  delete fields.status;
  return { fields, body: m[2]! };
}

const command = positionals[0];
if (command === 'list') {
  const { items } = await api<{ items: { id: number; kind: string; url: string; title: string; state: string; hasChanges: boolean }[] }>('/items');
  for (const i of items) console.log(`${i.id}\t${i.kind}\t${i.state}${i.hasChanges ? '+changes' : ''}\t${i.url}\t${i.title}`);
} else if (command === 'push') {
  const file = positionals[1] ?? fail('push needs a Markdown file');
  const { fields, body } = readMarkdown(file);
  let id = Number(values.item);
  if (!id) {
    if (!values.new) fail('Give --item <id>, or --new <path|lesson|article|term> (with --path for a Lesson).');
    const created = await api<{ id: number; url: string }>('/items', { json: { kind: values.new, title: String(fields.title ?? basename(file, '.md')), ...(values.path ? { pathSlug: values.path } : {}) } });
    id = created.id;
    console.log(`Created Draft ${id} at ${created.url}`);
  }
  for (const m of values.media ?? []) {
    const placed = await api<{ file: string }>(`/items/${id}/media?name=${encodeURIComponent(basename(m))}`, { bytes: new Uint8Array(readFileSync(m)) });
    console.log(`Attached ${m} as ./${placed.file}`);
  }
  await api(`/items/${id}/save`, { json: { body, fields } });
  console.log(`Saved item ${id}.`);
  if (values.publish) {
    const check = await api<{ errors: string[]; warnings: string[] }>(`/items/${id}/check`, { json: {} });
    for (const w of check.warnings) console.log(`warning: ${w}`);
    if (check.errors.length) fail(`Publish refused:\n${check.errors.map((e) => `  ${e}`).join('\n')}`);
    const done = await api<{ releaseId: number }>(`/items/${id}/publish`, { json: { note: values.note ?? 'Published by an agent' } });
    console.log(`Publish requested: content Release ${done.releaseId}.`);
  }
} else {
  fail('usage: author-cli.ts list | push <file.md> (--item <id> | --new <kind> [--path <path>]) [--media <file>…] [--publish [--note <text>]]');
}
