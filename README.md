# Car Booking & Rental Management System

Full-stack production ready Car Booking & Rental system built with NestJS (Backend) and React / Vite (Frontend).

## 🚀 Quick Links & Repositories
- **GitHub Repository**: [https://github.com/srikanth112236/car-book](https://github.com/srikanth112236/car-book)

---

## 🛠️ Project Architecture
```text
car-booking/
├── render.yaml                                              # Root Render Blueprint (Backend + Frontend auto-deploy)
├── docker-compose.yml                                       # Full-stack local & production Docker orchestration
├── .gitignore                                               # Root gitignore rules
└── car_rental_separate_apps_opencode_build_pack/
    ├── car-rental-backend/                                  # NestJS API App
    │   ├── Dockerfile                                       # Backend Multi-stage Docker build
    │   ├── render.yaml                                      # Standalone Render Web Service Spec
    │   ├── .env.example                                     # Backend environment variables template
    │   └── src/
    └── car-rental-frontend/                                 # React Vite Frontend App
        ├── Dockerfile                                       # Frontend NGINX multi-stage Docker build
        ├── nginx.conf                                       # Single Page Application routing config
        ├── render.yaml                                      # Standalone Render Static Site Spec
        ├── vercel.json                                      # Vercel SPA routing spec
        ├── netlify.toml                                     # Netlify SPA routing spec
        └── src/
```

---

## 🌐 Deploying to Render (Step-by-Step Guide)

### Option 1: Automatic Blueprint Deployment (Recommended)
1. Push this repository to GitHub: `https://github.com/srikanth112236/car-book`.
2. Log into [Render Dashboard](https://dashboard.render.com/).
3. Click **New +** -> **Blueprints**.
4. Connect your GitHub repository (`car-book`).
5. Render will automatically detect `render.yaml` at the root and create two services:
   - `car-rental-backend` (Node Web Service)
   - `car-rental-frontend` (Static Site)
6. Configure environment variables in the Render Dashboard:
   - `car-rental-backend`:
     - `MONGODB_URI`: Your MongoDB Atlas URL (e.g. `mongodb+srv://user:pass@cluster.mongodb.net/car-rental`)
     - `REDIS_URL`: Your Redis URL (e.g. Upstash Redis or Render Redis)
     - `WEB_URL`: The URL generated for your frontend (e.g. `https://car-rental-frontend.onrender.com`)
   - `car-rental-frontend`:
     - `VITE_API_BASE_URL`: The URL generated for your backend (e.g. `https://car-rental-backend.onrender.com/api/v1`)

---

### Option 2: Manual Render Deployment

#### Deploy Backend (Web Service)
1. Go to **Render Dashboard** -> **New +** -> **Web Service**.
2. Connect your GitHub repository (`srikanth112236/car-book`).
3. Set the configuration:
   - **Root Directory**: `car_rental_separate_apps_opencode_build_pack/car-rental-backend`
   - **Environment**: `Node`
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm run start:prod`
4. Add Environment Variables from `.env.example`:
   - `PORT`: `4000`
   - `NODE_ENV`: `production`
   - `MONGODB_URI`: `<Your MongoDB Connection String>`
   - `REDIS_URL`: `<Your Redis Connection String>`
   - `JWT_ACCESS_SECRET`: `<Random 32+ char secret>`
   - `JWT_REFRESH_SECRET`: `<Random 32+ char secret>`

#### Deploy Frontend (Static Site)
1. Go to **Render Dashboard** -> **New +** -> **Static Site**.
2. Connect your GitHub repository (`srikanth112236/car-book`).
3. Set the configuration:
   - **Root Directory**: `car_rental_separate_apps_opencode_build_pack/car-rental-frontend`
   - **Build Command**: `npm install && npm run build`
   - **Publish Directory**: `dist`
4. Add Rewrite Rule under **Redirects/Rewrites**:
   - **Source**: `/*`
   - **Destination**: `/index.html`
   - **Action**: `Rewrite`
5. Add Environment Variable:
   - `VITE_API_BASE_URL`: `https://car-rental-backend.onrender.com/api/v1`

---

## 🐳 Docker Deployment (Local & Cloud VMs)

Run full stack (MongoDB, Redis, NestJS Backend, NGINX Frontend) with one command:

```bash
docker-compose up --build -d
```

- Frontend will be live on: `http://localhost`
- Backend API will be live on: `http://localhost:4000/api/v1`

---

## 🧪 Local Development Setup

### Backend Setup
```bash
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend
npm install
cp .env.example .env
npm run start:dev
```

### Frontend Setup
```bash
cd car_rental_separate_apps_opencode_build_pack/car-rental-frontend
npm install
cp .env.example .env
npm run dev
```

### Public website & lead form

The marketing site is served at `/` and includes Home, Services, Fleet, Platform
(SaaS), Pricing, Blog, About, Contact, FAQ and the legal pages. Every fleet card
opens a full detail page at `/fleet/:id` with specifications, gallery, self-drive
and chauffeur options, and a pre-filled quote form. The authenticated apps stay
where they were:

- Staff console: `/admin` (login at `/login`)
- Customer portal: `/customer`
- Platform console: `/superadmin`

The public site is a light editorial theme with Syne display type and Manrope
body type. Scroll motion is handled by Lenis smooth scrolling synced with GSAP
ScrollTrigger (scrub, reveal and pinned scenes) plus Framer Motion interactions.
Marketing pages share a premium hero system with page-specific imagery,
mouse-follow spotlight, tilt, stat chips and a marquee strip. All public forms
write to the server:

- Enquiry / booking form → `POST /api/v1/public/leads`
- Footer newsletter → `POST /api/v1/public/content/newsletter`
- Cookie preferences → `POST /api/v1/public/content/consent`

Each enquiry stores a page-level `source` (for example
`website:fleet-detail:honda-city:self-drive`) and the selected vehicle model, so
the CRM can see which page and car generated the lead.

Content is managed from the staff console under **Website**:

- `/admin/website/blog` — create, edit, preview, publish and delete articles
- `/admin/website/pricing` — manage the plans shown on `/pricing`
- `/admin/website/newsletter` — view and export newsletter subscribers

Seed the initial public content for a tenant with:

```bash
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend
npm run seed:content comp_demo_seed01
```

Pricing and blog reads are tenant-scoped and use the same company ID as the
public form:

| Where | Variable | Purpose |
| --- | --- | --- |
| Backend | `PUBLIC_LEAD_API_KEY` | API key expected by public write endpoints |
| Frontend (build-time) | `VITE_PUBLIC_API_KEY` | Key sent by the public forms |
| Frontend (build-time) | `VITE_LEAD_COMPANY_ID` | Tenant that receives leads, posts and consent records |

Demo tenant login: `demo@gmail.com` / `Demo@123`. Platform SuperAdmin accounts
are only seeded when `SEED_SUPERADMIN_EMAIL` and `SEED_SUPERADMIN_PASSWORD` are
set — there is no hard-coded production password.

### Tests

- Backend: `npm test` in `car-rental-backend` (Jest).
- Frontend: `npm test` in `car-rental-frontend` (Vitest unit tests for formatting
  and permission parsing).
- End-to-end: `npm run test:e2e` in `car-rental-frontend` (Playwright, system Chrome).
  Open the HTML report with `npm run test:e2e:report`. A narrative audit report is
  generated at `car-rental-frontend/application-e2e-report.html` from the latest
  `test-results/results.json`.

### Environment notes

- Never commit real `MONGODB_URI`, Redis or payment credentials. `render.yaml`
  prompts for them as `sync: false`.
- Redis is optional. If it is unreachable the API starts normally with
  cache/queue disabled and does not retry forever.
- `npm run dev` uses port 5173. If it is occupied, run
  `npm run dev -- --port 5174`.
