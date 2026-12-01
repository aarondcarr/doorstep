/** Writes docs/screenshots/<view>-<width>.png at both sizes. */
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, mapIdle, minutes, settled, STAIRS_URL, test, tryExample } from './helpers';

async function shot(page: Page, name: string) {
  await mapIdle(page);
  await page.mouse.move(0, 0);
  const width = page.viewportSize()!.width;
  await page.screenshot({ path: join(import.meta.dirname, `../../docs/screenshots/${name}-${width}.png`) });
}

/** On phones the panel scrolls under the map; bring the comparison to its top. */
async function toTable(page: Page, selector = '.summary') {
  if (page.viewportSize()!.width < 1024) {
    await page.locator(selector).evaluate((element) => element.scrollIntoView({ block: 'start' }));
  }
}

test('landing', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Try an example' })).toBeEnabled();
  await shot(page, 'landing');
});

test('compare', async ({ page }) => {
  await tryExample(page);
  await shot(page, 'compare');
  if (page.viewportSize()!.width < 1024) {
    await toTable(page);
    await shot(page, 'compare-table');
  }
});

test('a map tap asks first', async ({ page }) => {
  await page.goto('./?o=37.780910,-122.504010,402+43rd+Ave');
  await settled(page);
  await mapIdle(page);
  await page.locator('.map-canvas').click({ position: { x: 120, y: 120 } });
  await expect(page.getByRole('dialog', { name: 'Add this spot' })).toBeVisible();
  await shot(page, 'tap-confirm');
});

test('single address', async ({ page }) => {
  await page.goto('./?o=37.780910,-122.504010,402+43rd+Ave');
  await settled(page);
  expect(await minutes(page, 'grocery')).toEqual(['7']);
  await shot(page, 'single');
});

test('stairs off and on', async ({ page }) => {
  await page.goto(STAIRS_URL);
  await settled(page);
  for (const [name, avoid, expected] of [
    ['stairs-off', false, '5'],
    ['stairs-on', true, '12'],
  ] as const) {
    await page.getByRole('switch', { name: 'Avoid stairs' }).setChecked(avoid);
    await expect.poll(() => minutes(page, 'gym')).toEqual([expected]);
    // A second tap would close the details, so open them only once.
    const gym = page.getByRole('button', { name: /^Gym from A/ });
    if ((await gym.getAttribute('aria-expanded')) !== 'true') await gym.click();
    await toTable(page, 'tr[data-errand="coffee"]');
    await shot(page, name);
  }
});

test('a walking path', async ({ page }) => {
  await tryExample(page);
  await page.getByRole('button', { name: /^Laundromat from A/ }).click();
  await toTable(page);
  await expect(page.locator('.map')).toHaveAttribute('data-path', 'true');
  await shot(page, 'path');
});

test('place details', async ({ page }) => {
  await tryExample(page);
  await page.getByRole('button', { name: /^Grocery from A/ }).click();
  await expect(page.getByRole('region', { name: 'Selected place' })).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator('.map')).toHaveAttribute('data-path', 'true');
  await shot(page, 'details');
});
