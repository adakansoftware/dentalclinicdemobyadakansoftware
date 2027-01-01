# Adakan Dental Demo

Production-grade dental clinic demo and core booking system built with Next.js 15, Prisma, and PostgreSQL.

## Stack

- Next.js 15
- React 19
- TypeScript strict mode
- PostgreSQL + Prisma
- Tailwind CSS
- Vercel deployment

## Core Capabilities

- Public clinic website with services, specialists, reviews, FAQ, and contact
- Bilingual public site: Turkish (canonical, unprefixed) and English (`/en/*`)
- 5-step appointment booking flow with optional complaint step
- Appointment lookup and cancellation by full name + phone
- Admin panel for appointments, services, specialists, FAQ, reviews, working hours, blocked slots, and settings
- Bot protection, rate limiting, origin validation, request hardening, and observability
- Operational health endpoint and smoke-test coverage

## Local Setup

### 1. Install

```bash
npm install
```

### 2. Configure environment

Create your `.env` or `.env.local` file and fill production-like values.

Minimum required values:

```env
DATABASE_URL=postgresql://...
DIRECT_URL=postgresql://...
SESSION_SECRET=your-32-char-or-longer-secret
NEXT_PUBLIC_APP_URL=https://your-domain.example
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=change-this-admin-password
SMS_ENABLED=false
```

Recommended additional values:

```env
CRON_SECRET=your-strong-cron-secret
HEALTHCHECK_SECRET=your-healthcheck-secret
NEXT_PUBLIC_SITE_URL=https://your-domain.example
NEXTAUTH_URL=https://your-domain.example
TURNSTILE_SECRET_KEY=...
NEXT_PUBLIC_TURNSTILE_SITE_KEY=...
```

### 3. Prepare database

```bash
npm run db:generate
npm run db:migrate
npm run db:seed
```

### 4. Upgrade an existing database

For a fresh empty database, all migrations run with the command above.
Use the seed only in a disposable development database.

For installations created with `db push`, first back up and restore to staging.
Compare tables, column types, foreign keys and enums with
`prisma/migrations/0001_baseline/migration.sql`. Only on a matching database
without migration history, register the existing baseline once with
`npx prisma migrate resolve --applied 0001_baseline`. Never mark the second
migration as applied manually. Review active overlaps and invalid time strings
before deployment. The exclusion constraint needs btree_gist and a table lock.
Schedule a maintenance window. If a conflict exists, resolve the underlying
booking with the clinic before retrying. Do not delete records automatically.

Run `npm run db:migrate` then `npx prisma migrate status`. Confirm the health
check sees both active appointment indexes. The migration does not resize
historical bookings. Review visits whose stored length differs from the service
duration before confirming them.

Migration 0003 adds status history for new application writes. Deploy it before
upgrading the application. It does not reconstruct earlier events. Changes
share the booking transaction and are deleted with the parent appointment.

### 5. Run locally

```bash
npm run dev
```

## Patient verification and reminders

Lookup and cancellation require SMS_ENABLED=true, NetGSM credentials and a
canonical HTTPS NEXT_PUBLIC_SITE_URL or NEXT_PUBLIC_APP_URL. The recipient
opens the link, then resubmits the same form on that page within five minutes.
One link covers one operation, name and number, plus the date for cancellation.
Only Turkish mobile numbers can use this flow. Lookup covers upcoming active
appointments. Cancellation also requires exactly one matching visit on that day.
Changing or replacing the appointment invalidates the cancellation link. If unavailable, contact the
clinic. Each request can incur an additional SMS charge. Links are sensitive.
Keep request URLs and provider credentials out of proxy logs.

Configure CRON_SECRET and a host capable of five-minute schedules.
The SMS worker runs every five minutes. Reminders are checked at 09:00,
13:00, 17:00 and 20:00 Istanbul time. Monitor exhausted messages and reconcile
provider receipts after timeouts before any manual resend.

## Validation Commands

