import { accessSync, constants, existsSync, realpathSync } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

const name = 'Silicon-Breach-2027-01.pdf';
const prefix = Buffer.from('%PDF-');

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
export async function january2027Download(dir: string, path: string, head: boolean) {
  if (path !== 'issue.pdf') return;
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
