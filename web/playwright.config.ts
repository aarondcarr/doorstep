/** Runs against the production build: npm run build && npx playwright test */
import { defineConfig, devices } from '@playwright/test';

/** Where the published site lives; the `subpath` project builds and serves it there. */
const SUBPATH = '/doorstep/';

export default defineConfig({
  testDir: 'e2e',
  // One at a time: software WebGL makes parallel maps slow and flaky.
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 30_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4173',
    // Headless machines have no GPU; draw the map in software.
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    {
      name: 'mobile',
      use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
    {
      name: 'subpath',
      testMatch: 'doorstep.spec.ts',
      // The flows that load every kind of asset: 1, 2, 4 and 7.
      grep: / [1247]\. /,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, baseURL: `http://localhost:4174${SUBPATH}` },
    },
  ],
  webServer: [
    {
      command: 'npm run preview -- --port 4173 --strictPort',
      url: 'http://localhost:4173',
      reuseExistingServer: false,
    },
    {
      // Its own build and folder, so the root build in dist/ is left alone.
      command: `npx vite build --outDir dist-subpath && npx tsx scripts/pages-server.ts dist-subpath ${SUBPATH} 4174`,
      env: { DOORSTEP_BASE: SUBPATH },
      url: `http://localhost:4174${SUBPATH}`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
