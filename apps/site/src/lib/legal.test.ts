import { expect, it } from 'vitest';
import { policyVersions } from './legal.ts';

const versions = [{ effective: '2027-02-01' }, { effective: '2026-12-17' }, { effective: '2026-12-01' }];

it('keeps a dated change apart until its day, then puts it in effect', () => {
  expect(policyVersions(versions, '2027-01-31')).toEqual({ upcoming: [versions[0]], current: versions[1], earlier: [versions[2]] });
  expect(policyVersions(versions, '2027-02-01')).toEqual({ upcoming: [], current: versions[0], earlier: [versions[1], versions[2]] });
});
