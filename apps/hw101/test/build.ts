import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** Builds the hw101 site once per run; every test reads the files in dist. */
export default function setup(): void {
  const cwd = fileURLToPath(new URL('..', import.meta.url));
  execFileSync(process.execPath, [fileURLToPath(new URL('../node_modules/astro/bin/astro.mjs', import.meta.url)), 'build'], {
    cwd,
    stdio: 'inherit',
    // Cloudflare's published always-pass test site key, so the invite page renders its Turnstile box.
    env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1', PUBLIC_TURNSTILE_SITE_KEY: '1x00000000000000000000AA' },
  });
}
