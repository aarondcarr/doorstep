import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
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
  expect(await minutes(page, 'gym')).toEqual(['5']);
  await stairs.check();
  await expect.poll(() => minutes(page, 'gym')).toEqual(['12']);
  await stairs.uncheck();
  await expect.poll(() => minutes(page, 'gym')).toEqual(['5']);
});

test('4b. The details say how much climb is on the walk', async ({ page }) => {
  await page.goto(STAIRS_URL);
  await settled(page);
  await page.getByRole('button', { name: /^Gym from A/ }).click();
  const detail = page.getByRole('region', { name: 'Selected place' });
  // Words, not just an arrow: a screen reader reads "12 m climb".
  await expect(detail.locator('.hills')).toContainText(/\d+ m (climb|descent)/);
  await expect(detail.locator('.hills [aria-hidden="true"]').first()).toHaveText(/[↑↓]/);
  // The climb itself, on a walk that goes up.
  await page.getByRole('button', { name: /^Pharmacy from A/ }).click();
  await expect(detail.locator('.hills')).toContainText(/\d+ m climb/);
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
  await expect(page.getByRole('region', { name: 'Selected place' })).toBeVisible();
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
  await expect(page.getByRole('region', { name: 'Selected place' })).toBeVisible();
  await scan('compare with the place details open');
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

const detailOf = (page: Page) => page.getByRole('region', { name: 'Selected place' });

/** Where the open details, the tapped cell and its row are in the window. */
const placement = (page: Page) =>
  page.evaluate(() => {
    const detail = document.querySelector('.detail')!;
    const cell = document.querySelector('.cell[aria-expanded="true"]')!;
    const detailRow = detail.closest('tr')!;
    const box = (element: Element) => element.getBoundingClientRect().toJSON() as DOMRect;
    return {
      detail: box(detail),
      cell: box(cell.closest('td')!),
      gap: box(detailRow).top - box(detailRow.previousElementSibling!).bottom,
      under: detailRow.previousElementSibling!.contains(cell),
      spans: box(detailRow).width - box(detail.closest('table')!).width,
      // The sticky letters must not cover the tapped cell.
      headerBottom: box(detail.closest('table')!.tHead!.querySelector('th')!).bottom,
      width: window.innerWidth,
      height: window.innerHeight,
    };
  });

/** Waits for any smooth scroll to finish, then checks the details are in view. */
async function expectInView(page: Page) {
  await expect(detailOf(page)).toBeInViewport({ ratio: 0.99 });
  await expect.poll(async () => (await placement(page)).detail.bottom - page.viewportSize()!.height).toBeLessThanOrEqual(0.5);
  const at = await placement(page);
  expect(at.under).toBe(true);
  expect(Math.abs(at.gap)).toBeLessThanOrEqual(1);
  expect(Math.abs(at.spans)).toBeLessThanOrEqual(2);
  expect(at.detail.left).toBeGreaterThanOrEqual(0);
  expect(at.detail.right).toBeLessThanOrEqual(at.width);
  expect(at.detail.top).toBeGreaterThanOrEqual(0);
  // The tapped cell is whole: below the letters and above its details.
  expect(at.cell.top).toBeGreaterThanOrEqual(at.headerBottom - 1);
  expect(at.cell.bottom).toBeLessThanOrEqual(at.detail.top);
  return at;
}

const cellTop = (cell: Locator) => cell.evaluate((element) => element.closest('td')!.getBoundingClientRect().top);
const panelScroll = (page: Page) => page.locator('.panel').evaluate((panel) => panel.scrollTop);

/** How far the tapped cell moved on screen, beyond what the page scrolled. */
async function drift(page: Page, cell: Locator, tap: () => Promise<void>) {
  const [top, scroll] = [await cellTop(cell), await panelScroll(page)];
  await tap();
  await expectInView(page);
  const scrolled = (await panelScroll(page)) - scroll;
  return { moved: (await cellTop(cell)) - top, scrolled };
}

test('place details open in view under the tapped row, and close back to the cell', async ({ page, isMobile }) => {
  await tryExample(page);
  const cell = page.getByRole('button', { name: /^Grocery from A/ });
  await expect(cell).toHaveAttribute('aria-expanded', 'false');
  const first = await drift(page, cell, () => cell.click());
  // The cell stays put, unless a phone had to scroll to show the details.
  if (!isMobile || !first.scrolled) expect(Math.abs(first.moved)).toBeLessThanOrEqual(2);
  else expect(Math.abs(first.moved + first.scrolled)).toBeLessThanOrEqual(2);
  await expect(cell).toHaveAttribute('aria-expanded', 'true');
  await expect(cell).toHaveAttribute('aria-controls', (await detailOf(page).getAttribute('id'))!);
  await expect(detailOf(page).getByRole('heading')).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(detailOf(page)).toHaveCount(0);
  await expect(cell).toBeFocused();

  // Tapping the time itself works, and a second tap closes.
  await cell.locator('.minutes').click();
  await expectInView(page);
  await cell.click();
  await expect(detailOf(page)).toHaveCount(0);
  await expect(cell).toHaveAttribute('aria-expanded', 'false');

  // Keyboard Enter opens; the cross closes and returns focus.
  await cell.focus();
  await page.keyboard.press('Enter');
  await expectInView(page);
  await page.getByRole('button', { name: 'Close selected place' }).press('Enter');
  await expect(cell).toBeFocused();
});

test('moving the details keeps the tapped cell still, down to the last row', async ({ page }) => {
  await tryExample(page);
  await page.getByRole('button', { name: /^Grocery from A/ }).click();
  await expectInView(page);
  // With no scroll to give back, the cell rises with the table but stays whole.
  await page.getByRole('button', { name: /^Pharmacy from A/ }).click();
  await expect(detailOf(page)).toHaveCount(1);
  await expectInView(page);
  await page.getByRole('button', { name: /^Grocery from A/ }).click();
  await expectInView(page);
  // Scrolled far enough that the details closing above can be given back.
  const other = page.getByRole('button', { name: /^Coffee from B/ });
  await page.locator('.panel').evaluate((panel) => {
    panel.scrollTop = panel.querySelector<HTMLElement>('.detail-row')!.offsetHeight + 40;
  });
  const moved = await drift(page, other, () => other.click());
  await expect(detailOf(page)).toHaveCount(1);
  // Only a reveal at the bottom edge may move it further than the swap itself.
  expect(moved.moved).toBeLessThanOrEqual(2);
  await page.keyboard.press('Escape');

  // A cell at the very bottom of the window: the page scrolls, the cell stays on it.
  const last = page.getByRole('button', { name: /^Gym from C/ });
  await last.evaluate((element) => element.closest('tr')!.scrollIntoView({ block: 'end' }));
  const bottom = await drift(page, last, () => last.click());
  expect(Math.abs(bottom.moved + bottom.scrolled)).toBeLessThanOrEqual(2);
});

/** Hit boxes of the buttons the brief sizes, and any other button they run into. */
const targets = (page: Page) =>
  page.evaluate(() => {
    const all = [...document.querySelectorAll('.panel button')].map((button) => {
      // The cell button is its own box plus the line with the time.
      const parts = [button, ...button.querySelectorAll('.head')].map((part) => part.getBoundingClientRect());
      return { button, boxes: parts.filter((box) => box.width > 1 && box.height > 1) };
    });
    const sized = all.filter(({ button }) => button.matches('.next, .remove, .close'));
    const meets = (a: DOMRect, b: DOMRect) =>
      a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    const overlapping = all.flatMap((a, i) =>
      all
        .slice(i + 1)
        .filter((b) => a.boxes.some((x) => b.boxes.some((y) => meets(x, y))))
        .map((b) => `${a.button.textContent} / ${b.button.textContent}`),
    );
    return {
      kinds: ['next', 'remove', 'close'].map((kind) => sized.filter((t) => t.button.classList.contains(kind)).length),
      small: sized.filter(({ boxes }) => boxes[0].width < 43.9 || boxes[0].height < 43.9).length,
      overlapping,
      // What a finger actually lands on, at each corner of every sized button.
      stolen: sized.filter(({ button }) => {
        button.scrollIntoView({ block: 'center' });
        const box = button.getBoundingClientRect();
        return [box.left + 3, box.right - 3].some((x) =>
          [box.top + 3, box.bottom - 3].some((y) => !button.contains(document.elementFromPoint(x, y))),
        );
      }).length,
    };
  });

test('at 390×844, four whole rows show and the small buttons are 44px targets', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await tryExample(page);
  const view = await page.evaluate(() => {
    const panel = document.querySelector('.panel')!.getBoundingClientRect();
    const rows = [...document.querySelectorAll('table.compare tbody tr[data-errand]')].map((row) =>
      row.getBoundingClientRect(),
    );
    return {
      whole: rows.filter((row) => row.top >= panel.top && row.bottom <= window.innerHeight).length,
      table: Math.round(document.querySelector('table.compare')!.getBoundingClientRect().top),
      body: Math.round(rows[0].top),
      rows: rows.map((row) => Math.round(row.height)),
      map: document.querySelector('.map-area')!.getBoundingClientRect().height / window.innerHeight,
    };
  });
  console.log(`[${info.project.name}] 390×844 ${JSON.stringify(view)}`);
  expect(view.whole).toBeGreaterThanOrEqual(4);
  expect(view.map).toBeGreaterThanOrEqual(0.299);

  await page.getByRole('button', { name: /^Grocery from A/ }).click();
  await expect(detailOf(page)).toBeInViewport({ ratio: 0.99 });
  const found = await targets(page);
  expect(found.kinds[0]).toBeGreaterThan(0);
  expect(found.kinds.slice(1)).toEqual([3, 1]);
  expect(found).toMatchObject({ small: 0, overlapping: [], stolen: 0 });
});
