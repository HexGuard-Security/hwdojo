export const TEMPLATE_DB = 'hwdojo_test_template';

/** Connection URL with rights to create databases on the dev/test cluster (:5433). */
export function adminUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('TEST_DATABASE_URL is not set: integration tests need the dev/test Postgres cluster (:5433)');
  }
  return url;
}

export function withDatabase(name: string): string {
  const url = new URL(adminUrl());
  url.pathname = `/${name}`;
  return url.toString();
}
