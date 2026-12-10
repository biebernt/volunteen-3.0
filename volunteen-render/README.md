# VOLUNTEEN

**Your free time deserves a side quest.** · *Good plans. Real impact.*

A full-stack platform for VOLUNTEEN, a youth-led volunteering organization. It has three parts that share one database:

| Area | URL | Who |
|---|---|---|
| Public site | `/`, `/quests`, `/community`, `/about`, policies | Everyone |
| Member Area | `/dashboard`, `/quest-log`, `/achievements`, `/profile`, `/notifications` | Signed-in members |
| VOLUNTEEN HQ | `/hq/...` | Admins (everything) and supervisors (registrations, attendance, validation, read-only elsewhere) |

## Stack

- **Node.js 20+**, **Express 5**, server-rendered **EJS** views (no build step)
- **SQLite** via `better-sqlite3` — a single file, persistent, zero setup. Schema in `src/db/schema.sql`
- `bcryptjs` password hashing, server-side sessions stored in SQLite, CSRF tokens, `helmet` security headers, rate-limited login/sign-up
- `zod` server-side validation for every form, `multer` for image uploads (type and size checked, random file names)
- Chart.js for HQ analytics (served locally). Fonts are self-hosted, so the site makes **no third-party requests**

## Quick start

```bash
npm install
cp .env.example .env          # then set SESSION_SECRET (see below)
npm run create-admin -- --email you@volunteen.org --first Ana --last Pérez --username ana --birthdate 1998-04-02
npm start                     # http://localhost:3000
```

`create-admin` asks for a password (input hidden), or reads it from `ADMIN_PASSWORD`. Log in with that account and you land in VOLUNTEEN HQ.

Generate a session secret with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

### Optional: sample data for trying things out

```bash
npm run seed:demo             # creates sample partners, Quests, members and history
npm run seed:demo -- --remove # deletes ALL sample rows, never touches real ones
```

Every sample row is flagged `is_demo = 1`. While sample data exists, the site shows a "Demo mode" ribbon and HQ shows a warning that metrics include it. You can also remove it from **HQ → Site content & settings**. Sample accounts all use the password `Volunteen2026` (the script prints the emails).

**Never run the seed on the production database.** The platform's real source of truth is what members and HQ create.

## Environment variables

| Variable | Default | Notes |
|---|---|---|
| `NODE_ENV` | `development` | Set `production` when deployed (enables secure cookies, requires a secret) |
| `PORT` | `3000` | |
| `SESSION_SECRET` | — | **Required in production**, 32+ random characters |
| `SESSION_DAYS` | `7` | How long a login lasts |
| `DATABASE_FILE` | `data/volunteen.db` | SQLite file path |
| `UPLOAD_DIR` | `uploads` | Where cover images, logos and avatars are stored |
| `APP_TIMEZONE` | `America/Panama` | Quest dates and times are local to this zone |
| `TRUST_PROXY` | `0` | Set `1` behind a reverse proxy or load balancer that terminates HTTPS |

## How the operating model works

1. An admin creates a Quest in **HQ → Quests → New Quest** (save as draft or publish).
2. Published Quests appear in the Quest Explorer. Drafts are invisible to members.
3. A member reads the briefing and registers. The server enforces:
   - no duplicate registrations, no joining full Quests (they go on the **waiting list** instead)
   - minimum age, and **verified guardian consent** for under-18s when the Quest requires it
   - a cap on upcoming registrations (default 3) and no overlapping Quests
4. If the Quest needs approval, HQ approves, rejects (with an optional kind note) or waitlists in **Applications**. When a spot frees up, the waiting list is promoted automatically.
5. Members can cancel until the Quest's cancellation deadline (default 24h before).
6. Once the Quest starts, HQ marks **attended** or **no-show**.
7. HQ **validates** each participation with verified hours and a role (participant, helped organize, led).
8. Only validated participations count. Levels, auto-badges and the Quest Log update immediately, and the member gets a notification (and a celebration on their dashboard). Undoing a validation recalculates everything.

### Levels and badges

| Level | Rule |
|---|---|
| Rookie | 1 validated Quest |
| Explorer | 3 validated Quests |
| Regular | 5 validated Quests |
| Quest Leader | Validated as "helped organize" on a Quest |
| Game Master | Validated as "led the Quest" |

Auto-badges reward first steps, trying different causes and coming back. Manual badges (Team Player, Safety First, Spark, plus any you create in **HQ → Achievements & levels**) recognize responsibility and collaboration. Nothing rewards raw hours, and the registration cap keeps the system from pushing teens to overdo it.

## Safeguarding and privacy

- Birthdate, email and guardian details are never shown to other members. Public profiles don't exist. Members only see their own data.
- Under-18s must give a guardian's name and contact at sign-up and start with consent **pending**. HQ verifies consent (**HQ → Members → member**) before they can join consent-required Quests.
- There is **no messaging or direct contact** between members, or between members and adults.
- Every Quest has required safety and adult supervision fields shown in its briefing.
- Admin-only actions are protected on the server for the whole `/hq` router. Changing a URL as a member returns 403.
- Members can change their password and delete their account. Terms, Privacy and Safeguarding pages are at `/terms`, `/privacy`, `/safeguarding`. Have them reviewed by someone qualified for your jurisdiction before launch.
- Sensitive HQ actions are recorded in the **Activity log**.

## HQ reports

**HQ → Impact & analytics** shows monthly activity, causes, partners, retention (volunteers who came back for a second Quest) and attendance rate, all computed from database records. CSV exports: `/hq/reports/monthly.csv`, `categories.csv`, `partners.csv`, `completions.csv`.

## Tests

```bash
npm test
```

Runs the full workflow against an in-memory database: sign-up validation and hashing, guardian consent, role-based access, CSRF, the complete create → publish → register → attend → validate → achievements → Quest Log cycle, approval queues, drafts, suspensions and analytics.

## Deploying

Any host that runs Node 20+ with a persistent disk works (a VPS, Render or Railway with a volume, Fly.io with a volume, etc.).

1. Set `NODE_ENV=production`, a strong `SESSION_SECRET`, and `TRUST_PROXY=1` if HTTPS is terminated by a proxy.
2. Put `DATABASE_FILE` and `UPLOAD_DIR` on the persistent disk.
3. `npm ci --omit=dev && npm start`, then `npm run create-admin` once.
4. Back up the SQLite file and uploads folder regularly (e.g. `sqlite3 data/volunteen.db ".backup backup.db"`).

Serverless platforms without a persistent disk are not suitable as-is.

## Project map

```
src/
  server.js          entry point
  app.js             Express setup, security headers, routers
  config.js          environment config
  db/schema.sql      database schema
  db/index.js        connection + reference data (categories, badge rules, default content)
  lib/registrations.js  registration rules and the HQ workflow (all transactional)
  lib/gamification.js   levels, badges, progress
  lib/stats.js          analytics queries
  lib/validation.js     zod schemas for every form
  lib/auth.js, session.js, security.js   auth, sessions, CSRF
  routes/public.js, auth.js, member.js, hq.js
views/               EJS templates (public, auth, member, hq, partials)
public/              CSS, JS, fonts, images
scripts/             create-admin, seed-demo
test/                workflow tests
```
