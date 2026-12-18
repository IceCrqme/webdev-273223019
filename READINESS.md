# Deployment readiness

## Live URL

The app is deployed at `https://p01--club-events--9pqmnx64xxql.code.run`, matching
`course.json`. After pushing commit `bcee92b` on 2026-11-30, `/health`, `/`, `/my-events.html`,
`/organizer.html`, and `/api/events` returned HTTP 200. The live `app.js`, `my-events.js`,
`organizer.js`, `styles.css`, `my-events.html`, and `organizer.html` were byte-for-byte
identical to the committed local files. The health endpoint reports process liveness only;
the successful `/api/events` response additionally confirms a database-backed read.

```sh
node checks/ex4.mjs
curl -i https://p01--club-events--9pqmnx64xxql.code.run/health
```

The health endpoint reports process liveness only; it does not check that SQLite can read
or write. Verify a database-backed page as well as `/health`.

## Concise deployment plan

1. Build the image and run one application instance with a persistent Docker volume
   mounted at `/data`; set `DB_PATH=/data/club_events.db`. Do not use container-local
   storage or `:memory:` for deployment.
2. Set `NODE_ENV=production`, `PORT=3000`, and a stable, randomly generated
   `SESSION_SECRET` through the host's secret manager. Put the instance behind HTTPS;
   set `TRUST_PROXY=1` only when the TLS-terminating proxy is trusted.
3. Confirm startup initialization, then check `/health` and database-backed behavior
   such as `/api/events`. Restart or replace the container and verify the same SQLite
   data remains available. Arrange and test volume backups before production use.
4. Keep `course.json`'s `liveUrl` synchronized with the deployed HTTPS origin. After each
   release, verify the live frontend and `/health` with `node checks/ex4.mjs`.

## Build and run

The image uses Node 22, runs as the non-root `node` user, initializes the SQLite database
at startup, and expects persistent storage mounted at `/data`.

```sh
docker build -t club-events .
docker volume create club-events-data
docker run -d --name club-events \
  -p 3000:3000 \
  -v club-events-data:/data \
  -e NODE_ENV=production \
  -e PORT=3000 \
  -e DB_PATH=/data/club_events.db \
  -e SESSION_SECRET='<generate-a-long-random-value>' \
  club-events
docker inspect --format='{{.State.Health.Status}}' club-events
curl -i http://localhost:3000/health
```

Generate a session secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
Set secrets through the deployment platform's secret manager, not a Dockerfile, image,
source file, or committed `.env`. Keep the persistent volume when replacing or restarting
the container. The included database initializer creates the tables and seeds example
events only when there are no events.

## Environment variables

| Variable | Required | Runtime behavior |
| --- | --- | --- |
| `SESSION_SECRET` | Yes | Missing value prevents the HTTP app from starting. Use a long random secret and keep it stable between restarts. |
| `PORT` | No | Listening port; defaults to `3000`. |
| `NODE_ENV` | Deployment | Set to `production` so session cookies are Secure. |
| `DB_PATH` | No | SQLite file path; defaults to `database/club_events.db`. The image sets `/data/club_events.db`. |
| `TRUST_PROXY` | No | Set to `1` only behind a trusted TLS-terminating reverse proxy. |
| `GOOGLE_CLIENT_ID` | Optional | Enables Google sign-in only when all three Google settings are valid. |
| `GOOGLE_CLIENT_SECRET` | Optional | Server-side OAuth credential; never expose or log it. |
| `GOOGLE_REDIRECT_URI` | Optional | Exact callback URL: `<https-origin>/api/auth/google/callback` (localhost HTTP is permitted for local development). |
| `GEMINI_API_KEY` | Optional | Enables the server-side Gemini suggestion request. Missing key uses the deterministic fallback. |
| `MCP_USER_ID` | MCP process only | Trusted process-level student identity used for the MCP registration tool; never a tool argument. |

