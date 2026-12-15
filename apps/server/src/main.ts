import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { hostRouter } from './hosts.ts';
import { createHw101App } from './hw101/app.ts';
import { HW101_REDIRECTS } from './hw101/redirects.ts';
import { loadConfig } from './config.ts';
import { createDatabase } from './db.ts';
import { createServices } from './services.ts';

const config = loadConfig();
const database = createDatabase(config.databaseUrl);
const { hw101: hw101Services, ...services } = await createServices(config, database);
const hwdojo = createApp({ ...services, staticDir: config.staticDir });

// hw101.me (ADR 0009) is served when its build is there. Without it, hwdojo.com still serves
// (ops/deploy.sh refuses a release that lacks it, so this only happens in local runs).
const hw101Built = existsSync(join(config.hw101.staticDir, 'index.html'));
if (!hw101Built) console.log(JSON.stringify({ msg: 'hw101 build missing: serving hwdojo only', staticDir: config.hw101.staticDir }));
const app = hw101Built
  ? hostRouter({
      hw101Host: config.hw101.host,
      hwdojo,
      hw101: createHw101App({
        staticDir: config.hw101.staticDir,
        redirects: HW101_REDIRECTS,
        invite: hw101Services.invite,
        ...(services.canonicalHost ? { canonicalHost: config.hw101.host } : {}),
        indexable: services.indexable ?? true,
        ...(services.errorReportingOrigin ? { errorReportingOrigin: services.errorReportingOrigin } : {}),
        ...(services.reportError ? { reportError: services.reportError } : {}),
      }),
    })
  : hwdojo;

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(JSON.stringify({ msg: 'listening', env: config.appEnv, host: config.host, port: info.port }));
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => {
      void database.close().then(() => process.exit(0));
    });
  });
}
