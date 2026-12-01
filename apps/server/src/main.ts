import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createDatabase } from './db.ts';

const config = loadConfig();
const database = createDatabase(config.databaseUrl);
const app = createApp({ database, staticDir: config.staticDir });

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(JSON.stringify({ msg: 'listening', host: config.host, port: info.port }));
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => {
      void database.close().then(() => process.exit(0));
    });
  });
}
