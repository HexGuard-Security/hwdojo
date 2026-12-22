import { expect, test, type Locator } from '@playwright/test';

const labs = [
  { slug: 'blink-serial', tools: [], steps: 3 },
  { slug: 'uart-console', tools: ['UART adapter', 'Multimeter', 'Logic analyzer'], steps: 6 },
  { slug: 'swd-dump', tools: ['SWD probe', 'Multimeter'], steps: 7 },
];

async function expectPreview(preview: Locator) {
  await expect(preview).toBeVisible();
  // An empty SVG viewport (for example, a broken symbol reference) can still be visible.
  const drawn = await preview.evaluate((root) => {
    const images = root instanceof SVGSVGElement ? [root] : Array.from(root.querySelectorAll('svg'));
    return images.some((svg) => {
      const box = svg.getBBox();
      const rect = svg.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && rect.width > 0 && rect.height > 0;
    });
  });
  expect(drawn, 'The preview should contain rendered artwork').toBe(true);
  // Reused Bench controls must stay out of the keyboard path, even when they have a tabindex.
  const focusable = await preview.evaluate((root) =>
    Array.from(root.querySelectorAll<HTMLElement | SVGElement>('a[href], button, input, select, textarea, [tabindex]')).some((control) => {
      control.focus({ preventScroll: true });
      return document.activeElement === control;
    }),
  );
  expect(focusable).toBe(false);
}

for (const [device, viewport] of Object.entries({ desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } })) {
  test.describe(device, () => {
    test.use({ viewport });

    for (const { slug, tools, steps } of labs) {
      test(`${slug} shows the objective, equipment and one way to open the Bench`, async ({ page }) => {
        await page.goto(`/labs/${slug}`);
        const main = page.getByRole('main');
        const objective = main.locator('[data-lab-objective]');
        await expect(objective).toBeVisible();
        await expect(objective).toHaveText(/\S/);

        const action = { name: 'Open the Bench', exact: true };
        await expect(page.getByRole('link', action).filter({ visible: true })).toHaveCount(1);
        const container = device === 'desktop' ? page.getByRole('banner') : main;
        await expect(container.getByRole('link', action)).toHaveAttribute('href', `/labs/${slug}/bench`);

        await expectPreview(main.locator('[data-board-preview]'));
        const instruments = main.locator('[data-tool-preview]');
        await expect(instruments).toHaveCount(tools.length);
        for (const name of tools) await expectPreview(instruments.filter({ hasText: name }));
        if (slug === 'blink-serial') {
          await expect(main.getByText('Arduino Uno (ATmega328P)')).toBeVisible();
          await expect(main.getByText(/USB serial/i).first()).toBeVisible();
        }
        const notice = main.getByText(/needs a Pass/i);
        if (slug === 'swd-dump') await expect(notice).toBeVisible();
        else await expect(notice).toHaveCount(0);
        await expect(main.getByRole('heading', { name: 'What you’ll learn' })).toBeVisible();
        const titles = main.getByRole('region', { name: 'Steps' }).getByRole('listitem');
        await expect(titles).toHaveCount(steps);
        await expect(titles).toHaveText(Array.from({ length: steps }, () => /\S/));
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      });
    }
  });
}
