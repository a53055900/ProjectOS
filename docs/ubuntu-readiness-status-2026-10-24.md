# Ubuntu Deployment Readiness Status (2026-10-24)

## Current Score: 7.5/10 — Not Approved for Production Deployment

Authentication, workspace isolation, and the browser server-session flow are implemented with passing tests. The production server now has a passing esbuild bundle and a shared loopback/auth-boundary smoke script; an Ubuntu 24.04 CI workflow is defined. Production deployment remains below 9/10 because CI has not run in this environment, server strict typecheck still reports shared-source errors, and no safe installer/rollback acceptance has been completed.

| Area | Status | Evidence / remaining gap |
|---|---|---|
| Authentication primitives | Partial | scrypt verifier, opaque hashed sessions, expiry/revocation and private secret-file loader implemented and tested. Login rate limiting and rotation CLI remain missing. |
| Anonymous access control | Partial | Fastify tests prove anonymous business requests return 401 and health is public. Auth is not yet operationally bootstrapped on Ubuntu. |
| Workspace registry | Partial | Generated IDs, registry, path constraints, legacy in-place adoption and isolated DB creation tested. |
| Business data isolation | Implemented; test-covered | Resource, aggregate, admin, migration, and file routes use the active request workspace database; workspace and route tests pass. |
| Browser login/workspace flow | Implemented; test-covered | Login, restore, workspace selection/creation, explicit local mode, CSRF headers, and auth-expiry return to the gate are connected and tested. |
| Legacy/local data safety | Improved | Legacy adoption test retains existing rows/blob bytes; local workspace switch no longer exports a snapshot implicitly and is labeled local-only. |
| Release/deployment | Partial | Source release builder produces frontend assets, a server bundle, manifest, and runtime dependency manifest. Legacy `deploy.sh` remains unsafe; no coordinated installer/rollback or Ubuntu acceptance. |
| Verification | Partial | Frontend: 122 tests pass, typecheck/build pass. Server: 71 tests pass, esbuild build and loopback smoke pass. Strict server typecheck still reports shared-source/module-resolution typing errors; Ubuntu workflow is defined but not run. |
| Network posture | Partial | API defaults to loopback; nginx deployment configuration still needs loopback-only and public-listener audit. |
| Backup/restore | Partial | Workspace-aware backup/migration tests pass on macOS; restore and Ubuntu rollback/data-retention acceptance remain outstanding. |

## Deployment Gate

Do not deploy this revision to the production server. Required before reconsideration:

- Add true cross-workspace row and blob isolation acceptance tests against an Ubuntu/Linux runtime.
- Add login throttling, secure password initialization/rotation CLI, origin/CSRF/session lifecycle tests, and audit/redaction coverage.
- Replace legacy deployment flow with a verified release installer, unprivileged systemd service, root-owned mode-0600 secret file, loopback-only access, preflight, authenticated smoke checks, and atomic rollback.
- Resolve server typecheck errors and run `.github/workflows/ubuntu-release.yml` successfully on Ubuntu 24.04; add install/upgrade/failure rollback tests with existing data fixtures.
- Re-score with no unresolved critical/high items; target at least 9/10 before production deployment.
- Rotate the password that has appeared in chat before any deployment. Do not reuse that exposed value.

## Validation Run

- Frontend `npm test -- --run`: 24 files, 122 tests passed.
- Frontend `npm run typecheck`: passed.
- Frontend `npm run build`: passed; existing mixed dynamic/static import warning remains.
- Server `npm test -- --run`: 8 files, 71 tests passed; existing duplicate-key warning in `api.contract.test.ts` remains.
- Server `npm run build`: passed with esbuild production bundle.
- Server `bash ../scripts/smoke-server.sh`: passed; health responds, unauthenticated workspace endpoint returns 401, and listener is loopback-only where `ss` is available.
- Release builder: passed; release manifest verifies and the release bundle itself passes the loopback/auth smoke check on macOS. Linux native addon remains platform-specific and must be rebuilt by Ubuntu CI.
- Server `npm run typecheck`: failed with extensive shared-source typing, alias and NodeNext extension errors; these are not suppressed by the production bundle build.
- Root `bash -n deploy.sh`: passed syntax only; script behavior remains unsafe and is not approved for execution.
- Ubuntu workflow/VM acceptance: not run (Docker, Podman, QEMU, Colima, and Lima unavailable on this macOS host); workflow is ready for GitHub Ubuntu runner.
- Credential safety: the password previously disclosed in chat was not included in source or package and must not be reused.
