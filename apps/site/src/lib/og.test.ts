import { describe, expect, it } from 'vitest';
import { OG, type OgCard, ogPng, ogSvg, titleStyle, ogUrl } from './og.ts';

/** Width and height from a PNG's IHDR chunk. */
const size = (png: Buffer) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });

const KINDS: [string, OgCard][] = [
  ['site', { kind: 'Hardware hacking, hands-on', title: 'Open a real board in your browser, and learn to take it apart.', subtitle: 'Paths, Lessons and Labs on emulated boards' }],
  ['Path', { kind: 'Path', title: 'Wired interfaces', subtitle: 'Certified Hardware Hacker · 5 Items' }],
  ['Lesson', { kind: 'Lesson', title: 'Debug ports: JTAG and SWD', subtitle: 'Wired interfaces · Certified Hardware Hacker' }],
  ['Lab · Free', { kind: 'Lab · Free', title: 'Find and talk to a UART console', subtitle: 'hwdojo-cam IP camera · 30 min', lab: true }],
  ['Lab · Paid', { kind: 'Lab · Paid', title: 'Dump a locked device over SWD', subtitle: 'SecureGate access controller (RP2040) · 35 min', lab: true }],
];

describe('the social card', () => {
  it.each(KINDS)('%s renders a 1200×630 PNG', async (_kind, card) => {
    const png = await ogPng(card);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(size(png)).toEqual({ width: 1200, height: 630 });
  });

  it('carries the logo and the kind label; Labs end in the scope strip, others in a Signal rule', async () => {
    const lesson = await ogSvg(KINDS[2]![1], { embedFont: false });
    const lab = await ogSvg(KINDS[4]![1], { embedFont: false });
    for (const [svg, kind] of [[lesson, 'Lesson'], [lab, 'Lab · Paid']] as const) {
      expect(svg).toContain('<image'); // the mark and wordmark
      expect(svg).toContain(`>${kind.split(' ')[0]!.toUpperCase()}<`); // satori sets each word on its own
      expect(svg).toContain('fill="#121212"'); // the Ink panel
    }
    expect(lab).toContain('fill="#000000"'); // the scope strip, on Void
    expect(lesson).not.toContain('fill="#000000"');
    expect(lesson).toContain('fill="#ff5a1f"'); // the rule
  });
});

describe('titles', () => {
  it('shrink as they grow: 76 px, then 64 px, then 56 px, and very long ones are cut with an ellipsis', () => {
    expect(titleStyle('Wired interfaces').size).toBe(76);
    expect(titleStyle('x'.repeat(60)).size).toBe(64);
    expect(titleStyle('x'.repeat(100)).size).toBe(56);
    const cut = titleStyle('word '.repeat(40));
    expect(cut.text.length).toBeLessThanOrEqual(108);
    expect(cut.text.endsWith('…')).toBe(true);
  });

  const cardRight = OG.width - OG.margin - OG.padding.x;
  const endingTop = (lab: boolean) => OG.height - OG.margin - OG.padding.y - (lab ? OG.ending.lab : OG.ending.rule);

  for (const lab of [false, true]) {
    it(`never overflow the card${lab ? ' (Lab, above the scope strip)' : ''}`, async () => {
      const title = 'Extracting and patching firmware on a locked microcontroller through its single wire debug port, step by step, with notes';
      const subtitle = 'A very long subtitle about the board and its processor that would run past the edge of the card if nothing stopped it';
      const svg = await ogSvg({ kind: 'Lesson', title, subtitle, lab }, { embedFont: false });
      const texts = [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)" width="([\d.]+)"[^>]*font-size="(\d+)"[^>]*>([^<]*)</g)].map((m) => ({
        x: Number(m[1]), y: Number(m[2]), width: Number(m[3]), size: Number(m[4]), text: m[5]!,
      }));
      const titleLines = new Set(texts.filter((t) => t.size === titleStyle(title).size).map((t) => t.y));
      expect(titleLines.size).toBeLessThanOrEqual(3);
      for (const t of texts.filter((t) => t.text.trim())) {
        expect(t.x + t.width, `"${t.text}" runs off the right edge`).toBeLessThanOrEqual(cardRight + 1);
        expect(t.y, `"${t.text}" runs into the card's ending`).toBeLessThan(endingTop(lab));
      }
    });
  }
});

it('publishes each page’s preview at its own address', () => {
  expect(ogUrl('/')).toBe('/og/site.png');
  expect(ogUrl('/paths/wired-interfaces')).toBe('/og/paths/wired-interfaces.png');
});
