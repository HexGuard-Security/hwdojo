import { describe, expect, it } from 'vitest';
import { decodeI2c, decodeSpi, decodedText, i2cWaves, spiWaves } from '../src/analyzer.ts';

describe('the logic analyzer', () => {
  it('draws an I2C random read and decodes it back from the edges alone', () => {
    // The 24C02 random read: write the address pointer, repeated START, read two bytes, NACK the last.
    const tx = {
      atUs: 0,
      items: [
        { kind: 'start' as const },
        { kind: 'byte' as const, value: 0x50 << 1, ack: true },
        { kind: 'byte' as const, value: 0x10, ack: true },
        { kind: 'restart' as const },
        { kind: 'byte' as const, value: (0x50 << 1) | 1, ack: true },
        { kind: 'byte' as const, value: 0x48, ack: true },
        { kind: 'byte' as const, value: 0x69, ack: false },
        { kind: 'stop' as const },
      ],
    };
    const { sda, scl, endUs } = i2cWaves([tx], 20);
    expect(endUs).toBeGreaterThan(20);
    expect(decodedText(decodeI2c(sda, scl))).toBe('S 0x50 W ACK 0x10 ACK Sr 0x50 R ACK 0x48 ACK 0x69 NACK P');
  });

  it('decodes nothing useful when SDA and SCL are swapped', () => {
    const { sda, scl } = i2cWaves([{ atUs: 0, items: [{ kind: 'start' }, { kind: 'byte', value: 0xa0, ack: true }, { kind: 'stop' }] }], 0);
    expect(decodedText(decodeI2c(scl, sda))).not.toContain('0x50 W');
  });

  it('draws SPI (mode 0) and decodes MOSI/MISO bytes inside chip select', () => {
    const { cs, clk, mosi, miso } = spiWaves([{ atUs: 0, mosi: [0x9f, 0, 0, 0], miso: [0xff, 0xef, 0x40, 0x15], total: 4 }], 10);
    expect(decodedText(decodeSpi(cs, clk, mosi, miso))).toBe('CS↓ 0x9f/0xff 0x00/0xef 0x00/0x40 0x00/0x15 CS↑');
  });

  it('decodes nothing between bytes when CLK is on the wrong pad', () => {
    const { cs, clk, mosi, miso } = spiWaves([{ atUs: 0, mosi: [0x03, 0, 0, 0], miso: [0xff, 0xff, 0xff, 0xff], total: 4 }], 0);
    expect(decodeSpi(cs, mosi, clk, miso).filter((a) => a.label.includes('/'))).not.toContainEqual(expect.objectContaining({ label: '0x03/0xff' }));
  });
});
