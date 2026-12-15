# Ubuntu Secure Workspaces Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make ProjectOS safe to install and operate on Ubuntu as an authenticated, tunnel-only service with isolated server workspaces, immutable releases, and data-preserving rollback.

**Architecture:** Keep control-plane identity/session and workspace registry databases separate from per-workspace business databases. Resolve an authenticated opaque workspace ID into a request-scoped database and upload root before business routes run; package the frontend and backend from one source tree into releases switched atomically by a root-controlled installer while the service itself runs unprivileged.

**Tech Stack:** Vue 3, TypeScript, Fastify 5, SQLite via better-sqlite3, Node scrypt/crypto, Vitest, Bash, systemd, nginx, Ubuntu.

**Spec:** `docs/superpowers/specs/2026-10-24-ubuntu-secure-workspaces-design.md`

## Global Constraints

- Bind the application to loopback; SSH is the sole remote access path for phase one.
- Never accept client filesystem paths or database filenames; clients supply only generated opaque workspace IDs.
- Preserve `/var/lib/projectos/projectos.db`, uploads, and browser IndexedDB data; do not automatically migrate or delete them.
- Never put credentials in source, frontend assets, release archives, command-line arguments, or logs; require a newly rotated administrator secret because the previous one was exposed in chat.
- Run the service as a dedicated unprivileged `projectos` account; keep runtime data under `/var/lib/projectos` and secrets in a root-owned mode-0600 file outside releases.
- Do not deploy until security tests, frontend/backend typechecks and tests, production builds, shell checks, Ubuntu install/upgrade/rollback smoke tests, and production re-score pass.
- The project is not a Git repository; preserve existing user files and data and do not assume Git rollback.

---

## File Structure and Ownership

- `server/src/auth/`: password verifier, session store, CSRF/origin validation, login throttle.
- `server/src/db/`: retain `registry.ts` as resource schema; add workspace registry and request DB context modules; refactor `index.ts` so business code no longer imports a process-global DB.
- `server/src/app.ts`, `server/src/routes/*.ts`, `server/src/bridge/*.ts`: auth/workspace hooks and route/service context propagation.
- `server/src/routes/auth.ts`, `server/src/routes/workspaces.ts`: login/session/logout and workspace discovery/create endpoints.
- `server/src/**/*.test.ts`: auth, route access, isolation, legacy adoption, and backup/restore tests.
- `src/services/apiClient.ts` (create if absent), `src/router/index.ts`, `src/App.vue`, `src/views/SettingsView.vue`: cookie session lifecycle, protected route initialization, server workspace selection, explicit local/offline mode.
- `server/scripts/`: secret initialization/rotation and workspace/legacy backup operations, with no secret arguments.
- `scripts/`: release assembly, preflight/install/activate/rollback/smoke-check scripts.
- `deploy.sh`, `server/package.json`, root package scripts: replace stale-dist deployment with a built release workflow and deterministic validation commands.
- `docs/`: operator runbook, scoring checklist, and test evidence.

## Task 1: Establish Testable Server Context

**Interfaces:** Introduce `WorkspaceDbContext { id: string; db: Database.Database; filesDir: string }`; request decorations expose it only after the workspace hook succeeds. No route may import a default business database singleton.

- [ ] Inspect imports/usages of `server/src/db/index.ts`, `server/src/bridge/database.ts`, and `server/src/bridge/services.ts`; record each consumer and whether it is business or control-plane state.
- [ ] Add failing tests for workspace DB context resolution, rejection of unknown IDs, and proving two temporary SQLite files do not share rows. Run `cd server && npm test -- --run`.
- [ ] Implement a workspace registry module that generates IDs and filenames server-side, stores relative filenames only, resolves paths beneath the configured data root, and rejects traversal/symlink escapes.
- [ ] Add request decoration/types and a test-only injectable registry/database provider so `app.inject()` exercises the same hooks as production.
- [ ] Run the new focused tests and server typecheck; document pre-existing errors separately from newly introduced errors.

## Task 2: Authentication and Control Plane

**Interfaces:** `POST /api/v1/auth/login` accepts `{ username, password }`; `GET /api/v1/auth/session` returns authenticated principal and CSRF token; `POST /api/v1/auth/logout` revokes the session. `GET /api/v1/workspaces` returns `{ id, name }[]`; admin `POST /api/v1/workspaces` accepts `{ name }`. Cookies are opaque and HttpOnly; all protected routes return 401 without a valid session.

- [ ] Write failing tests for scrypt password match/mismatch, random salts, constant-time verifier comparison wrapper, session token hashing, expiration and revocation.
- [ ] Implement verifier storage and initialization/rotation command reading from a protected file or TTY without echo; ensure command output never prints secrets.
- [ ] Write failing Fastify injection tests for cookie flags, anonymous route denial, `/health` availability, logout, rate limiting, origin rejection, CSRF on mutations, and secret redaction.
- [ ] Implement auth routes and global preHandler; exempt only health and login/session bootstrap routes as specified. Keep CORS deny-by-default and do not treat it as authorization.
- [ ] Write failing tests for workspace list/create authorization, name validation, generated opaque identifiers, and audit metadata.
- [ ] Implement registry-backed workspace endpoints and audit events without request-body, cookie, absolute-path, or password logging.
- [ ] Run auth/control-plane tests and typecheck.