Use an isolated PostgreSQL database for all checks. Export TEST_DATABASE_URL
with a local URL such as postgresql://clinic_test:PASSWORD@127.0.0.1:5432/clinic_test
without query parameters. Point DATABASE_URL and DIRECT_URL at the same test
database before migrations, seed and build. Set SMS_ENABLED=false and use
test-only credentials. Run `npm run test:booking` for 50 concurrent requests.
The smoke suite needs a seeded specialist and a production build.
For SMS concurrency checks use a separate migrated local database named
`clinic_sms_test` with an empty SmsLog. Set TEST_DATABASE_URL to that database
and run `npm run test:sms`. The test replaces fetch before importing the SMS provider.


Run these before every production deploy:

```bash
npm run verify:fast  # lint + typecheck + unit tests
npm run verify       # lint + build + unit tests + smoke test
```

Or run the individual steps:

```bash
npm run lint
npm run typecheck
npm run test
npm run build
npm run test:smoke
```

## Continuous checks and recovery drill

The Clinic checks workflow runs on pushes, pull requests and manual dispatch.
It uses disposable PostgreSQL databases and generated credentials. It never
deploys the application or connects to the clinic database.

For a local browser run, set SMOKE_PORT to 3418 and both NEXT_PUBLIC_APP_URL
and NEXT_PUBLIC_SITE_URL to http://127.0.0.1:3418 before the build. Use the
isolated seeded database described above, with both Turnstile keys unset.
Run `npx playwright install chromium`, `npm run build` and `npm run test:browser`.
Alternatively set TEST_BROWSER_CHANNEL to chrome for an installed Chrome.
The browser creates a synthetic booking and removes only that booking.

The CI restore drill archives the test database, restores into a fresh database,
compares all application tables, and reruns booking integration tests on the copy.
For an independent rehearsal set TEST_DATABASE_URL and RESTORE_DATABASE_URL to
distinct local clinic_test connections. Stop test writes during the comparison.
Run `node scripts/verify-restore.mjs` before any writes to the restored copy.
The comparison loads disposable fixtures into memory. Do not use it on patient
data. Production backup schedules, retention and recovery access must be checked
separately with the hosting provider.

## Health Endpoint

`/api/health` now reports more than simple uptime.

In production, access should be protected with `Authorization: Bearer $HEALTHCHECK_SECRET`.

It includes:

- database connectivity
- environment readiness
- canonical URL presence
- bot protection readiness
- cron secret readiness
- SMS mode
- SMS queue health. A warning indicates pending work older than 15 minutes,
  rejected messages with exhausted retries, or uncertain delivery. A worker
  interrupted during dispatch leaves a marker that becomes review-only after
  its lease expires. Reconcile against NetGSM receipts before manual action.
  Never requeue an uncertain delivery automatically.
- DB hardening index presence

Response also includes:

- `status`: `ok`, `warn`, or `error`
- `checks`: individual diagnostic items
- `X-Health-Status` response header

## Slots API

`/api/slots` now exposes operational cache visibility with:

- `X-Slots-Cache: HIT`
- `X-Slots-Cache: MISS`

This helps smoke tests and live diagnostics.

In production, requests without a same-site `Origin` or `Referer` are rejected.

## Admin Login

- URL: `/admin/login`
- Credentials are created from `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and optional `ADMIN_NAME` during `npm run db:seed`

Do not keep shared or demo credentials in real deployments.

## Production Release Checklist

Use this order for a real release:

1. Set all production environment variables in Vercel.
2. Confirm `NEXT_PUBLIC_APP_URL` and canonical domain are correct.
3. Follow the migration procedure in section 4.
4. Provision the clinic administrator separately from demo data.
5. Verify all migrations are applied.
6. Deploy to Vercel.
7. Verify `/api/health` returns `ok` or expected `warn` state.
8. Verify `/api/slots` returns `X-Slots-Cache`.
9. Run the isolated smoke suite before releasing.
10. Check admin login, booking flow, appointment lookup, and cancellation manually once.

## Security Operations

Distributed backend protection is active after schema apply.

For production rollout and Cloudflare/WAF steps, see:

- [PRODUCTION_HARDENING.md](./PRODUCTION_HARDENING.md)
- [cloudflare-waf-rules.md](./cloudflare-waf-rules.md)

## Notes

- The repository is ready for production-style deployment.
- The remaining difference between demo and full production is mostly operational discipline, real client data, and real infrastructure verification.
