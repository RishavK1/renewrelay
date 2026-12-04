# RenewRelay

Client renewal management for agencies: track service dates, collect client decisions
and record provider follow-through and invoicing separately.

## Project structure

- `apps/web` — application UI, authentication and backend API.
- `apps/marketing` — marketing site and development-only product UI previews.
- `apps/worker` — scheduled notifications, delivery and background processing.
- `packages` — shared UI, contracts, domain logic, database and integrations.
- `infra` — local services and deployment configuration.
- `tests` — unit, UI-contract and integration checks.

## Run against hosted services

Requires Node.js 22.23.5 and npm. Install dependencies with `npm ci` and generate
the database client with `npm run db:generate`.

The application now requires Supabase Auth and the matching restricted-role hosted
database connections. Put the pinned project URL, publishable key, runtime DB URLs,
application origin and SMTP settings in the ignored `.env.supabase.local` file.
Use `.env.example` for the supported setting names. On macOS/Linux restrict the
private file with `chmod 600 .env.supabase.local`.

```sh
npm run dev
# Or, after npm run build:
npm start
# In another terminal:
npm run worker
```

These local launch commands read only the hosted private configuration, validate
the project pin and verified database TLS, and pass only the settings required by
the selected service. Management tokens and migration credentials are excluded.
The worker honors `OUTBOUND_MAIL_ENABLED`; billing and permanent purge remain
separately controlled. Authentication emails are sent by Supabase's configured SMTP
service; business email queues require the worker. Deployed processes use their
platform's managed environment settings and standalone release entry points.

Docker PostgreSQL and Mailpit are retained only for isolated synthetic regression
suites. Keep their loopback configuration in the ignored `.env`, and run
`docker compose up -d --wait` before the integration checks below. They are not the
normal app's database or mail provider. Never run a local fixture migration against
the hosted project; hosted migrations and provider-owned schemas use the separate
reviewed migration procedure.

## Frontend and authentication

Run `npm run dev:marketing` for the marketing site at `http://127.0.0.1:3001`.
Product previews on that origin are development-only and use simulated data.
The app’s authentication logo returns to the public homepage through `/home`;
keep both local servers running when moving between the app and marketing pages.
Homepage login and trial links use `NEXT_PUBLIC_APP_ORIGIN` from `.env` (locally
`http://127.0.0.1:3000`). Configure the intended HTTPS app origin before building
the marketing site for another environment; public link values are fixed at build time.

The application origin supports signup, email verification, login, password recovery and sign-out. Authenticator MFA and recovery-code
screens are retired. Sensitive account actions still require recent authentication. Password recovery uses one-hour, single-use email links and revokes
existing sessions after a reset. The workspace directory lists real memberships and
checks access when opening a workspace. Verified users can create a workspace
with its owner membership and trial, with same-request retry protection. Renewal lists, filters, draft/active creation, details, cycle revisions and draft activation are connected.
Staff renewal workflows also support assignment/recurrence, offline instructions,
explicit approval waivers, provider blockers, recorded provider outcomes with one
next cycle for recurring renewals, invoice tracking, withdrawal, archiving and
paginated cycle history. These record staff work; they do not operate a provider,
issue an invoice or take a payment. Staff decision requests, secure email-code client responses and staff question
resolution are connected locally. Queued requests are delivered by the worker;
client decisions do not perform provider work. Team invitations, acceptance, revocation, active-work reassignment and ownership
transfer are connected. Account sessions, security activity, personal exports and eligible account deletion are connected. Workspace timezone
review, exports, deletion/recovery and CSV import review/commit are connected.
Subscription UI uses the existing billing APIs; the normal local environment keeps
payment services disabled until separately configured and verified. Workspace delivery tracking,
owner-only recorded alerts and explicit safe resend review are connected locally.
Clients can be listed and added within a
selected workspace. Client details, renaming, contact creation/editing and client/contact
archiving are connected, with pagination, version checks and same-request retries.
Email changes and contact archives revoke current decision access; clients with
active renewals cannot be archived. Preview screens do not imply that their backend
connections are complete.

## Checks and builds

```sh
npm run check
npm run build
npm run build:marketing
RR_TEST_PG_CONTAINER=renewrelay-postgres-1 npm run test:auth
RR_TEST_PG_CONTAINER=renewrelay-postgres-1 npm run test:foundation
```

The focused auth suite requires a completed application build and local database
configuration. It creates an isolated synthetic database and starts its own app/SMTP
fixtures on ports 3547/3548. The broader foundation suite uses app3559, SMTP3548
and a local fake payment provider3549, never a live payment provider. Run these
suites sequentially because they share the SMTP fixture port. Use the actual Compose container name, or omit
`RR_TEST_PG_CONTAINER` if PostgreSQL client tools are installed locally.

`npm run build:release` assembles the standalone web and worker release. Database
migrations use a separate principal; deployed runtime connections use restricted
roles and verified TLS. Local checks do not establish deployment readiness.

The generated API inventory is [api-contract.json](packages/contracts/api-contract.json).
Use `npm run contracts:check` to verify it and `npm run contracts:generate` after
reviewing endpoint changes. License notices are in
[THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt) and alongside bundled assets.

Supabase Auth is the normal application identity provider. Google sign-in is
controlled by SUPABASE_GOOGLE_ENABLED and requires the corresponding provider
credentials in Supabase. Its hosted-provider flow has been verified on the local
application origin; production redirects and Google publishing/branding remain
release configuration. Authenticator MFA is retired. Historical authentication fixtures remain
restricted to explicit loopback-only disposable test databases; they cannot serve
as a hosted provider fallback. Current application testing uses a local HTTP origin
backed by hosted services; it is not a production deployment.
