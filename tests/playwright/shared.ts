import { fileURLToPath } from 'node:url';

// Local browser suites start a disposable PostgreSQL and API on their own port.
export function localServer(defaultPort: number) {
  const port = Number(process.env.MOA_TEST_PORT || defaultPort);
  const origin = `http://127.0.0.1:${port}`;
  return {
    port,
    origin,
    webServer: {
      cwd: fileURLToPath(new URL('../../', import.meta.url)),
      command: `MOA_TEST_PORT=${port} .venv/bin/python tests/e2e_server.py`,
      url: `${origin}/api/health`,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGINT' as const, timeout: 10000 },
      timeout: 20000,
    },
  };
}

export const desktop = { viewport: { width: 1440, height: 1000 }, headless: true };
export const localChromium = { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } };
