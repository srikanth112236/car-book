# Release tag and rollback

## Current pilot candidate

| Field | Value |
|---|---|
| Tag | `v0.1.0-pilot` |
| Commit | resolve with `git rev-list -n 1 v0.1.0-pilot` |
| Date | 14 Dec 2026 |
| Backend | build + lint + 64 suites / 278 tests |
| Frontend | typecheck + build + 13 files / 45 tests |
| E2E | desktop Playwright 139/139 |
| OpenAPI | 599 paths |

## Rollback (application)

```bash
git fetch --tags
git checkout v0.1.0-pilot      # redeploy the known-good tag
```

If a later deploy regresses, redeploy the previous tag/commit:

```bash
git log --oneline --decorate -5
git checkout <previous-tag-or-sha>
npm ci && npm run build
node dist/main.js              # or the platform deploy command
```

## Data/schema rollback notes

- Phase 11A adds `users.notificationPreferences`, `users.designation` and
  `users.department`. These are additive optional fields; no backfill is
  required and older code ignores them.
- No destructive migration was run.
- Catalogue writes now await a scoped rebuild; the 10-minute scheduler remains
  the safety net if a rebuild fails.

## Still external

Protected main, CI deploy job, production environment and a live rollback drill
remain release-owner actions; this file records the application rollback path
only.