`DATABASE_URL`, `PUBLIC_BASE_URL`, and `MODEL_NAME` remain in `.env.example` as legacy
template placeholders and are not read by the current application. The Gemini client
currently hard-codes `gemini-2.0-flash`; setting `MODEL_NAME` does not change it.

## Failure modes

- Missing `SESSION_SECRET`, an unwritable database directory, or an invalid `DB_PATH`
  prevents startup. Check container logs and volume permissions; do not fix by deleting
  the database.
- `/health` can return 200 even if a later database operation fails. Check application
  logs and exercise a database-backed page after deployment.
- Missing or invalid Google configuration leaves email/password authentication available;
  Google sign-in reports that it is unavailable.
- Gemini missing configuration, provider errors, rate limits, invalid responses, or its
  five-second timeout produce a deterministic editable fallback. Manual description entry
  remains available; suggestion generation never creates or publishes an event.
- SQLite persistence requires the `/data` volume to survive container replacement. A
  single file-backed SQLite database is not configured for multi-replica concurrent
  deployment.

## Four states

On 2026-11-30, `npm test` passed 151 tests and `node checks/ui-browser.mjs` passed all
browser assertions using an isolated local app, disposable SQLite database, and synthetic
accounts. The browser audit exercised loading, empty, error, and success states, keyboard
navigation, focus visibility, layout, and model suggestion behavior; no production
accounts or model provider were used. Its cold-load pass measured CLS 0.0000 for all five
routes at 380, 768, and 1280 CSS pixels. Held-response tests verified reserved loading
cards on Events, My Events, and Organizer at all three widths. Persistent screenshots are
linked from `docs/UI.md`.

`node checks/ex4.mjs` passed 34/34, including live health and homepage checks. Chromium
verified `html[lang]` and title semantics, but its accessibility tree omitted the language
property; no screen-reader speech was tested. The UI checklist is complete based on its
documented evidence, not on unperformed manual claims.

## Request waterfall

1. A browser request reaches the Express app; static pages are served from `public/`.
2. Express session middleware reads the HTTP-only session cookie and loads the session
   from SQLite. The user role is loaded from the database, not accepted from browser input.
3. Organizer dashboard API requests require an authenticated organizer session; state
   changes also require the session CSRF token.
4. The organizer suggestion endpoint validates the title and keywords, calls the existing
   description service, and returns a suggestion only. Event creation remains a separate,
   explicit organizer action.
5. Services enforce business rules and the data layer accesses SQLite. MCP project tools
   call the same service functions instead of executing their own SQL.

## Security

- Serve production traffic over HTTPS. The app uses HTTP-only, SameSite=Lax session
  cookies and enables the Secure cookie flag in production. Configure proxy trust only
  when the deployment actually has a trusted TLS-terminating proxy.
- Keep session, Google OAuth, and Gemini secrets in the host's secret manager. The Gemini
  key is sent only in a server-to-Google request header. Do not put keys in browser assets,
  logs, Docker build arguments, or this repository.
- Google identity comes from verified OIDC tokens; account linking requires an authenticated
  session, explicit intent, and CSRF protection. Email/password remains available when
  Google settings are absent.
- Organizer operations use the current database role, session authorization, and CSRF
  protection on writes. Students cannot manage organizer events.
- Store SQLite and session data only on the persistent private volume. No at-rest
  encryption or automated backup/restore procedure has been verified; protect the volume
  and arrange backups with the hosting provider.
- Event title and keywords are sent to Google only when an organizer invokes AI generation
  and `GEMINI_API_KEY` is configured. No registration, account, or session data is sent
  with that request. Review Google's applicable API terms and retention policy before
  production use.

## Gaps, ranked by risk

1. **High — deployment persistence and recovery:** `/health` and the homepage have
   responded over HTTPS, but database persistence across restarts, backups, and restore
   have not been verified.
