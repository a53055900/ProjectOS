# Server-Only Data Implementation Plan

> **For agentic workers:** Execute inline in this session; preserve existing business contracts and validate each layer before deployment.

**Goal:** Make ProjectOS read and write business data only through the server, including files and import/export, and remove browser business-data storage after verification.

**Architecture:** Force the authenticated server workspace as the only data mode. Replace local-first repositories and offline queues with remote-only operations that reject on connection failure. Migrate direct Dexie reads/writes, blob storage, and backup/import flows to server APIs before clearing local business stores.

**Tech Stack:** Vue 3, TypeScript, Dexie (legacy compatibility/testing only), existing Fastify API, Vitest.

**Spec:** User request in conversation dated 2026-10-25.

## Global Constraints

- Do not change authentication semantics, endpoint contracts, database schema, or production network configuration unless required and explicitly tested.
- No silent local fallback or offline write queue.
- Do not delete local browser data until server-only reads/writes, attachments, and import/export tests pass.
- Keep server as sole business-data authority; preferences may remain in browser storage only if not business data.

---

### Task 1: Remote-only repository

**Files:** `src/data/runtime.ts`, `src/data/remote.ts`, new remote repository tests.

- [ ] Test repository reads/writes use server and fail without local fallback.
- [ ] Make default/forced mode remote and reject local mode in production app.
- [ ] Remove sync cache and offline queue behavior from production repository path.
- [ ] Run focused tests.

### Task 2: Direct database consumers

**Files:** domain services, metrics, automation, forms, stores and views currently calling Dexie directly.

- [ ] Inventory each direct read/write and map it to existing resource/query APIs.
- [ ] Migrate reads to remote service/repository helpers and writes to remote CRUD.
- [ ] Replace multi-table local transactions with explicit server operations where needed.
- [ ] Run affected service and API contract tests.

### Task 3: Files and import/export

**Files:** `src/database/blob.ts`, file services, `src/services/backupService.ts`, settings UI, server routes only if missing capability.

- [ ] Upload/download/delete files through `/blobs` server routes.
- [ ] Export by fetching server resources and server files; import through batch resource APIs and upload route.
- [ ] Remove local workspace, local import/export, demo reset, and migration UX.
- [ ] Test round-trip import/export against server API.

### Task 4: Remove local business data and deploy

**Files:** connection gate, startup, app store, local-data UI, tests.

- [ ] Require server session and workspace; remove local-only entry.
- [ ] Verify no production path silently reads/writes business data to IndexedDB.
- [ ] Clear browser business database and sync queue only after migration tests pass.
- [ ] Run `npm test`, `npm run build`, server tests/API contract.
- [ ] Back up deployed frontend, deploy, verify frontend and API health.
