import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import {
  DEFAULT_ERRANDS,
  expect,
  mapIdle,
  minutes,
  settled,
  STAIRS_URL,
  summary,
  tableText,
  test,
  tryExample,
} from './helpers';

const NUMBER = /^(<1|\d+)$/;

test('1. Try an example: three columns, six errands with minutes, and a summary', async ({ page }) => {
  await tryExample(page);
  await expect(page.locator('table.compare thead .column-head')).toHaveCount(3);
  for (const errand of DEFAULT_ERRANDS) {
    const cells = await minutes(page, errand);
    expect(cells, errand).toHaveLength(3);
    for (const cell of cells) expect(cell, errand).toMatch(NUMBER);
  }
  await expect(summary(page)).toContainText(/closest for \d of 6 errands/);
  // The table fits the screen: nothing scrolls sideways.
  const overflow = await page.locator('.panel').evaluate((panel) => panel.scrollWidth - panel.clientWidth);
  expect(overflow).toBe(0);
  // Only the panel scrolls: the page cannot push the map off screen.
  const pageOverflow = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  expect(pageOverflow).toBeLessThanOrEqual(0);
  // The first rows of numbers show without scrolling, on a phone too.
  await expect(page.locator('tr[data-errand="pharmacy"] .minutes').first()).toBeInViewport();
  // The narrowest phones still need no sideways scrolling.
  await page.setViewportSize({ width: 320, height: 700 });
  expect(await page.locator('.panel').evaluate((panel) => panel.scrollWidth - panel.clientWidth)).toBe(0);
});

test('2. Typing "402 43rd" and picking a suggestion gives a single column', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('combobox').fill('402 43rd');
  await page.getByRole('option', { name: '402 43rd Ave' }).click();
  await settled(page);
  await expect(page.locator('table.compare thead .column-head')).toHaveCount(1);
  expect(await minutes(page, 'grocery')).toEqual(['7']);
  await expect(summary(page)).toContainText(/\d of 6 errands within 10 minutes/);
  await expect(page.locator('.count').first()).toContainText('within 10 min');
});

test('3. Place search finds the Ferry Building, and parks where they really are', async ({ page }) => {
  await page.goto('./');
  const input = page.getByRole('combobox');
  await input.fill('Dolores Park');
  await expect(page.getByRole('option').first()).toHaveText('Mission Dolores ParkPark');
  await input.fill('Ferry Building');
  await page.getByRole('option', { name: /^Ferry Building/ }).first().click();
  await settled(page);
  await expect(page.locator('.column-head')).toContainText('Ferry Building');
});

test('4. Avoid stairs lengthens the walk at the Filbert Steps, and off restores it', async ({ page }) => {
  await page.goto(STAIRS_URL);
  await settled(page);
  const stairs = page.getByRole('switch', { name: 'Avoid stairs' });
  expect(await minutes(page, 'gym')).toEqual(['3']);
  await stairs.check();
  await expect.poll(() => minutes(page, 'gym')).toEqual(['10']);
  await stairs.uncheck();
  await expect.poll(() => minutes(page, 'gym')).toEqual(['3']);
});

test('5. Reloading the URL reproduces the same table', async ({ page }) => {
  await tryExample(page);
  await page.getByRole('radio', { name: 'Relaxed' }).check({ force: true });
  await page.getByRole('switch', { name: 'Avoid stairs' }).check();
  await page.getByText('Choose errands').click();
  await page.getByRole('button', { name: 'Library' }).click();
  // A column may well say "None within 20 min", so count finished cells.
  await expect(page.locator('tr[data-errand="library"] :is(.minutes, .none)')).toHaveCount(3);
  const before = await tableText(page);
  const url = page.url();
  expect(url).toContain('stairs=avoid');
  await page.reload();
  await settled(page);
  expect(page.url()).toBe(url);
  await expect.poll(() => tableText(page)).toBe(before);
});

