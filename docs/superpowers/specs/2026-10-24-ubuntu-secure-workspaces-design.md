# Ubuntu Secure Workspaces Design

## Goal

Deliver this application on Ubuntu as a single-administrator service with authenticated access, isolated server-side workspaces, repeatable versioned releases, reliable rollback, and private access through an SSH tunnel. No application port is exposed to the public network.

## Current State and Risks

- The API opens one process-global SQLite database and all business, file, migration, and admin routes use it directly.
- The browser has local IndexedDB workspace switching, but remote mode ignores that database for business records.
- There is no API authentication. CORS policy is not an authentication boundary.
- The deployment script installs backend production dependencies, may depend on a stale prebuilt `server/dist/index.cjs`, runs systemd as root, and does not roll frontend and backend back together.
- The project directory is not a Git repository. Existing files and server data must be preserved; no Git-based rollback is assumed.

## Decisions

### Identity and session

- Phase one supports one administrator account, initialized on the server from deployment-time environment input. Credentials are not committed, embedded into frontend assets, copied into the release archive, or included in command-line arguments.
- Password verification uses Node's built-in `scrypt` with a per-password random salt and constant-time comparison. The stored representation includes algorithm parameters, salt, and derived hash.
- Login issues a cryptographically random opaque session token in an HttpOnly, SameSite=Strict cookie. The server stores only a hash of the token, expiry, and creation metadata in a dedicated auth database. Mutating requests require an Origin check and a CSRF token bound to the session.
- Session cookies use `Secure` when HTTPS is configured. For the initial SSH-tunnel-only setup, the tunnel terminates at loopback and no HTTP port is exposed publicly; the deployment must display a warning that credentials are protected in transit only by the SSH tunnel. Direct public HTTP access is not an accepted deployment mode.
- `/health` stays unauthenticated for systemd and local tunnel health checks. Login/logout, workspace discovery, all resource routes, file routes, admin routes, and migration routes are authenticated.

### Server-side workspaces

- A registry database under the application data directory stores workspace IDs, display names, status, and relative database filenames. It never accepts a client-supplied filesystem path.
- Each workspace owns one SQLite database and a workspace-scoped upload directory. Workspace IDs are opaque generated identifiers; clients cannot select a path or arbitrary database name.
- After session authentication, a workspace-selection header identifies the active workspace. A Fastify request hook resolves the ID through the registry, opens/reuses the associated database context, and rejects unknown or disabled workspaces before any business route runs.
- All business SQL helpers and services receive the request workspace database context; no route may use a process-global business `db`. Auth sessions and the registry remain in separate control-plane databases.
- The legacy `/var/lib/projectos/projectos.db` and uploads are registered as the initial `legacy` workspace without copying or deleting them. No automatic data migration is performed. A migration utility may be added later after backup/restore tests.
- Creating a workspace is an authenticated admin operation that validates a human-readable name, generates the opaque ID and DB filename server-side, initializes schema transactionally, and records an audit event. Switching workspace only changes the browser's active ID; it never exports local IndexedDB as a substitute for server backup.

### Frontend behavior

- The login view obtains a session before protected routes initialize. Expired sessions clear client state and return to login without silently switching to local mode.
- A workspace selector is populated from the authenticated server registry. The selected workspace ID is attached to every API request. Server responses and errors never expose absolute filesystem paths.
- The existing local IndexedDB remains available only as an explicit offline/local mode. UI labels distinguish local data from server workspaces. Creating or switching server workspaces cannot touch local IndexedDB records.
- The old browser-only workspace selector is removed or relabeled as local-only and never presented as server isolation.

### Release and Ubuntu deployment

