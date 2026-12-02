# Development and testing

English · [한국어](TESTING.md)

Install the tools listed in the [deployment guide](DEPLOYMENT.en.md), then run the commands below from the project root. Python tests that use a database and the browser suites start a temporary PostgreSQL instance and remove it when they finish. `test:core` requires Node.js and the Python virtual environment and runs without a database server or installed browser. Browser tests use the build from the current working directory. Run them in a checkout separate from any running installation.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r tests/requirements.lock
npm ci
npx playwright install chromium
npm run format:check
npm run test:release
```

On Linux, use `npx playwright install --with-deps chromium` if you also need the browser's system libraries. The `test:release` script runs the type checks and frontend build, Python tests, full scheduling suite, and product browser tests in that order.

On each push and pull request, CI checks formatting and linting, type-checks and builds the app, runs Python unittest discovery and the 14-file core suite, and runs only `selfhost.spec.ts` from the product suite in Chromium.

| What changed | Quick check |
| --- | --- |
| Storage, permissions, or database | `npm test` |
| Scheduling, WBS, effort, or Excel calculations | `npm run test:core` |
| Dragging task bars, recording leave, or displaying schedules | `npm run test:schedule` |
| First sign-in or workspace creation and deletion | `npm run test:e2e -- selfhost.spec.ts` |
| Viewers and editors using share links | `npm run test:e2e -- workspace-editors.spec.ts` |
| Viewing archived documents or applying them to the schedule | `npm run test:e2e -- legacy-documents.spec.ts` |

The full scheduling suite includes the `test:core` tests. After changing the UI, run `npm run build` before running individual browser tests. To run multiple test servers at once, give each a unique `MOA_TEST_PORT`. For example, run `MOA_TEST_PORT=8210 npm run test:e2e` and `MOA_TEST_PORT=8211 npm run test:schedule` in separate terminals.

For product tests in Firefox and WebKit, run `npx playwright install firefox webkit` followed by `npm run test:compat`. To check schedule interactions in a specific engine, use a command such as `PLAYWRIGHT_TEST_ENGINE=webkit npm run test:cross`. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use a separate Chromium executable.
