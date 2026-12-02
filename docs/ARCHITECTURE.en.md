# Architecture

English · [한국어](ARCHITECTURE.md)

Vite builds the React and TypeScript frontend into `dist/`. FastAPI serves the frontend and `/api` from the same origin. PostgreSQL stores each workspace's schedule, revision history, baselines, and sharing settings. It also stores sessions.

- `server/run.py` and `server/config.py` manage the runtime configuration, listening address, and database lifecycle.
- `server/owner.py` handles sign-in and sign-out for the installation owner. The owner's cookie lasts up to 12 hours. The server stores a hash of the session token.
- `server/workspaces.py`, `server/workspace_access.py`, and `server/workspace_editors.py` check ownership and enforce workspace sharing permissions. Anyone with a share link can view the workspace. A browser authenticated with the workspace's editing password can edit that workspace only. Changing the link or password revokes its editor sessions.
- `server/documents.py` handles owner-managed baselines and sharing for individual documents. Schedule share links and public document links are independent.
- Python and TypeScript use the same contracts in `shared/`. Moa checks the revision on save. If edits conflict, the browser guides the editor through recovery.
- `src/Planner.tsx` provides the **일정** (Schedule), **WBS** (Work breakdown structure), and **인력·공수** (Staffing and effort) views. `src/scheduling.ts` and `server/scheduler.py` calculate schedules. The UI and Excel exports use the same board data.
- The `/demo` board and its edit history live in the visitor's browser memory. Refreshing restores the original example.

## How an edit is saved

The editor loads the board together with its revision. Changes to the schedule, WBS, staffing, and effort all save to that board. If a save conflicts with another edit, the editor can review the current data alongside the input Moa kept and reapply the change. Other browsers pick up the change after the save. Each browser manages its own view settings, including the time scale and which rows are collapsed.

A baseline is a separate document that captures values at a point in time. Later board edits preserve that snapshot. Archived WBS and effort documents open as read-only tables. Applying selected rows from an archived WBS document updates only the schedule board.

When using the local database, the launcher creates a private Unix socket and stops PostgreSQL on a clean shutdown. With an external database, the launcher manages only the web server. For storage locations and migration instructions, see the [deployment guide](DEPLOYMENT.en.md).
