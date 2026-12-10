import { defineConfig, devices } from '@playwright/test';
import { nxE2EPreset } from '@nx/playwright/preset';
import { workspaceRoot } from '@nx/devkit';

const baseURL = process.env['BASE_URL'] || 'http://localhost:3000';
const useCompose = process.env['E2E_USE_COMPOSE'] === 'true';
// UI mode runs webServer during global setup and aborts listing if setup fails.
// Nx already brings up api/web via dependsOn for `pnpm e2e --ui`.
const isUIMode = process.argv.includes('--ui');
const enableWebServer = !useCompose && !isUIMode;

export default defineConfig({
  ...nxE2EPreset(__filename, { testDir: './src' }),
  use: {
    baseURL,
    trace: 'on-first-retry',
  },
  webServer: enableWebServer
    ? [
        {
          command: 'pnpm exec nx serve api',
          url: 'http://localhost:3001/health',
          reuseExistingServer: !process.env['CI'],
          cwd: workspaceRoot,
          timeout: 120_000,
        },
        {
          command: 'pnpm exec nx serve web',
          url: baseURL,
          reuseExistingServer: !process.env['CI'],
          cwd: workspaceRoot,
          timeout: 120_000,
        },
      ]
    : undefined,
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
