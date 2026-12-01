import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import type { ServerManifest } from './model.ts';

const SCANNED = new Set(['.html', '.js', '.mjs', '.json', '.txt', '.xml', '.css']);

/**
 * Server-only material that must never appear in static output. Explanations
 * are prose, so finding one is a reliable sign of a leak. (Answers to single
 * and multiple questions are option ids, which are public by design, and short
 * answers can legitimately appear in a Lesson's text, so they aren't scanned.)
 */
export function secretsOf(manifest: ServerManifest): { label: string; text: string }[] {
  const explanations = Object.entries(manifest.checkpoints).flatMap(([lesson, { questions }]) =>
    questions.map((q) => ({ label: `${lesson} question "${q.id}" explanation`, text: q.explanation })),
  );
  // Bench-only Step material: hints, and each Step body's text (tags stripped).
  const steps = (manifest.labs ?? []).flatMap((lab) =>
    lab.steps.flatMap((s) => [
      ...s.hints.map((h, i) => ({ label: `${lab.slug} Step "${s.slug}" hint ${i + 1}`, text: h })),
      { label: `${lab.slug} Step "${s.slug}" body`, text: s.html.replace(/<[^>]+>/g, '').trim().split('\n')[0] ?? '' },
    ]),
  );
  return [...explanations, ...steps];
}

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* files(full);
    else if (SCANNED.has(extname(name))) yield full;
  }
}

/** Returns one message per leak found under `outDir`. */
export function findLeaks(outDir: string, manifest: ServerManifest): string[] {
  const secrets = secretsOf(manifest).filter((s) => s.text.trim().length >= 12);
  const leaks: string[] = [];
  for (const file of files(outDir)) {
    const content = readFileSync(file, 'utf8');
    for (const s of secrets) if (content.includes(s.text)) leaks.push(`${relative(outDir, file)} contains ${s.label}`);
  }
  return leaks;
}
