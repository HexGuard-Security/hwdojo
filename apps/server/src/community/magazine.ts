import { accessSync, constants, existsSync, realpathSync } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

const files = [
  { path: 'issue.pdf', name: 'Silicon-Breach-2027-01.pdf', type: 'application/pdf', prefix: Buffer.from('%PDF-') },
  { path: 'reader-kit.zip', name: 'Silicon-Breach-2027-01-Reader-Kit.zip', type: 'application/zip', prefix: Buffer.from('PK\x03\x04') },
];

/** The server and the static build opt in separately. Never serve the files from either site's build. */
export function january2027Directory(env: NodeJS.ProcessEnv, staticDirs: string[], installed = '/srv/hwdojo/prod/magazine/2027-01'): string | undefined {
  const flag = env.HW101_JANUARY_2027_ENABLED;
  // Only the explicit production install creates this marker. Manual settings
  // take precedence, including an explicit switch off.
  const published = env.APP_ENV === 'production' && flag === undefined && env.HW101_JANUARY_2027_DIR === undefined && existsSync(join(installed, 'PUBLISHED'));
  const dir = published ? installed : env.HW101_JANUARY_2027_DIR;
  if ((!published && flag !== 'true') || !dir) return;
  if (!isAbsolute(dir)) throw new Error('HW101_JANUARY_2027_DIR must be an absolute path');
  if (!existsSync(dir)) return;
  const privateDir = realpathSync(dir);
  for (const root of staticDirs) {
    const path = relative(existsSync(root) ? realpathSync(root) : root, privateDir);
    if (path !== '..' && !path.startsWith('..' + sep)) throw new Error('HW101_JANUARY_2027_DIR must be outside both static builds');
  }
  // A release that cannot read either member file stays unavailable.
  try {
    for (const file of files) accessSync(join(privateDir, file.name), constants.R_OK);
  } catch {
    return;
  }
  return privateDir;
}

/** The issue and its exercises ship together. No request path is ever used as a filename. */
export async function january2027Download(dir: string, path: string, head: boolean) {
  const requested = files.find((file) => file.path === path);
  if (!requested) return;
  const handles = new Set<FileHandle>();
  try {
    let selected;
    for (const file of files) {
      const handle = await open(join(dir, file.name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      handles.add(handle);
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size <= file.prefix.length) return;
      const header = Buffer.alloc(file.prefix.length);
      await handle.read(header, 0, header.length, 0);
      if (!header.equals(file.prefix)) return;
      if (file === requested) selected = { handle, size: stat.size };
    }
    if (!selected) return;
    // HEAD closes both handles here. GET transfers one to a stream that closes on completion or cancellation.
    const body = head ? null : selected.handle.readableWebStream({ autoClose: true });
    if (body) handles.delete(selected.handle);
    return { name: requested.name, type: requested.type, size: selected.size, body };
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) return;
    throw error;
  } finally {
    await Promise.all([...handles].map((handle) => handle.close()));
  }
}
