import { describe, expect, it } from 'vitest';
import { ingestOrigin } from './monitoring.ts';

describe('ingestOrigin', () => {
  it('is the DSN host, for the Content Security Policy', () => {
    expect(ingestOrigin('https://abc123@o450.ingest.de.sentry.io/4508')).toBe('https://o450.ingest.de.sentry.io');
  });
});