## Task 3: Route and Service Isolation

**Interfaces:** Every business route consumes `request.workspace.db` and `request.workspace.filesDir`; auth and workspace registry continue using separate control-plane stores. Unknown/disabled workspace produces 404/400 and never falls back.

- [ ] Add integration tests that seed distinct records in two workspaces and assert resource, aggregate, admin, migration, and file endpoints cannot cross workspace boundaries.
- [ ] Refactor route modules and bridge/service helpers to accept the workspace context explicitly; eliminate imports of the global business `db`.
- [ ] Scope blob metadata queries, storage paths, orphan sweeping, upload/download, migrations, and backups to the selected workspace. Verify paths are derived from the resolved registry entry.
- [ ] Add tests for traversal-like IDs, disabled workspace, database open/schema failure generic responses, and no absolute path in client errors.
- [ ] Implement legacy adoption as an idempotent registry record pointing to the existing DB and upload directory; test that database and blob bytes are unchanged and no copy/delete occurs.
- [ ] Add SQLite online backup/restore tests for legacy and isolated workspace data.
- [ ] Run full server tests/build/typecheck; fix the discovered baseline errors in-scope and report any third-party/platform-only failures distinctly.

## Task 4: Frontend Login and Workspace Selection

**Interfaces:** API client sends same-origin cookies and active workspace header; 401 clears remote state and routes to login; remote failures never silently switch to IndexedDB. Local IndexedDB remains explicitly labeled local/offline mode.

- [ ] Add failing frontend tests for unauthenticated startup, session bootstrap, 401 reset, workspace list selection, and workspace header propagation.
- [ ] Implement a centralized API client with `credentials: 'same-origin'`, CSRF token on mutations, and active workspace ID header; use it for all remote calls.
- [ ] Add login/session guard and workspace selector sourced only from the server API. Keep local/offline mode as a separately named path.
- [ ] Remove or relabel the browser-only selector in `SettingsView.vue`; ensure server switching does not call snapshot export/import and does not mutate IndexedDB.
- [ ] Test expired session, invalid workspace, failed network, explicit local mode, and workspace switch with the existing frontend suite. Run `npm run typecheck`, `npm test`, and `npm run build`.

## Task 5: Reproducible Release and Data-Safe Deployment

**Interfaces:** Release builder emits a versioned archive/directory with frontend assets, bundled backend, production package metadata/lock, scripts, and SHA-256 manifest. Installer accepts a release artifact and secure secret-file path, validates before mutation, then installs/activates/rolls back atomically.

- [ ] Add packaging tests that fail if frontend/backend build identity differs, required files are absent, credentials/secret-like values are present, or an unverified stale `dist` is included.
- [ ] Build both sides from the current source tree and record source/build identity in the release manifest; install production dependencies from lockfile without compiling on the server.
- [ ] Rewrite deployment scripts with strict shell mode, Ubuntu/systemd/nginx/Node/disk/port/ownership/existing-state preflight, mode-0600 secret validation, and no default credentials.
- [ ] Install a dedicated `projectos` user, release-specific loopback port/service, private data directories, and root-owned secret file; disable public nginx listeners by default and print the SSH tunnel command.
- [ ] Implement health plus authenticated smoke tests before activation and atomic active-release/proxy switching. On failure restore service, frontend, backend, and proxy as one unit while preserving data.
- [ ] Test upgrade and rollback using fixture data; assert DB, uploads, sessions/registry handling, ownership, loopback bind, and active release state.
- [ ] Run `bash -n` for every script, package checks, and all project tests/builds.

## Task 6: Ubuntu Acceptance, Score, and Deployment Gate

- [ ] Run the release workflow in Ubuntu CI or an isolated Ubuntu VM with a clean install path; do not use the production server for first validation.
- [ ] Verify unprivileged process identity, loopback-only listeners, anonymous denial, authenticated workspace CRUD, cross-workspace isolation, file isolation, tunnel access, and credential/log redaction.
- [ ] Simulate failed health and smoke checks; prove automatic rollback restores the complete prior release and does not alter DB/upload bytes.
- [ ] Run upgrade from a fixture containing legacy DB/uploads; verify pre-upgrade online backup can restore and legacy data remains byte/row consistent.
- [ ] Re-score using a documented 10-point production checklist; unresolved critical/high issues block deployment. Record test evidence and score in `docs/`.
- [ ] Before production deployment, obtain a newly rotated password through a secure local mechanism (not chat), verify the user-provided SSH fingerprint again against the saved trusted value, then deploy via SSH tunnel path and run the same smoke checks. Never echo the password in tool output.

## Review Gates

- After each task, run its focused tests and inspect touched files for accidental secret/data changes.
- Before any production deployment, require all Task 6 checks and the user's fresh secret; do not treat a macOS test pass as Ubuntu acceptance.
- No destructive cleanup or uninstall is included. Preserve the existing non-Git project state.
