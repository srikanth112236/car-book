# Local development

## One command

From the build pack root:

```bash
node scripts/dev.mjs
```

This starts:

- Backend: Nest in watch mode, port 4100
- Frontend: Vite, port 5173

Environment:

- `car-rental-backend/.env` controls `PORT`, `MONGODB_URI` and secrets.
- `car-rental-frontend/.env` controls `VITE_API_URL`, `VITE_SOCKET_URL` and `VITE_PROXY_TARGET`.

The Vite proxy now derives its target from:

1. `VITE_PROXY_TARGET`
2. the origin of `VITE_API_URL`
3. `http://localhost:4100`

This removes the previous hard-coded port mismatch.

## Manual start

```bash
cd car-rental-backend
npm run start:dev

cd ../car-rental-frontend
npm run dev
```

## Demo tenant

- Email: `demo@gmail.com`
- Password: `VedaOwner#2026!`
- Company: `comp_demo_seed01`

## Tests

```bash
cd car-rental-backend && npm test -- --runInBand
cd car-rental-frontend && npm test -- --run
cd car-rental-frontend && npx playwright test
```

## Mobile checks

- Use Chrome device emulation or a real device.
- Check `/admin/handover`, `/admin/approvals`, `/admin/audit-logs` and `/admin/offline-queue`.
- Confirm:
  - Sticky action bars do not cover inputs.
  - Drawers scroll independently.
  - Camera and file inputs work.
  - Service worker/offline shell works in production preview.

## Accessibility checks

- Keyboard-only navigation through handover and approval flows.
- Focus returns to the trigger after closing a modal or drawer.
- Upload and sync status changes are announced.
- Touch targets are at least 44 px for primary actions on mobile.

## Realtime

Socket.IO connects to the API origin. If the backend restarts, the client reconnects automatically. Dev CORS accepts localhost origins on any port.
