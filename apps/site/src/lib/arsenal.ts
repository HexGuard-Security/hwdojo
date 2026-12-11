/**
 * The Arsenal: hardware hwdojo designs and will sell. SHURIKEN Mk.I is the first and has its own
 * page; the rest are announced as Coming soon, with no page and no link. Copy lives in the message
 * catalogue (arsenal.*, shuriken.*); the images are in public/images/arsenal.
 */
export const ARSENAL_URL = '/arsenal';
export const SHURIKEN_URL = '/arsenal/shuriken-mk1';

/** Tools not yet available, in the order the Arsenal lists them (arsenal.tool.<id> and .text). */
export const COMING_SOON_TOOLS = ['dojo-probe', 'glitcher'] as const;

/**
 * Practice targets: real boards to do the Labs on, most of them physical versions of a Bench Board.
 * `labs` are the slugs of the Labs that run on that Board (checked against content/labs in
 * arsenal.test.ts); a target with none has its Labs still to come. Copy is arsenal.target.<id>.
 */
export const PRACTICE_TARGETS = [
  { id: 'hwdojo-doorlock', labs: ['reverse-the-pin', 'patch-the-check', 'swd-patch', 'flip-a-flag-in-ram', 'find-the-fix', 'skip-the-signature'] },
  { id: 'hwdojo-router', labs: ['spi-flash-dump', 'find-the-hidden-partition', 'config-log', 'dump-to-login', 'verify-the-firmware'] },
  { id: 'hwdojo-keypad', labs: ['i2c-eeprom', 'assess-a-keypad'] },
  { id: 'hwdojo-securegate', labs: ['swd-dump'] },
  { id: 'hwdojo-cam', labs: ['uart-console'] },
  { id: 'hwdojo-door', labs: ['sniff-the-wiegand'] },
  { id: 'hwdojo-node', labs: ['decode-the-can-bus'] },
  { id: 'hwdojo-plug', labs: ['decode-the-nvs'] },
  { id: 'hwdojo-thermostat', labs: ['measure-before-you-connect'] },
  { id: 'glitch-target', labs: [] },
  { id: 'pcb-re-board', labs: [] },
] as const satisfies readonly { id: string; labs: readonly string[] }[];

const IMAGES = '/images/arsenal';

/** One render, at 480 and 960 px wide, as AVIF with a WebP fallback. */
export interface Render {
  avif: string;
  webp: string;
  src: string;
  width: number;
  height: number;
}

function render(name: string, width: number, height: number): Render {
  const set = (ext: string) => `${IMAGES}/${name}-480.${ext} 480w, ${IMAGES}/${name}-960.${ext} 960w`;
  return { avif: set('avif'), webp: set('webp'), src: `${IMAGES}/${name}-960.webp`, width, height };
}

export const SHURIKEN_RENDERS = {
  angle: render('shuriken-mk1', 960, 1099),
  front: render('shuriken-mk1-front', 960, 1703),
  back: render('shuriken-mk1-back', 960, 1693),
  backAngle: render('shuriken-mk1-back-angle', 960, 1080),
  layout: render('shuriken-mk1-layout', 960, 1666),
};

/** Screens from the firmware's desktop emulator, 240 × 240 like the board's display. */
export const SHURIKEN_SCREENS = ['home', 'subghz', 'gpio', 'files', 'settings', 'about'].map((id) => ({ id, src: `${IMAGES}/shuriken-ui-${id}.png` }));

/** The build, from the SHURIKEN repository's roadmap. */
export const SHURIKEN_STEPS = [
  { id: 'design', done: true },
  { id: 'fab', done: true },
  { id: 'ui', done: true },
  { id: 'solder', done: false },
  { id: 'boot', done: false },
  { id: 'i2c', done: false },
  { id: 'peripherals', done: false },
  { id: 'radios', done: false },
  { id: 'ir', done: false },
  { id: 'apps', done: false },
  { id: 'gpio', done: false },
] as const;

export const SHURIKEN_FEATURES = ['subghz', 'lora', 'nfc', '24', 'ir', 'display', 'controls', 'storage', 'feedback', 'expansion', 'power'] as const;
