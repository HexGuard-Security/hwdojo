import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A minimal stand-in for the Astro build output. */
export function makeStaticDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hwdojo-static-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>hwdojo</title><h1>Home</h1>');
  writeFileSync(join(dir, '404.html'), '<!doctype html><title>Not found</title><h1>Not found</h1>');
  writeFileSync(join(dir, '500.html'), '<!doctype html><title>Something went wrong</title><h1>Something went wrong</h1><a href="/__hwdojo_retry__">Try Again</a>');
  mkdirSync(join(dir, 'paths'));
  writeFileSync(join(dir, 'paths', 'index.html'), '<!doctype html><title>Paths</title><h1>Paths</h1>');
  mkdirSync(join(dir, 'pricing'));
  writeFileSync(join(dir, 'pricing', 'index.html'), '<!doctype html><title>Pricing</title><h1>Pricing</h1>');
  mkdirSync(join(dir, '_astro'));
  writeFileSync(join(dir, '_astro', 'app.abc123.js'), 'console.log(1)');
  return dir;
}

/** A minimal stand-in for the hw101 Astro build output. */
export function makeHw101StaticDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hw101-static-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>HW101</title><h1>HW101 home</h1>');
  writeFileSync(join(dir, '404.html'), '<!doctype html><title>Not found · HW101</title><h1>HW101 not found</h1>');
  writeFileSync(join(dir, '500.html'), '<!doctype html><title>Something went wrong · HW101</title><h1>HW101 error</h1>');
  mkdirSync(join(dir, 'villages'));
  writeFileSync(join(dir, 'villages', 'index.html'), '<!doctype html><title>Villages · HW101</title><h1>Villages</h1>');
  mkdirSync(join(dir, '_astro'));
  writeFileSync(join(dir, '_astro', 'a.js'), 'console.log(1)');
  return dir;
}
