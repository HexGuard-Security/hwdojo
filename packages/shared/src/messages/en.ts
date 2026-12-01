/**
 * The English string catalogue. Every interface string goes through `t()`
 * (ICU MessageFormat), so adding a language later means adding a catalogue,
 * not hunting through the code. Keys are grouped by area with dots.
 */
export const en = {
  'brand.name': 'hwdojo',
  'brand.tagline': "The Hardware Hacker's Workbench",

  'nav.main': 'Main',
  'nav.home': 'Home',
  'nav.paths': 'Paths',
  'nav.labs': 'Labs',
  'nav.skipToContent': 'Skip to content',
  'nav.breadcrumbs': 'Breadcrumbs',

  'landing.title': "hwdojo: the Hardware Hacker's Workbench",
  'landing.description':
    'Learn hardware hacking hands-on: structured Paths of reading, then Labs on an emulated Bench running real firmware.',
  'landing.heading': 'Open a real board in your browser, and learn to take it apart.',
  'landing.lede':
    'Structured Paths of reading, then hands-on Labs on an emulated Bench running the device’s real firmware. Find the UART, dump the flash, recover the Flag.',
  'landing.ctaLab': 'Try the First Lab',
  'landing.ctaPaths': 'Browse Paths',
  'landing.preview.label': 'Preview of a Bench: a circuit board with its serial console output',
  'landing.preview.title': 'UART Console · Bench',
  'landing.read.title': 'Read',
  'landing.read.body': 'Short Lessons that end in a Checkpoint, so you know it stuck.',
  'landing.practise.title': 'Practise',
  'landing.practise.body': 'Every Lab is a Bench: a board, its firmware, and your tools. Nothing to buy or solder.',
  'landing.prove.title': 'Prove it',
  'landing.prove.body': 'Each Lab hides a Flag made just for you. Submit it to complete the Lab.',
  'landing.how': 'How it works',

  'paths.title': 'Paths',
  'paths.empty': 'The first Paths are being written. Check back soon.',
  'labs.title': 'Labs',
  'labs.empty': 'The first Labs are being built. Check back soon.',

  'notFound.title': 'Page not found',
  'notFound.body': 'There’s nothing at this address. It may have moved, or the link may be mistyped.',
  'notFound.home': 'Go to the Home Page',

  'footer.copyright': '© {year} hwdojo. All rights reserved.',
} as const;

export type MessageKey = keyof typeof en;
