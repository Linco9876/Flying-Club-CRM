# Flying Club CRM

Vite/React frontend for the Bendigo Flying Club, hosted on Cloudflare Pages and backed by Supabase.

See the [CRM capability guide](docs/CRM_CAPABILITY_GUIDE.md) for the membership lifecycle, booking controls, instructor duty/supervision capabilities and deployment checklist.

## Edit locally

```powershell
npm install
npm run dev
```

Open the local URL printed by Vite. Edit files under `src/`; Vite refreshes the browser as files change.

## Review changes in the local portal beta

On the Windows development PC, open **BFC Portal Beta** from the desktop shortcut or run `npm run beta` in this folder. The launcher uses Docker Desktop and opens **http://127.0.0.1:5177**. It shows the current workspace and refreshes as frontend files change. The first launch may take several minutes while Supabase downloads containers and prepares the database.

Open `output/portal-beta/Beta logins.txt` for the local admin, instructor, student and pilot accounts. Staff enrol in two-factor authentication as usual. The beta includes sample bookings, aircraft and courses. Data entered here persists on this PC. Use Chrome DevTools device mode to compare phone and desktop in the full portal.

The launcher starts a dedicated Supabase instance with local-only ports and no hosted credentials. It applies migrations to this instance and keeps scheduled production jobs disabled. Authentication emails are captured by the local inbox at **http://127.0.0.1:55324**. Xero, Stripe, Brevo and Cloudflare-only services are unconfigured. The launcher keeps a small list of adaptations for replaying historical production migrations locally. The normal production workflow is a separate release step.

Close the beta command window to stop Vite. To also stop Supabase while retaining beta test data, run `npx supabase stop --workdir output/portal-beta`.

### Open the same beta on a phone

With the PC beta running, open **BFC Beta on Phone** from the desktop or run `npm run beta:phone`. Turn on Tailscale on the phone using the same account as this PC, then open the URL printed by the launcher. The phone uses the same sample logins and test database. Keep the PC and both beta commands running. After a frontend edit, let the phone build finish and reload the page.

Only the built frontend and its local Supabase routes are shared through Tailscale Serve. The phone launcher checks the Tailscale account and shares the preview within the tailnet. It does not serve the Vite development file tree or local login file. To stop sharing the address, run `tailscale serve --http=8187 off`.

## Duty Clock PWA

The lightweight installable instructor PWA lives in `apps/duty-clock/`. It uses the same Supabase login and duty records as the portal without a separate App Store or Play Store build.

```powershell
npm --prefix apps/duty-clock install
Copy-Item apps/duty-clock/.env.example apps/duty-clock/.env
npm run duty-pwa:start
```

See `apps/duty-clock/README.md` for installation and device-testing requirements.

## Publish the frontend

The production Cloudflare Pages project is `bendigo-flying-club-portal`. Its custom domain is `portal.bendigoflyingclub.com.au`.

Cloudflare's legacy Git production and preview deployments are disabled. Production is published only by `.github/workflows/deploy-production.yml` after the protected `main` quality checks pass and the GitHub `production` reviewer approves the deployment.

For an explicitly authorised manual recovery deployment, run:

```powershell
npm run deploy:cloudflare
```

The command builds `dist/` and deploys it to the production branch. It bypasses the GitHub reviewer workflow, so it is for documented recovery use only. SPA fallback routing is configured in `public/_redirects`.

## Acceptance testing

`npm run test:acceptance:recovery` provisions disposable users for all six roles in the isolated Supabase recovery project, tests authenticated iPhone/WebKit and Android/Chromium viewport journeys including staff MFA, then removes the users. These are browser emulations, not physical-device results.

The manual **Quality Gates** workflow also provides `run_real_device_acceptance`. When selected, it starts a private BrowserStack Local tunnel and runs the same six authenticated role journeys, including staff MFA, on a physical iPhone and Android device. It requires `BROWSERSTACK_USERNAME`, `BROWSERSTACK_ACCESS_KEY`, `SUPABASE_ACCESS_TOKEN`, and `SUPABASE_RECOVERY_PROJECT_REF` as GitHub repository secrets. Disposable users and MFA factors are removed after the run.

## Edit Supabase

This checkout is linked locally to Supabase project `joarmzswpufrduectjse` (`Flying Club CRM`). Supabase CLI link state is machine-local and intentionally ignored by Git.

Check migration state:

```powershell
npm run supabase:status
```

Create a database change as a migration, edit the generated SQL, review it, then push it:

```powershell
supabase migration new describe_your_change
supabase db push --dry-run
npm run supabase:push
```

Edge Functions live under `supabase/functions/`. Deploy them with:

```powershell
npm run supabase:functions:deploy
```

Never place service-role, database, Stripe, Xero, or other secret keys in frontend `VITE_*` variables or commit them. Supabase Edge Function secrets belong in Supabase; CI secrets belong in GitHub repository secrets.

Membership address suggestions use the no-key Photon/OpenStreetMap provider by default. For Google Places, configure `ADDRESS_AUTOCOMPLETE_PROVIDER=google` and `GOOGLE_MAPS_PLATFORM_API_KEY` as Supabase Edge Function secrets. Do not expose the Google key through a frontend `VITE_*` variable.

## Supabase Auth redirects

Keep the Supabase production Site URL set to `https://portal.bendigoflyingclub.com.au` and allow `https://portal.bendigoflyingclub.com.au/reset-password` as a redirect URL. Local development can use `VITE_AUTH_REDIRECT_ORIGIN` in an ignored `.env.local` when needed.
