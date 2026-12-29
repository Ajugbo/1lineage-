# 1Lineage

1Lineage is a private, family-centred social network built around a collaboratively maintained family tree. This repository contains the phase-1 foundation: Google sign-in, profiles, family tree editing and quick add, profile-claim invitations, and a text feed with comments and reactions.

## Repository layout

```text
apps/
  api/                 Stateless Express API, Drizzle schema/migrations, seed script
  mobile/              Expo Router app for Android, iOS, and web
packages/
  shared/              Shared TypeScript types and Zod request schemas
docs/modules/
  messaging/ events/ memorabilia/ money/ bonded-families/
                       Documented placeholders only; no phase-1 implementation
.github/workflows/     Pull-request CI, manual Android build, manual migration
```

The API uses the Neon pooled URL at runtime. Drizzle Kit reads the direct Neon URL for schema migrations. Every tree/feed/invite operation is scoped to a verified family membership. A family invite creates a pending claim; it never claims a person automatically. Parent links are checked under a per-family transaction lock and a recursive graph walk before insertion.

## Requirements

- Node.js 22 or newer
- pnpm 12 (`npm install --global pnpm@12.31.0` if needed)
- A Neon PostgreSQL project
- Google Cloud OAuth clients for web, Android, and iOS
- Vercel account for API and web deployments
- Expo/EAS account for cloud Android builds

## Local setup

1. Copy `.env.example` to `.env`. Use actual values for your local project; do not commit `.env`.
2. In Neon, create a PostgreSQL project and copy both connection strings:
   - Set `DATABASE_URL` to the **pooled** connection string (the hostname contains `-pooler`). The API uses this for runtime queries and transactions.
   - Set `DATABASE_URL_DIRECT` to the **direct** connection string. Drizzle Kit uses this for migrations.
   - Keep `sslmode=require` and use the exact strings Neon provides. The app does not use a Replit database.
3. In Google Cloud Console, configure the OAuth consent screen and create these OAuth 2.0 client IDs:
   - **Web application:** add `http://localhost:8081` under Authorized JavaScript origins for local web sign-in. Set the same origin in `WEB_ORIGIN`. Use this client ID in both web variables and `GOOGLE_CLIENT_ID_WEB`.
   - **Android:** use package name `com.ajugbo.onelineage`. Obtain the SHA-1 for each signing certificate you use (debug and EAS/release) with `keytool -list -v -keystore <keystore-path> -alias <alias>` or `eas credentials --platform android`. Add the package name and SHA-1 to the Android OAuth client. Set `GOOGLE_CLIENT_ID_ANDROID` to this ID. For native ID tokens, the app also configures the web client ID as the server client ID.
   - **iOS:** use bundle ID `com.ajugbo.onelineage`. Set `GOOGLE_CLIENT_ID_IOS` and `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`, and set `GOOGLE_IOS_URL_SCHEME` to the reversed iOS client ID (`com.googleusercontent.apps...`).
   - The API verifies Google ID tokens against the configured client IDs. OAuth client IDs are public identifiers, not secrets; `AUTH_JWT_SECRET` is a secret and must be generated randomly.
4. Install and initialize the workspace:

   ```sh
   pnpm install
   pnpm db:generate
   pnpm db:migrate
   pnpm db:seed
   ```

   `db:seed` adds a fictional four-generation North-Vale family and a non-login seed account. Re-running it does not duplicate that seed family.
5. Start the API and Expo app in separate terminals:

   ```sh
   pnpm --filter @1lineage/api dev
   pnpm --filter @1lineage/mobile dev
   ```

   The API listens on port 3001. Expo serves web on port 8081 by default; use its QR code or device targets for Android/iOS. Native Google sign-in uses a development build because it includes a native module.

## Commands

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm db:generate
pnpm db:migrate
pnpm db:seed
```

`pnpm db:generate` creates a Drizzle SQL migration from `apps/api/src/db/schema.ts`. Review generated SQL before applying it. `pnpm db:migrate` reads only `DATABASE_URL_DIRECT`.

## Vercel deployment

Create two Vercel projects from this monorepo:

1. **API:** set the project root to `apps/api`. The checked-in `vercel.json` routes requests to the Express handler. Add `DATABASE_URL`, all `GOOGLE_CLIENT_ID_*` values, `AUTH_JWT_SECRET`, `WEB_ORIGIN`, and `NODE_ENV=production` to the Vercel environment.
2. **Web app:** set the project root to `apps/mobile`. `vercel.json` runs `expo export --platform web` and serves `dist`. Set `EXPO_PUBLIC_API_URL` to the API deployment URL, `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, and any iOS/EAS config needed by builds. Add the final Vercel web origin to the Google web OAuth client and `WEB_ORIGIN` in the API project.

Set `WEB_ORIGIN` to one exact origin (scheme, hostname, and port, without a path). The API allows credentialed requests only from that origin.

## GitHub Actions configuration

- `CI` runs lint, type checks, and tests for pull requests.
- `Android build` is manually triggered. Choose `apk` for testing or `aab` for release; EAS performs the native build and the workflow downloads the resulting artifact.
- `Database migration` is manually triggered and runs Drizzle Kit against the direct Neon connection.

Configure these GitHub repository secrets/variables:

- **Secrets:** `DATABASE_URL_DIRECT` for the migration workflow; `EXPO_TOKEN` for EAS; Vercel deployment secrets are managed in Vercel, not required by these workflows.
- **Variables:** `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`, `GOOGLE_IOS_URL_SCHEME`, and `EAS_PROJECT_ID` for Android builds. Google client IDs are public values; they may instead be stored as secrets if your organization prefers.

Initialize EAS once from `apps/mobile` with `pnpm dlx eas-cli init`, copy the project ID to `EAS_PROJECT_ID`, then configure Android signing credentials in EAS. Add the public API URL and Google client ID values to both the GitHub Actions variables and the EAS `preview`/`production` environments; cloud build workers do not inherit arbitrary GitHub runner environment variables. The `preview` profile produces an APK; `production` produces an AAB. Never commit signing keys or OAuth client secrets.

## Phase-1 privacy notes

- Family membership is checked on the API before accessing family resources. The API does not expose public tree or feed queries.
- Living profiles start private. Minor profiles are flagged, and birth/death dates are omitted from tree responses for minors.
- Claiming requires an existing family member to approve a pending request.
- Possible quick-add duplicates are warnings only; no people or trees are merged automatically.
- Account export returns the account and its authorized family data. Account deletion removes family access, revokes refresh tokens, and anonymizes the account; if the deleting account was the last family member, that empty family is removed. Shared genealogy records may remain unclaimed, and authored feed content can remain attributed to “Deleted account.”
- Messaging, events, memorabilia, money, and bonded families are documented placeholders. No payment code is included.

## Not verified here

The repository can be linted, type-checked, and unit-tested without external credentials. Google OAuth, Neon migrations against a real project, Vercel deployment, EAS Android builds, and the five-minute 20-relative phone workflow require project credentials/devices and must be verified by the operator.
