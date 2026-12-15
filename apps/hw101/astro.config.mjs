import { defineConfig } from 'astro/config';

// hw101.me (ADR 0009): static HTML per release, served by the hwdojo server for the hw101.me host.
export default defineConfig({
  output: 'static',
  site: 'https://hw101.me',
  trailingSlash: 'never',
  build: { format: 'directory' },
  // Never inline a script: the Content Security Policy allows only scripts from our own origin.
  vite: { build: { assetsInlineLimit: 0 } },
});
