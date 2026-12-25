import { describe, expect, it } from 'vitest';
import { jsonLd } from './seo.ts';

describe('jsonLd', () => {
  it("escapes '<', so text can't close the script element, and still parses to the same text", () => {
    const teaches = ['Read </script><script>alert(1)</script> as text', 'Compare a < b'];
    const json = jsonLd({ '@type': 'LearningResource', teaches });
    expect(json).not.toContain('<');
    expect(JSON.parse(json)).toEqual({ '@context': 'https://schema.org', '@type': 'LearningResource', teaches });
  });
});
