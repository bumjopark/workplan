# Moa (모아)

English · [한국어](README.ko.md)

Moa (모아) is a self-hosted team planner for schedules, work breakdown structures (WBS), staffing, and monthly effort. The interface is in Korean, and Korean public holidays are built in. Share a project schedule with your team, import tasks from Excel, and export the schedule as a workbook.

**[Try the demo without installing Moa →](https://moa.coco-ai.shop/demo)** · [Open the hosted Moa home page](https://moa.coco-ai.shop/)

In the demo, drag a task bar or choose **일정 조정** (Adjust schedule) to push back several people's assignments together. Changes stay in your browser tab. Refresh to return to the original example.

## Video tour

https://github.com/user-attachments/assets/4125ed3b-665b-4823-a003-aa1ecdfaaf7b

Jump to [00:53 Define deliverables and acceptance criteria in the WBS](https://moa.coco-ai.shop/media/moa-tour-0c7597df5da2.mp4#t=53) · [01:28 Adjust allocation percentages and check monthly effort (M/M)](https://moa.coco-ai.shop/media/moa-tour-0c7597df5da2.mp4#t=88)

## Run Moa locally

On Linux or macOS, install **Python 3.12**, **Node.js 22.12 or later** with npm, and the **PostgreSQL 16 server tools**. Make sure `python3 -m venv` is available and `pg_config --bindir` points to a directory containing `initdb` and `pg_ctl`. Run these commands as a regular user. If you already have a checkout, start with the setup script in the project directory.

```sh
git clone https://github.com/bumjopark/workplan.git
cd workplan
sh scripts/setup.sh
npm start
```

Open **http://localhost:8100** and sign in with the `MOA_OWNER_PASSWORD` from the `.env` file created during setup. Under **첫 워크스페이스** (First workspace), enter a name and select **워크스페이스 만들기** (Create workspace). To create another, select **워크스페이스 추가** (Add workspace). Setup generates a random password for each installation and preserves any existing `.env`.

Press Ctrl+C in the terminal to stop the server. Run `npm start` again to reopen the same workspace. By default, Moa stores your data in `data/postgres/`.

## Use Moa with your team

| Where you use Moa | Configuration |
| --- | --- |
| On your own computer | Use the defaults. |
| On the same network | In `.env`, set `MOA_HOST=0.0.0.0`, `PUBLIC_SITE_URL=http://192.168.1.20:8100`, and `MOA_ALLOW_HTTP=true`. Replace the example IP with the server's actual LAN address. |
| On your own domain | Set up an HTTPS reverse proxy or tunnel and set `PUBLIC_SITE_URL` to your public HTTPS address. See the [deployment guide](docs/DEPLOYMENT.en.md) for an example. |

Restart the server after changing these settings. Anyone with the **공유 링크** (Share link) can view that workspace. Send its **편집 비밀번호** (Editing password) separately to the people who need to make changes. The installation owner creates and deletes workspaces and manages sharing.

[User guide](docs/USAGE.en.md) · [Deployment](docs/DEPLOYMENT.en.md) · [Architecture](docs/ARCHITECTURE.en.md) · [Development and testing](docs/TESTING.en.md)

## License

Moa's source code is available under the [MIT License](LICENSE). IBM Plex Sans KR uses the [SIL Open Font License](public/licenses/IBM-Plex-Sans-KR.txt), and the password list carries its [author's MIT notice](server/common_passwords.LICENSE). The build writes the licenses for dependencies in the browser bundle to `dist/licenses/dependencies.md`.
