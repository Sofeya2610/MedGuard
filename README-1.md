# MedGuard

**MedGuard** is a web application for managing a personal medication course. It helps a patient keep a list of prescribed medicines with doses and schedules. It checks how those medicines combine with each other and with the patient's diagnoses, sends reminders before every dose, and tracks how well the course is followed.

The application has three roles:

- **Patient** keeps the medication course, gets reminders, marks doses as taken, snoozed or skipped, runs compatibility checks and exports reports.
- **Caregiver** has read-only access, granted by the patient, to adherence and dose history, and can receive alerts about missed doses.
- **Administrator** manages reference data (drug register, interaction database, manual rules) and has **no access** to patients' medical data.

Main features:

- **Compatibility check:** finds drug–drug interactions, duplicated active substances and contraindications for ICD-10 diagnoses. The highest severity wins, and a major interaction must be acknowledged before a medicine is saved.
- **Time-zone-aware scheduling:** reminders by email, browser push or Telegram, with quiet hours.
- **Daily intake dashboard:** a 24-hour "day rail" and taken / snoozed / skipped / missed statuses.
- **Adherence statistics:** 7, 30 and 90 days, with PDF and CSV reports.
- **Bilingual interface:** Ukrainian and English. The layout works from 360 px phones up to wide desktop screens.

> ⚠️ **Disclaimer.** MedGuard is a reference tool, not medical advice. The database does not cover every possible interaction, so the absence of a warning does not mean a combination is safe. Any change to treatment must be agreed with a doctor.

---

## Tech stack

| Layer | Main technologies |
|---|---|
| **Frontend** | React 19 + TypeScript, Vite 8, Tailwind CSS 4, shadcn/ui (Radix UI), React Router, TanStack Query |
| **Backend** | Node.js 24 + TypeScript, Express 5, Zod, JWT |
| **Database** | SQLite (better-sqlite3) |
| **Testing** | Vitest, Testing Library, Supertest |
| **Tooling** | npm workspaces, ESLint, Prettier |

### Project structure

```
sofa_web/
├─ client/              # React SPA (Vite)
│  ├─ public/           # Service worker, manifest, icons
│  └─ src/
│     ├─ app/           # Router and application shell
│     ├─ features/      # Screens: auth, today, course, check, history, care, admin, settings…
│     ├─ shared/        # API client, UI components, hooks, helpers
│     ├─ i18n/          # Ukrainian and English texts
│     └─ pages/         # Public pages
├─ server/              # Express REST API
│  ├─ src/
│  │  ├─ modules/       # Feature modules: auth, prescriptions, interaction, adherence, care, admin…
│  │  ├─ core/          # Auth, roles, errors, validation, rate limits, cache
│  │  ├─ db/            # Connection, migrations, demo seed
│  │  ├─ jobs/          # In-process reminder scheduler
│  │  ├─ integrations/  # Mail, Telegram, Web Push, RxNorm, openFDA
│  │  ├─ cli/           # Admin and data import commands
│  │  └─ docs/          # OpenAPI specification
│  ├─ scripts/          # Build and database backup helpers
│  ├─ test/             # Test helpers and tests
│  └─ data/             # SQLite database and datasets (not in git)
├─ shared/              # Zod schemas and types used by client and server
├─ docs/                # Plan, progress, decisions, test results
├─ .env.example         # Environment template
└─ package.json         # npm workspaces and commands
```

---

## Running the project locally

### Requirements

- **Node.js 24** (LTS) and npm 10+
- About **1 GB** of free disk space for dependencies
- Git (optional)

### 1. Get the code and install dependencies

```bash
git clone <repository-url> sofa_web
cd sofa_web
npm install
```

### 2. Configure the environment

```bash
cp .env.example .env
```

The `.env` file lives in the project root and is used by both `npm run dev` and `npm start`. Open it and set at least:

| Variable | Value |
|---|---|
| `JWT_ACCESS_SECRET` | Any random string, 32+ characters |
| `DEMO_PASSWORD` | Optional, password for demo accounts (default `DemoPass-2026!`) |

All other values work out of the box for local development. Relative paths in `.env` (such as `./data/medguard.sqlite`) are resolved from the `server/` folder. Emails are printed to the console (`MAIL_DRIVER=console`).

### 3. Create the database and demo data

```bash
npm run db:migrate
npm run db:seed
```

### 4. Start in development mode

Open two terminals:

```bash
# Terminal 1 — API on http://localhost:3000
npm run dev

# Terminal 2 — web app on http://localhost:5173
npm run dev:web
```

Open **http://localhost:5173** in the browser.

### 5. Or run a production build

```bash
npm run build
npm start
```

Set `NODE_ENV=production` in `.env` first. The API then serves the built web app from the same origin. Open **http://localhost:3000**. API documentation is at `/api/docs`, and a health check is at `/health`.

### Demo accounts

| Role | Email | Password |
|---|---|---|
| Patient | `demo@medguard.local` | `DemoPass-2026!` |
| Caregiver | `caregiver@medguard.local` | `DemoPass-2026!` |
| Administrator | `admin@medguard.local` | `DemoPass-2026!` |

Demo data is synthetic and for testing only.

### Useful commands

| Command | Description |
|---|---|
| `npm test` | Run all tests (API, shared package, web) |
| `npm run typecheck` | TypeScript check for all workspaces |
| `npm run lint` | ESLint |
| `npm run sync:ddinter -- --download` | Download and import the DDInter interaction database |
| `npm run sync:drlz -- data/<file>.csv` | Import the Ukrainian drug register from a CSV file in `server/data/` |
| `npm run create-admin -- you@example.com` | Create an administrator account (`ADMIN_PASSWORD` in `.env`) |

### Optional: browser push notifications

Generate VAPID keys and put them in `.env`:

```bash
npx web-push generate-vapid-keys
```

```
VAPID_PUBLIC_KEY=...
VAPID_PRIVATE_KEY=...
```

### Troubleshooting

- **`better-sqlite3` fails to install.** Use Node.js 24 LTS, which has prebuilt binaries.
- **Port is busy.** Change `PORT` in `.env`. The web dev server uses 5173.
- **"Too many requests" on login.** Authentication is limited to 10 requests per minute; wait a minute.
- **No reminder emails arrive.** With `MAIL_DRIVER=console`, emails, including verification links, are printed in the API terminal.
