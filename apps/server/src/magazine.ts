import { accessSync, constants, existsSync, realpathSync } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { type Context, Hono } from 'hono';
import type { RawSession } from './auth/mfa-gate.ts';

const name = 'Silicon-Breach-2027-01.pdf';
const prefix = Buffer.from('%PDF-');
export const JANUARY_ISSUE = '/2027-01/issue.pdf';

/** The server and the static build opt in separately. Never serve the files from either site's build. */
export function january2027Directory(env: NodeJS.ProcessEnv, staticDirs: string[]): string | undefined {
  const dir = env.HW101_JANUARY_2027_DIR;
  if (env.HW101_JANUARY_2027_ENABLED !== 'true' || !dir) return;
  if (!isAbsolute(dir)) throw new Error('HW101_JANUARY_2027_DIR must be an absolute path');
  if (!existsSync(dir)) return;
  const privateDir = realpathSync(dir);
  for (const root of staticDirs) {
    const path = relative(existsSync(root) ? realpathSync(root) : root, privateDir);
    if (path !== '..' && !path.startsWith('..' + sep)) throw new Error('HW101_JANUARY_2027_DIR must be outside both static builds');
  }
  // An incomplete release stays unavailable even to the public preview check.
  try {
    accessSync(join(privateDir, name), constants.R_OK);
  } catch {
    return;
  }
  return privateDir;
}

/** No request path is ever used as a filename. */
async function january2027Download(dir: string, head: boolean) {
  let handle: FileHandle | undefined;
  try {
    handle = await open(join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size <= prefix.length) return;
    const header = Buffer.alloc(prefix.length);
    await handle.read(header, 0, header.length, 0);
    if (!header.equals(prefix)) return;
    const body = head ? null : handle.readableWebStream({ autoClose: true });
    if (body) handle = undefined; // The stream owns the handle until completion or cancellation.
    return { name, type: 'application/pdf', size: stat.size, body };
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) return;
    throw error;
  } finally {
    await handle?.close();
  }
}

/** Both sites stream the same private file after their own access checks. */
export async function january2027Response(c: Context, dir: string) {
  const file = await january2027Download(dir, c.req.method === 'HEAD');
  if (!file) return c.json({ code: 'NOT_FOUND' }, 404);
  c.header('Content-Type', file.type);
  c.header('Content-Length', String(file.size));
  c.header('Content-Disposition', `attachment; filename="${file.name}"`);
  return c.newResponse(file.body as ReadableStream<Uint8Array> | null);
}

/** /api/magazine on hwdojo.com. sessionOf requires a completed sign-in and HWDOJO Terms. */
export function magazineRoutes(dir: string | undefined, sessionOf: (request: Request) => Promise<RawSession | null>) {
  const app = new Hono();
  app.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'private, no-store');
  });
  app.get(JANUARY_ISSUE, async (c) => {
    if (!dir) return c.json({ code: 'NOT_FOUND' }, 404);
    const session = await sessionOf(c.req.raw);
    if (!session) return c.json({ code: 'SIGN_IN_REQUIRED' }, 401);
    if (session.user.banned) return c.json({ code: 'DISABLED' }, 403);
    return january2027Response(c, dir);
  });
  app.all('*', (c) => c.json({ code: 'NOT_FOUND' }, 404));
  return app;
}
