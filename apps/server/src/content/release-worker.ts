/**
 * The content-release worker (ADR 0009; ticket #143), on the server as hwdojo-deploy:
 *   release-worker.ts run --env staging|prod
 *     (every 30 s from hwdojo-<env>-content-release.timer) publishes scheduled Publishes that are due
 *     (#150), then runs a requested rollback, or a content Release that's due, through
 *     ops/content-release.sh and ops/rollback.sh, and records the result.
 *   release-worker.ts record-code --sha <commit> --dir <release folder>
 *     (ops/deploy.sh, after its health check) records a code Release going live.
 * Uses DATABASE_URL, or MIGRATION_DATABASE_URL from the deploy environment file.
 */
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { systemClock } from '@hwdojo/shared';
import { createDatabase } from '../db.ts';
import { publishCheck } from './admin.ts';
import { type Builder, Releases } from './releases.ts';
import { Schedules } from './schedules.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { env: { type: 'string' }, sha: { type: 'string' }, dir: { type: 'string' } } });
const url = process.env.DATABASE_URL ?? process.env.MIGRATION_DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL (or MIGRATION_DATABASE_URL) is required');
  process.exit(2);
}
const ops = resolve(import.meta.dirname, '../../../../ops');

/** Runs a script, streaming its output to our log; resolves to its exit code and last lines. */
function run(script: string, args: string[]): Promise<{ code: number; lines: string[] }> {
  return new Promise((done) => {
    const lines: string[] = [];
    const child = spawn('bash', [resolve(ops, script), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    const keep = (chunk: Buffer, to: NodeJS.WriteStream) => {
      to.write(chunk);
      for (const l of chunk.toString().split('\n')) if (l.trim()) lines.push(l.trim());
      if (lines.length > 200) lines.splice(0, lines.length - 200);
    };
    child.stdout.on('data', (c: Buffer) => keep(c, process.stdout));
    child.stderr.on('data', (c: Buffer) => keep(c, process.stderr));
    child.on('close', (code) => done({ code: code ?? 1, lines }));
  });
}
// Escape codes from log() make poor error messages.
const ESC = String.fromCharCode(27);
const plain = (s: string) => s.split(ESC).map((part, i) => (i === 0 ? part : part.replace(/^\[[0-9;]*m/, ''))).join('');

const database = createDatabase(url);
const releases = new Releases(database.db, systemClock);
let exitCode = 0;
try {
  if (positionals[0] === 'record-code') {
    if (!values.sha || !values.dir) throw new Error('usage: release-worker.ts record-code --sha <commit> --dir <release folder>');
    const id = await releases.recordCode(values.sha, values.dir);
    console.log(`recorded code Release ${id} (${values.sha.slice(0, 12)})`);
  } else if (positionals[0] === 'run') {
    const env = values.env;
    if (env !== 'staging' && env !== 'prod') throw new Error('usage: release-worker.ts run --env staging|prod');
    const builder: Builder = {
      async build(r) {
        const { code, lines } = await run('content-release.sh', [env, String(r.id)]);
        const dir = lines.find((l) => l.startsWith('RELEASE_DIR='))?.slice('RELEASE_DIR='.length);
        if (code === 0 && dir) return { ok: true, releaseDir: dir };
        return { ok: false, error: plain(lines.at(-1) ?? `content-release.sh exited with ${code}`) };
      },
      async rollback() {
        const { code, lines } = await run('rollback.sh', [env]);
        return code === 0 ? { ok: true } : { ok: false, error: plain(lines.at(-1) ?? `rollback.sh exited with ${code}`) };
      },
    };
    // Scheduled Publishes first, so one that's due joins the Release about to be built.
    const contentDir = resolve(process.env.CONTENT_DIR ?? resolve(import.meta.dirname, '../../../../content'));
    const scheduled = await new Schedules(database.db, systemClock).runDue(releases, (ids) => publishCheck(database.db, contentDir, ids));
    for (const s of scheduled) console.log(`scheduled Publish of item ${s.itemId}: ${s.result}`);
    const result = await releases.runDue(builder);
    if (result !== 'idle') console.log(`content-release worker (${env}): ${result}`);
    if (result === 'failed' || result === 'rollback-failed') exitCode = 1;
  } else {
    throw new Error('usage: release-worker.ts run --env staging|prod | record-code --sha <commit> --dir <folder>');
  }
} catch (error) {
  console.error(String(error instanceof Error ? error.message : error));
  exitCode = 2;
} finally {
  await database.close();
}
process.exit(exitCode);
