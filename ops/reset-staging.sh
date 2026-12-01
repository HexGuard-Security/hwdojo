#!/usr/bin/env bash
# Empties staging's data (keeps the schema and migrations). Fixture content lives in
# git, so a reset staging re-seeds itself on the next request. Staging only.
#   ops/reset-staging.sh      (as hwdojo-deploy)
source "$(dirname "$0")/lib.sh"
set -a
source "$ETC/staging.deploy.env"
set +a
export PATH="$NODE_DIR/bin:$PATH"
read -r -p "Delete ALL data in hwdojo_staging? Type 'reset staging': " answer
[ "$answer" = "reset staging" ] || { echo "cancelled"; exit 1; }
NODE_PATH="$(cd "$(dirname "$0")/.." && pwd)/apps/server/node_modules" node -e '
const pg = require("pg");
const c = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
(async () => {
  await c.connect();
  const { rows } = await c.query("select tablename from pg_tables where schemaname = $1", ["public"]);
  if (rows.length) await c.query("truncate " + rows.map((r) => `"${r.tablename}"`).join(", ") + " restart identity cascade");
  console.log(`emptied ${rows.length} tables`);
  await c.end();
})();
' --input-type=commonjs
