import node from '@astrojs/node';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';

/**
 * The open-source notices (scripts/notices.ts) are written before every build, check or dev run,
 * whatever starts it (pnpm build, the deploy, a content Release): the page imports their list.
 */
const notices = {
  name: 'hwdojo-notices',
  hooks: {
    'astro:config:setup': () => {
      execFileSync(process.execPath, [fileURLToPath(new URL('./scripts/notices.ts', import.meta.url))], { stdio: 'inherit' });
    },
  },
};

// Static output only: public pages are complete HTML per Release (ADR 0005),
// served by the Hono server (ADR 0006). The one exception is the admin's Exact preview
// (ticket #145/#146), rendered on request by the same components through the Node adapter in
// middleware mode; its bundle is written outside dist so it is never served as a file.
export default defineConfig({
  output: 'static',
  adapter: node({ mode: 'middleware' }),
  integrations: [notices],
  site: 'https://hwdojo.com',
  trailingSlash: 'never',
  build: { format: 'directory', client: './', server: '../dist-server' },
  // Never inline a script: the Content Security Policy allows only scripts from our own origin
  // ('self', no 'unsafe-inline'), and Vite would inline any page script under 4 KB.
  vite: { build: { assetsInlineLimit: 0 } },
});
