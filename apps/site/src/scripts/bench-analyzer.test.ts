import type { BenchEvent } from '@hwdojo/bench';
import { t as message, type MessageKey } from '@hwdojo/shared';
import { describe, expect, it } from 'vitest';
import { measurements } from './bench-analyzer.ts';

type Capture = Extract<BenchEvent, { type: 'capture' }>;

const t = (key: string, vars?: Record<string, string>) => message(key as MessageKey, vars);
const spi: Capture = {
  type: 'capture', tool: 'logic-analyzer', channel: 'U3-1', grounded: true, idle: 1, durationUs: 100, edges: [], measurements: null, decoder: 'spi', decoded: 'CS↓ CS↑', at: 0,
};

describe('SPI measurements table', () => {
  it('adds a row for each shortened transaction, and none otherwise', () => {
    const rows = measurements(spi, t);
    expect(rows).toHaveLength(2);
    const shortened = [{ transaction: 1, shown: 16, total: 20 }, { transaction: 2, shown: 16, total: 2_097_156 }];
    expect(measurements({ ...spi, shortened }, t)).toEqual([
      ...rows,
      ['Shortened', 'Transaction 1: first 16 of 20 bytes shown'],
      ['Shortened', 'Transaction 2: first 16 of 2,097,156 bytes shown'],
    ]);
  });
});
