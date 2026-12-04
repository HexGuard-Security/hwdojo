import node from '@astrojs/node';
import { defineConfig } from 'astro/config';

// Static output only: public pages are complete HTML per Release (ADR 0005),
// served by the Hono server (ADR 0006). The one exception is the admin's Exact preview
// (ticket #145/#146), rendered on request by the same components through the Node adapter in
// middleware mode; its bundle is written outside dist so it is never served as a file.
export default defineConfig({
  output: 'static',
  adapter: node({ mode: 'middleware' }),
  site: 'https://hwdojo.com',
  trailingSlash: 'never',
  build: { format: 'directory', client: './', server: '../dist-server' },
});
