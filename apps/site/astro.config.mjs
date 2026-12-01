import { defineConfig } from 'astro/config';

// Static output only: public pages are complete HTML per Release (ADR 0005),
// served by the Hono server (ADR 0006).
export default defineConfig({
  output: 'static',
  site: 'https://hwdojo.com',
  trailingSlash: 'never',
  build: { format: 'directory' },
});
