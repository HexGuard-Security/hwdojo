import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/** Every page template. Add each new template here as it lands. */
const templates = [
  '/',
  '/paths',
  '/paths/fixture-firmware',
  '/paths/fixture-firmware/where-firmware-lives',
  '/paths/fixture-firmware/spi-flash-basics',
  '/paths/fixture-firmware/old-tools',
  '/paths/getting-started',
  '/paths/getting-started/measuring-with-a-multimeter',
  '/paths/getting-started/how-labs-work',
  '/paths/wired-interfaces',
  '/paths/wired-interfaces/uart-consoles',
  '/labs',
  '/labs/blink-serial',
  '/labs/blink-serial/bench',
  '/labs/uart-console',
  '/labs/uart-console/bench',
  '/labs/swd-dump',
  '/labs/swd-dump/bench',
  '/labs/swd-patch',
  '/labs/swd-patch/bench',
  '/articles',
  '/articles/reading-uart-banners',
  '/glossary',
  '/glossary/fixture-uart',
  '/sign-in',
  '/unsubscribe',
  '/pricing',
  '/silicon-breach',
  '/arsenal',
  '/arsenal/shuriken-mk1',
  '/admin',
  '/admin/accounts',
  '/admin/metrics',
  '/admin/content',
  '/admin/releases',
  '/admin/search',
  '/admin/campaigns',
  '/admin/support',
  '/admin/payments',
  '/admin/settings',
  '/contact',
  '/legal/terms',
  '/legal/privacy',
  '/legal/refunds',
  '/accessibility',
  '/account-deleted',
  '/no/such/page',
];

const viewports = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 390, height: 844 },
};

for (const colorScheme of ['light', 'dark'] as const) {
  for (const [device, viewport] of Object.entries(viewports)) {
    test.describe(`${colorScheme}, ${device}`, () => {
      test.use({ colorScheme, viewport });

      for (const path of templates) {
        test(`${path} has no serious or critical axe violations`, async ({ page }) => {
          await page.goto(path);
          const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
          const blocking = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
          expect(
            blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
          ).toEqual([]);
        });
      }
    });
  }
}
