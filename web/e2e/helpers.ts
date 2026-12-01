import { expect, test as base, type Page } from '@playwright/test';

export const DEFAULT_ERRANDS = ['grocery', 'pharmacy', 'coffee', 'park', 'laundromat', 'gym'];

/** 224 Filbert St, beside the Filbert Steps. See docs/golden.md. */
export const STAIRS_URL = './?o=37.802220,-122.403910,224+Filbert+St';

/** Every test also fails on a console error or a failed request to our origin. */
export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page, baseURL }, use, info) => {
      const problems: string[] = [];
      // The whole origin: under a sub-path, a wrong URL is one that falls outside it.
      const origin = new URL(baseURL!).origin;
      const ours = (url: string) => url.startsWith(`${origin}/`);
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(`console: ${message.text()}`);
      });
      page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
      page.on('requestfailed', (request) => {
        const error = request.failure()?.errorText;
        // MapLibre cancels tile range reads it no longer needs when the camera moves.
        const cancelledTileRead = error === 'net::ERR_ABORTED' && request.url().endsWith('.pmtiles');
        if (ours(request.url()) && !cancelledTileRead) problems.push(`failed: ${request.url()} ${error}`);
      });
      page.on('response', (response) => {
        if (ours(response.url()) && response.status() >= 400) {
          problems.push(`HTTP ${response.status()}: ${response.url()}`);
        }
      });
      await use(problems);
      if (info.status === info.expectedStatus) expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

export const row = (page: Page, errand: string) => page.locator(`tr[data-errand="${errand}"]`);

export const minutes = (page: Page, errand: string) => row(page, errand).locator('.minutes').allTextContents();

export const tableText = (page: Page) => page.locator('table.compare').innerText();

export const summary = (page: Page) => page.locator('.summary');

export async function settled(page: Page) {
  await expect(summary(page)).toContainText(/closest|within|None of/);
}

/** Tiles loaded and nothing left to draw. */
export async function mapIdle(page: Page) {
  await expect(page.locator('.map .maplibregl-canvas')).toBeAttached();
  await expect(page.locator('.map')).toHaveAttribute('data-idle', 'true', { timeout: 60_000 });
}

export async function tryExample(page: Page) {
  await page.goto('./');
  await page.getByRole('button', { name: 'Try an example' }).click();
  await settled(page);
}

export { expect };