/** Presses Tab until the wanted control has focus. */
async function tabTo(page: Page, name: RegExp) {
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    const label = await page.evaluate(() => {
      const element = document.activeElement as HTMLInputElement;
      return element.getAttribute('aria-label') ?? element.labels?.[0]?.textContent ?? element.textContent ?? '';
    });
    if (name.test(label)) return;
  }
  throw new Error(`Tab never reached ${name}`);
}

test('6. Keyboard only: add addresses, change a setting and open a walk', async ({ page }) => {
  await page.goto('./');
  await tabTo(page, /Where might you live/);
  await page.keyboard.type('2000 Fillmore');
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await settled(page);
  await page.keyboard.type('3420 20th St');
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('.column-head')).toHaveCount(2);
  await settled(page);
  await tabTo(page, /Avoid stairs/);
  await page.keyboard.press('Space');
  await expect(page.getByRole('switch')).toBeChecked();
  await tabTo(page, /^Grocery from A/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('complementary', { name: 'Selected place' })).toBeVisible();
  await expect(page.locator('.map')).toHaveAttribute('data-path', 'true');
});

test('a map click drops a labelled pin, and a cell tap draws its walk', async ({ page }) => {
  await tryExample(page);
  await page.getByRole('button', { name: /^Remove C/ }).click();
  await mapIdle(page);
  // The middle of the view lies between the two addresses, inside the city.
  await page.locator('.map-canvas').click();
  // A tap only asks; nothing is added until the reader says so.
  const confirm = page.getByRole('dialog', { name: 'Add this spot' });
  await expect(confirm).toContainText('Add this spot as an address?');
  await expect(page.locator('.column-head')).toHaveCount(2);
  await confirm.getByRole('button', { name: 'Add' }).click();
  await expect(confirm).toBeHidden();
  await expect(page.locator('.column-head')).toHaveCount(3);
  await expect(page.locator('.column-head').last()).toContainText(/Pin/);
  await settled(page);
  await page.getByRole('button', { name: /^Park from A/ }).click();
  await expect(page.locator('.map')).toHaveAttribute('data-path', 'true');
  await expect(page.locator('.destination')).toBeAttached();
});

test('7. Everything loads from the site’s own folder: no 404s, no console errors', async ({ page, baseURL }) => {
  // "http://host/" at the root, "http://host/doorstep/" in the subpath project.
  const root = new URL(baseURL!).href;
  const seen: string[] = [];
  page.context().on('request', (request) => {
    if (request.url().startsWith(`${new URL(root).origin}/`)) seen.push(request.url());
  });
  await tryExample(page);
  await mapIdle(page);
  expect(seen.filter((url) => !url.startsWith(root))).toEqual([]);
  // The routing worker, its data, a search shard and MapLibre's three modules.
  for (const part of [
    /assets\/worker-[\w-]+\.js$/,
    /data\/[\d.-]+\/graph\.bin$/,
    /data\/[\d.-]+\/addr\/index\.json$/,
    /assets\/maplibre\/maplibre-gl\.mjs$/,
    /assets\/maplibre\/maplibre-gl-shared\.mjs$/,
    /assets\/maplibre\/maplibre-gl-worker\.mjs$/,
  ]) {
    expect(seen.some((url) => part.test(url)), String(part)).toBe(true);
  }
  // Writing the state to the address bar keeps the folder.
  expect(new URL(page.url()).pathname).toBe(new URL(root).pathname);
  // The console and failed-request checks run on every test (helpers.ts).
});

test('an address marker focuses its walkshed and adds nothing', async ({ page }) => {
  await tryExample(page);
  await mapIdle(page);
  await expect(page.locator('.legend')).toContainText('Walk from A');
  await page.getByRole('button', { name: 'Show the walk from B' }).click();
  await expect(page.locator('.legend')).toContainText('Walk from B');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.column-head')).toHaveCount(3);
});

