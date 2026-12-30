import { defineConfig } from '@playwright/test';

const baseURL = 'http://localhost:4173';

export default defineConfig({
  testDir: 'tests/e2e',
  use: { browserName: 'chromium', baseURL, serviceWorkers: 'block' },
  webServer: {
    command: 'npm run build && npm run preview -w @ppt-remedy/web -- --port 4173 --strictPort',
    url: baseURL,
  },
});