2. **Medium — model availability and price:** the Gemini client is pinned in code to
   `gemini-2.0-flash`. The official pricing page accessed 2026-11-25 does not list that
   model, so a current per-call dollar price cannot be substantiated. Do not enable a paid
   production key until model availability and current input/output token rates are
   confirmed at [Google AI pricing](https://ai.google.dev/gemini-api/docs/pricing). A
   billable call is calculated as `(input tokens × input rate + output tokens × output
   rate) / 1,000,000`; output is capped at 300 tokens, input size varies, and actual cost
   is not measured here. No real provider call was made for this work.
3. **Medium — organizer provisioning and recovery:** public registration creates students;
   there is no verified deployment procedure for provisioning an organizer, nor a tested
   database backup/restore or multi-instance setup.

## Model

The model is an optional event-description suggestion, not a source of event facts. With
the key configured, the server sends the organizer-entered event title and keywords to
Google's Gemini API (`gemini-2.0-flash`) and requests at most 300 output tokens. No dates,
locations, user identities, registrations, or other database records are included. The
five-second timeout, malformed response, provider error, missing configuration, or rate
limit results in the deterministic fallback; the organizer can edit the text manually.
Suggestions are never saved or published automatically.

**Cost evidence:** checked the official [Gemini API pricing page](https://ai.google.dev/gemini-api/docs/pricing)
on 2026-11-25. That page redirects to the current AI Studio pricing and does not provide a
rate for this code's `gemini-2.0-flash` model. Therefore this report does not claim a
current dollar cost or describe the call as free. Verify the model and rates before
configuring a paid key. The calculation formula and output cap above are the only cost
estimate supported by the current implementation.

## MCP

The MCP server uses stdio, not a public HTTP endpoint. The process owner/client controls
who can invoke it. Project tools list events and read event details through the event
service; registration uses the trusted `MCP_USER_ID` process setting, verifies that user
exists, and delegates to the registration service. The user ID is not accepted in tool
arguments. Anyone able to run the process with a different configured ID can act as that
identity, so only trusted clients should receive the MCP configuration. MCP does not
provide an independent per-caller authentication mechanism.

## How I checked

- `npm test`, `node checks/ui-browser.mjs`, and `node checks/ex4.mjs` results are recorded
  in `AGENT_LOG.md`. The browser audit uses only local synthetic data and mocked model
  responses; screenshots are in `docs/ui-evidence/`.
- `npm run coverage` passes the existing project thresholds (93.18% statements/lines,
  90.66% branches, and 98.24% functions) and all four 100% service-layer metrics. The
  service cleanup uses `Promise.finally` so c8 does not count V8's unexecuted synthetic
  `finally` delimiter ranges as missing branches; the timeout cleanup itself is exercised.
- Post-push production health, homepage, database-backed events read, and changed frontend
  assets were verified; the asset bytes matched the local committed files. The previous CI
  coverage failure is historical; these final checks ran locally on uncommitted changes,
  so no CI result for this revision is claimed. Database persistence across restarts, live
  OAuth, and paid-model calls are not claimed.

## Exercise 5 verification — 2026-12-16

The incoming peer review was processed and the results are
documented in REVIEW.md.

| Verification | Result |
| --- | --- |
| Mocha tests | 163/163 passed |
| Legacy backend checks | Passed |
| Exercise 5 structural checks | 16/16 passed |
| Acceptance criteria references | 26/26 filled |
| Test-first functional fixes | 3 completed |
| GitHub Actions run #35 | All four jobs passed |

### Test-first evidence

| Finding | Test commit | Fix commit | RED CI | GREEN CI |
| --- | --- | --- | --- | --- |
| R1 | 4a6bf87 | 49dd6bb | #30 | #31 |
| R2 | 905e363 | f01fa68 | #32 | #33 |
| R3 | 9ac4fae | 0f89236 | #34 | #35 |

The existing coverage gates passed in CI.
No acceptance criteria, existing tests or coverage thresholds
were removed or reduced.

Additional limitations: timezone ordering in the organizer and
registration lists has not been separately regression-tested.
Other delayed AI error scenarios have not been exhaustively tested.

Previously documented production limitations remain applicable.
The latest functional fixes have not yet been independently
verified on the deployed application.

## 2026-12-17 — Live Gemini verification

The original gemini-2.0-flash model was replaced by
gemini-3.5-flash-lite.

Live provider verification from Northflank:
- Model discovery: HTTP 200.
- Real text generation: HTTP 200.
- Confirmed model version: gemini-3.5-flash-lite.
- Input tokens: 10.
- Output tokens: 99.
- Total tokens: 109.
- API key stored in Northflank environment variables.

This verifies direct provider connectivity and generation.
End-to-end generation through the deployed application
still requires verification.

Earlier model references and pricing observations above
describe the previous implementation.

### Live application service verification — 2026-12-17

- Gemini client: successful response in 1495 ms.
- Original 5000 ms timeout triggered the expected fallback.
- Service with a 15000 ms timeout returned fallback: false in 5389 ms.
- Default timeout increased to 15000 ms.
- All 10 event description service tests passed.
- Browser-based organizer demonstration remains to be verified.

### Live Google OAuth verification — 2026-12-17

- Google OAuth Web Application client configured.
- Real Google sign-in successfully completed.
- Tested through VS Code Codespaces port forwarding.
- Redirect URI: http://localhost:3000/api/auth/google/callback
- Authenticated Google user displayed in the application.
- Public Northflank OAuth remains unconfigured because
  its redirect domain was rejected by Google.

### MCP session authentication — 2026-12-17

- Replaced trusted process-level user IDs with MCP_SESSION_TOKEN.
- Registration resolves the current user through SQLiteSessionStore.
- Registration requires the student role.
- Legacy MCP_USER_ID no longer grants registration access.
- Session identity tests: 5/5 passed.
- Project MCP tool tests: 7/7 passed.
- SQLite session store tests: 3/3 passed.
- MCP protocol checks: 12/12 passed.
- Full automated test suite: 169 tests passed.

A complete end-to-end MCP registration using a real
authenticated session remains to be verified.
Earlier MCP identity descriptions document the previous implementation.

### Manual demonstration verification — 2026-12-18

- Isolated demonstration database initialized successfully.
- Three upcoming events displayed correctly.
- Student registration and login verified.
- Event registration and My Events verified.
- Cancellation restores available capacity.
- Real Google OAuth login verified on localhost:3002.
- GitHub CI #41: all four jobs passed.
- Northflank deployment 53885bf: running.

### Additional manual verification — 2026-12-18

- Local demo organizer account created successfully.
- Organizer authentication and dashboard access: PASS.
- Real Gemini description generation through the UI: PASS.
- Event creation and editing through the dashboard: PASS.
- Event capacity updated from 25 to 30: PASS.
- AI fallback with API key disabled: PASS.
- Manual description entry remains available.
- Added GET /api/events/:eventId using the same service
  function as the MCP event details tool.
- Isolated REST endpoint integration test: PASS.

### Final regression verification — 2026-12-18

- Automated tests: 172 passed.
- Statements and lines: 93.02%.
- Branches: 90.59%.
- Functions: 98.24%.
- Service layer coverage: 100%.
- Coverage exit code: 0.
- Numbered migrations applied successfully on fresh
  and previously initialized databases.
- Repeat Google OAuth login and event registration: PASS.

### Additional authentication verification — 2026-12-18

- Google account linking requires a matching verified email.
- Authentication service tests: 25/25 passed.
- Google OAuth tests: 14/14 passed.
- SQLite session integration tests: 8/8 passed.
- Successful MCP registration using a synthetic student
  session in a real SQLite test database: PASS.
- Registration after session revocation: rejected.
- Full HTTP-login-to-MCP-process verification remains untested.
- Public-domain Google OAuth remains a known limitation.