- Build frontend assets and bundle the backend on the build host from one source revision. Produce a versioned release directory/archive containing frontend assets, backend bundle, production package manifest/lockfile, deployment scripts, and a content manifest. Do not build on the server and do not trust checked-in `dist` output without a source/build identity match.
- Deployment installs a dedicated unprivileged `projectos` system account and writes application code to a new version directory. Secrets are read from a root-owned mode-0600 environment file outside release directories.
- SQLite databases, uploads, registry, sessions, and backups remain under `/var/lib/projectos`; they are never replaced by application releases.
- Validate package contents, run the new service on loopback with a release-specific port, execute health and authenticated smoke checks, then atomically switch the active release and reverse-proxy target. Public nginx listeners are disabled by default; the supported client command is `ssh -N -L 18082:127.0.0.1:18082 -p 22122 <user>@<host>`.
- On failed health/smoke checks, restore the previous release and proxy target automatically. Manual rollback also switches frontend, backend, service configuration, and proxy together. It does not roll back or delete user data.
- The installer verifies Ubuntu/systemd/nginx/Node prerequisites, disk capacity, ownership, configured loopback ports, and existing installation state before mutation. It makes a SQLite online backup before schema changes and records the release ID.

## Request Flow

1. Browser submits credentials to the login endpoint over the SSH tunnel.
2. Server verifies scrypt hash and sets an opaque HttpOnly session cookie.
3. Browser obtains workspace list and chooses an opaque workspace ID.
4. Every API request carries the session cookie and workspace ID.
5. Authentication hook validates session; workspace hook resolves the registry record and attaches the DB context; route executes only against that context.
6. Audit metadata records actor, workspace ID, action, and result without logging credentials, cookies, or request bodies.

## Error Handling and Security Properties

- Missing/expired session: `401`; authenticated session without a valid workspace: `400` or `404`; CSRF/Origin failure: `403`. Never fall back to a default workspace on failure.
- Database-open or schema failure prevents request execution and returns a generic server error with request ID; internal paths stay in server logs only.
- Rate-limit login attempts by source and account, apply bounded backoff, and log lockout events without secrets.
- Cookie-backed writes require CSRF validation. CORS remains deny-by-default but is not relied upon as the authorization mechanism.
- The API binds to loopback only. Deployment firewall guidance leaves the app port closed; SSH is the sole remote access path for phase one.
- Password rotation is an explicit operational command that updates the verifier without printing the password. Existing sessions are revocable.

## Compatibility and Data Safety

- Existing legacy database and upload bytes are retained and become the `legacy` workspace in place. A preflight online backup is created before registry adoption.
- Existing users are not silently locked out by guessing credentials: first boot without administrator credentials refuses to start protected routes and prints an actionable setup error. The deploy flow prompts securely or reads an operator-created secret file; it never uses a default password.
- Old client-only workspace database names remain untouched. The server does not import them automatically.
- There is no destructive uninstall, database deletion, or implicit data migration in the deploy path.

## Validation and Acceptance

- Unit/integration tests prove anonymous access is denied for all protected route groups and `/health` remains available.
- Tests prove a session cannot access an unselected workspace, an unknown workspace ID cannot escape the registry, and one workspace's rows/blobs are invisible to another.
- Tests prove login cookie flags, CSRF behavior, expiry/revocation, failed-login rate limits, password rotation, and secret redaction.
- Migration/backup tests prove the legacy database is registered in place, backup restore reproduces rows and blobs, and workspace switching does not invoke local snapshot export.
- Ubuntu CI or an isolated Ubuntu VM builds the release, installs to a clean path, starts under the unprivileged account, verifies loopback-only listeners, exercises login/workspace CRUD, simulates failed health checks, verifies automatic rollback, and confirms data survives upgrade/rollback.
- Deployment is blocked until all critical security tests, frontend/backend typechecks, frontend/backend tests, production builds, shell validation, and Ubuntu smoke tests pass.
- Re-score against a documented production checklist; any unresolved critical/high finding keeps the release below deployment threshold.

## Out of Scope for Phase One

- Multiple human accounts, roles, invitations, external identity providers, and public internet access.
- Automatic merging/importing of old browser IndexedDB workspaces into server workspaces.
- HTTPS termination on the public interface; access is tunnel-only until TLS and domain provisioning are explicitly designed.