/** Sizes and collisions of every next-nearest button in the table. */
const nextButtons = (page: Page) =>
  page.locator('table.compare').evaluate((table) => {
    const boxes = [...table.querySelectorAll('button')].map((button) => ({
      next: button.classList.contains('next'),
      box: button.getBoundingClientRect(),
    }));
    const next = boxes.filter((b) => b.next);
    return {
      count: next.length,
      small: next.filter((b) => b.box.width < 44 || b.box.height < 44).length,
      overlapping: next.filter((a) =>
        boxes.some(
          (b) =>
            a !== b &&
            a.box.left < b.box.right - 0.5 &&
            b.box.left < a.box.right - 0.5 &&
            a.box.top < b.box.bottom - 0.5 &&
            b.box.top < a.box.bottom - 0.5,
        ),
      ).length,
      // Nor may it spill out of its own column.
      spilling: [...table.querySelectorAll('.next')].filter((button) => {
        const own = button.getBoundingClientRect();
        const cell = button.closest('td')!.getBoundingClientRect();
        return (
          own.left < cell.left - 0.5 ||
          own.right > cell.right + 0.5 ||
          own.top < cell.top - 0.5 ||
          own.bottom > cell.bottom + 0.5
        );
      }).length,
    };
  });

test('on a phone, next-nearest is a 44px target that overlaps nothing', async ({ page }) => {
  const check = async (columns: number) => {
    await expect(page.locator('.column-head')).toHaveCount(columns);
    await settled(page);
    const buttons = await nextButtons(page);
    expect(buttons.count, `${columns} columns`).toBeGreaterThan(0);
    expect(buttons, `${columns} columns`).toMatchObject({ small: 0, overlapping: 0, spilling: 0 });
  };
  await page.setViewportSize({ width: 390, height: 844 });
  await tryExample(page);
  await check(3);
  await page.getByRole('button', { name: /^Remove C/ }).click();
  await check(2);
  await page.getByRole('button', { name: /^Remove B/ }).click();
  await check(1);
});

test('a failed data load says so and Retry recovers', async ({ page, problems }) => {
  await page.route('**/graph.bin', (route) => route.fulfill({ status: 500 }));
  await page.goto('./?o=37.780000,-122.502000,Somewhere');
  await expect(page.getByText('The walking network did not load.')).toBeVisible();
  await page.unroute('**/graph.bin');
  await page.getByRole('button', { name: 'Retry' }).click();
  await settled(page);
  problems.length = 0; // the failure above was on purpose
});

test('8. axe finds no serious or critical problem', async ({ page }) => {
  const scan = async (state: string) => {
    const { violations } = await new AxeBuilder({ page }).analyze();
    const severe = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(severe.map((v) => `${state}: ${v.id} ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
  };
  await page.goto('./');
  await mapIdle(page);
  await scan('landing');
  await page.getByRole('combobox').fill('402 43rd');
  await expect(page.getByRole('listbox')).toBeVisible();
  await scan('suggestions');
  await page.goto('./');
  await page.getByRole('button', { name: 'Try an example' }).click();
  await settled(page);
  await page.getByRole('button', { name: /^Grocery from A/ }).click();
  await page.getByText('Choose errands').click();
  await mapIdle(page);
  await scan('compare');
});

test('9. Worker timing log', async ({ page, isMobile }, info) => {
  const timings: string[] = [];
  page.on('console', (message) => {
    if (message.text().startsWith('[doorstep] dijkstra')) timings.push(message.text());
  });
  if (isMobile) {
    // Chromium throttles the page's main thread; it may not slow the worker.
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  }
  const started = Date.now();
  await tryExample(page);
  const elapsed = Date.now() - started;
  await expect.poll(() => timings.length).toBeGreaterThanOrEqual(3);
  const throttle = isMobile ? '4x CPU throttle' : 'no throttle';
  console.log(`\n[${info.project.name}, ${throttle}] load to three columns: ${elapsed} ms`);
  for (const line of timings.slice(0, 3)) {
    console.log(`  ${line}`);
    expect(Number(/: ([\d.]+) ms/.exec(line)![1])).toBeLessThan(60);
  }
});
