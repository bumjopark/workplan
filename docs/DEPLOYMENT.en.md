# Installation and operation

English · [한국어](DEPLOYMENT.md)

## First installation

1. On Linux or macOS, install Python 3.12 with venv and Node.js 22.12 or later with npm. The default installation also needs the PostgreSQL 16 server tools. Check that the directory printed by `pg_config --bindir` contains `initdb` and `pg_ctl`. You can skip the server tools if you already have an external database.
2. Clone the repository using the [commands in the README](../README.md#run-moa-locally). From the project root, run `sh scripts/setup.sh` as a regular user. It creates a Python virtual environment, builds the frontend, and creates an `.env` file that only the owner can read or write. If your Python executable has a different name, use `PYTHON=python3.12 sh scripts/setup.sh`.
3. The default configuration serves Moa on the same computer. Run `npm start`, then sign in at **http://localhost:8100**. Find the owner password in `.env` on the server. Moa creates a private database on the first run and reopens it on subsequent runs.

## Address and port

The UI and API share a port. To switch to port 8090, set both `MOA_PORT=8090` and `PUBLIC_SITE_URL=http://localhost:8090`, then restart. To give teammates access on the same network, listen on `MOA_HOST=0.0.0.0`. For the browser and share links, use a server address your teammates can reach.

| Environment variable | Purpose |
| --- | --- |
| `MOA_HOST`, `MOA_PORT` | Listening address and port. The default is `127.0.0.1:8100`. Use `0.0.0.0` to listen on all IPv4 interfaces. |
| `PUBLIC_SITE_URL` | The single address users enter in their browser. Moa uses it to generate share links and validate Host and Origin headers. Include the port if it differs from the default for the protocol. |
| `MOA_OWNER_PASSWORD` | Owner sign-in password, 8–128 characters. Changing it and restarting invalidates previous owner sessions. |
| `AUTH_SECRET` | Session secret of at least 32 characters, generated during setup. |
| `MOA_ALLOW_HTTP` | Set to `true` to allow plain HTTP on a non-loopback address. Use this only on a trusted LAN because HTTP sends passwords and session credentials in clear text. |
| `MOA_TRUSTED_PROXIES` | Comma-separated proxy IPs or networks that Moa trusts to supply forwarded headers. Empty by default. |
| `PG_BIN` | Directory containing the local PostgreSQL executables. Defaults to the output of `pg_config --bindir`. |
| `DATABASE_URL` | Connection string for an external PostgreSQL database. When set, the launcher skips local database startup. |

Environment variables take precedence over file settings. Set `MOA_ENV_FILE` to read the configuration from a different path. If you lose the owner password, set a new value in `.env` on the server. Change a workspace's editing password under **공유** (Share).

## Domains and HTTPS

If Caddy handles HTTPS on the same machine and Moa listens on its default port, use these settings.

```dotenv
MOA_HOST=127.0.0.1
MOA_PORT=8100
PUBLIC_SITE_URL=https://planner.example.com
MOA_TRUSTED_PROXIES=127.0.0.1
```

Point the domain's DNS record at the server and add this block to your Caddyfile.

```caddyfile
planner.example.com {
    reverse_proxy 127.0.0.1:8100
}
```

A tunnel uses the same origin, `http://127.0.0.1:8100`. Configure it to forward the public `Host` and `X-Forwarded-Proto: https` to Moa. Trust only the proxy addresses that connect to Moa. Use the address in `PUBLIC_SITE_URL` for browser access and share links.

## Data and backups

By default, PostgreSQL stores data in `data/postgres` under the installation directory and accepts connections only over a private Unix socket created at runtime. **For installations using the same PostgreSQL major version**, shut down Moa cleanly, then back up the entire `data/postgres/` directory and `.env` to a private location, preserving permissions. To restore, stop the service, copy the files back, and run Moa as the original file owner. To migrate to a different major version, use PostgreSQL's logical backup and restore procedures.

If the private PostgreSQL server stops unexpectedly, Moa exits with an error. For automatic restarts, configure a service manager to restart Moa on failure, for example by setting `Restart=on-failure` in a systemd service.
If your server has multiple PostgreSQL versions, set `PG_BIN` to the PostgreSQL 16 executable directory, for example `/usr/lib/postgresql/16/bin`.

For an external server, provision an empty, dedicated database and a user that can create tables in it. Set `DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DBNAME`. Use PostgreSQL's `pg_dump` and `pg_restore` for backups and restores.

To move a single board, download its JSON from **일정** (Schedule) → **내보내기** (Export) → **일정 전체 데이터 백업** (Back up all schedule data). In the new workspace, open **일정표 메뉴** (Schedule menu) → **프로젝트 설정** (Project settings) → **데이터 관리** (Data management) → **백업 불러오기** (Restore backup) and select the file. Then set up a new share link and editing password. Schedule history and separately stored baselines are excluded from the JSON.

## Updates and troubleshooting

To update, stop the running server with Ctrl+C, make a backup, and check out the version you want to run. In the same directory, run `sh scripts/setup.sh` followed by `npm start`. Setup preserves your existing `.env` and `data/postgres/`.

| Symptom | What to check |
| --- | --- |
| Moa cannot find `initdb` or `pg_ctl` | Install the PostgreSQL server tools. If needed, set `PG_BIN` to the directory containing the executables. |
| Moa says the address is unregistered | Match the protocol, host, and port in the browser to `PUBLIC_SITE_URL`. Browsers treat `localhost` and `127.0.0.1` as different hosts. |
| The port is in use | Change both the listening port and the public URL. If you use a proxy, update its target port too. |
| Check after a restart | Request `/api/health` at the configured public address. Check for HTTP 200 and `"storage":"postgresql"` in the response. |
