import { defineConfig } from '@playwright/test';

// The supervised in-app live acceptance of remote boxes runs alone, with a person watching: never in npm run check, CI or
// the e2e suite (whose config reads tests/e2e only). It reads the terminal through xterm's accessibility tree.
process.env.ACT_TEST_ASSISTIVE_TECH ??= '1';
process.env.ACT_TEST_NEIGHBORHOOD_STYLE ??= 'plain';

export default defineConfig({
  testDir: '.', testMatch: 'box-acceptance.spec.ts', timeout: 3 * 60 * 60_000, workers: 1, fullyParallel: false, retries: 0,
  forbidOnly: true, reporter: [['list']], use: { trace: 'off' },
});
