import { defineConfig, devices } from '@playwright/test';

const PUERTO = 3340;

// Config propia: la del repo levanta el dev server con coverage y la config e2e.js.
export default defineConfig({
  testDir: '.',
  outputDir: './resultados',
  timeout: 120_000,
  workers: 1,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://localhost:${PUERTO}`,
    launchOptions: {
      // Opcional: un Chromium ya instalado, si no está el que pide esta versión de Playwright.
      executablePath: process.env.CHROMIUM || undefined,
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    },
  },
  webServer: {
    command: `PUERTO=${PUERTO} node servidor.mjs`,
    cwd: __dirname,
    url: `http://localhost:${PUERTO}/host`,
    reuseExistingServer: false,
  },
});
