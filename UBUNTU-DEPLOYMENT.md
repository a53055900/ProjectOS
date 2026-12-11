# Ubuntu Deployment

## Build

Build on the source checkout to validate and produce a release. Because `better-sqlite3` is native, run the release build on Ubuntu for deployment; do not copy macOS `node_modules` to Linux:

```sh
./scripts/build-release.sh
```

The target must provide Node.js 22, npm, Python 3, make, and g++ for the `better-sqlite3` native module. The source builder installs locked dependencies; the generated runtime tree is platform-specific.

## Credentials

Never reuse a password disclosed in chat. Generate an scrypt verifier on the Ubuntu host using a trusted private workflow, then create `/etc/projectos/secret.env` as root with mode `0600`:

```text
PROJECTOS_ADMIN_USERNAME=admin
PROJECTOS_ADMIN_PASSWORD_VERIFIER=<fresh-scrypt-verifier>
```

Do not store plaintext passwords in the release, shell history, or service unit. The application must bind to `127.0.0.1`; expose it only through an explicitly configured SSH tunnel or a separately reviewed reverse proxy.

## Checks

- CI workflow: `.github/workflows/ubuntu-release.yml` runs tests, frontend production checks, native SQLite load test, and server health/auth-boundary smoke checks on Ubuntu 24.04.
- Verify a release with `sha256sum -c SHA256SUMS` before installation.
- Keep `/var/lib/projectos` outside release directories and back it up before upgrades.
- Do not use the legacy root-running `deploy.sh` for production installation until its installer/rollback flow has been replaced and Ubuntu acceptance passes.
