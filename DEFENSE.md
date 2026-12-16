# Defence notes

## What it does

Club Events helps university students discover upcoming club events, reserve places and cancel their own registrations. Organizers manage events and can request editable AI-generated descriptions before explicitly saving an event.

Demo: open Events, sign in, register for an event, open My Events and cancel the registration; then demonstrate the Organizer Dashboard and the AI suggestion or its fallback using a local test organizer.

## The three files I will open

1. `src/services/eventService.js` — to explain where event and registration business rules belong, including capacity and duplicate registration checks.
2. `src/routes/eventRoutes.js` — to explain the boundary between HTTP requests and service functions, and how the routes turn service results into HTTP responses.
3. `src/services/eventDescriptionService.js` — to explain model suggestions, failure handling and the deterministic fallback.

Before the defence, I will open these files and identify the exact functions used in the demo.

## Decisions I can defend

- Stack: Node.js and Express serve a plain HTML, CSS and JavaScript frontend. This keeps the application small and avoids a separate frontend build. SQLite provides persistent relational storage without a separate database server. A larger multi-instance deployment would justify reconsidering the database and application architecture.
- Where the rules live: HTTP routes handle requests and responses, services contain business rules, and the data layer accesses SQLite. MCP tools reuse service functions instead of maintaining another implementation of registration rules. This reduces duplicated logic and makes behavior easier to test.
- Authentication and authorization: Authentication identifies the signed-in user; authorization determines which actions that user may perform. Local passwords are hashed with bcrypt. Google sign-in uses OpenID Connect with verified identity tokens and explicit account linking. Organizer operations use the current database role, and protected writes use CSRF protection. Students manage only their own registrations.
- The model, and why that one: The current client uses Gemini 2.0 Flash for a small text-generation task: suggesting a description from an organizer-entered title and keywords. A hosted model avoids running a local model. The output is capped at 300 tokens, with a five-second timeout and a deterministic fallback. The result is editable and never automatically published. I would reconsider the model if availability, cost or output quality made it unsuitable. Current pricing and live provider behavior have not been verified.
- What the MCP server exposes, and what it deliberately does not: `list_events`, `get_event_details` and `register_for_event` expose event discovery and registration through stdio. The registration tool uses a trusted process-level identity and the shared registration service. The interface is intended for trusted clients, not as an independently authenticated public service. The listed project tools do not expose organizer event management or account administration.
- The database shape: Users represent accounts and roles; events contain event details and capacity; registrations connect users to events; linked authentication accounts connect external identities to local accounts. Sessions are persisted in SQLite. This relational structure separates event data from participation records and supports checking capacity and duplicate registrations.

## How I know it works

- The December 16 test run passed all 163 Mocha tests plus the legacy backend checks. The browser audit exercised loading, empty, error and success states, keyboard navigation, focus visibility, responsive layout and model suggestion behavior using synthetic data and mocked model responses.
- AC-7 and AC-20 through AC-25 describe registration behavior, including capacity, duplicates, cancellation and error responses. AC-9 and AC-10 cover editable AI descriptions and manual fallback. AC-11 covers MCP tools and shared rules. The recorded OAuth suite passed 14 mocked cases; these are not live Google verification.
- Recorded project coverage: 93.18% statements/lines, 90.66% branches and 98.24% functions. Service coverage reached 100% in all four metrics. Coverage measures executed code, not whether every possible behavior has been tested.
- Exercise 4 passed 34/34 structural checks, including live health and homepage checks. The readiness report records successful database-backed event reads and matching deployed frontend assets. It does not establish persistence across container replacements.
- Exercise 5 passes all 16 structural checks. Five incoming peer-review findings were addressed: three functional fixes, one documented false positive and one documentation correction. All three functional fixes have separate test-first commits and RED/GREEN CI evidence. GitHub Actions run #35 passed all four jobs.

## What is wrong with it

1. High: Database persistence across restarts, backup and recovery have not been verified. SQLite deployment assumes a single instance with a persistent volume.
2. Medium: The configured Gemini model's current availability and pricing are unverified. No real provider call is claimed. The manual and deterministic fallback remain available.
3. Medium: Organizer provisioning and recovery procedures have not been verified for production.
4. Live Google OAuth has not been independently demonstrated; the documented OAuth tests use mocked responses.
5. The MCP registration identity is trusted at the process boundary, not independently authenticated per caller. The configuration must remain limited to trusted clients.
6. All 26 traceability references are now filled. Additional timezone ordering scenarios and asynchronous AI error cases have not been independently tested.

## The thing in this repository I did not write and cannot explain

This section requires my own honest assessment before submission. A candidate for further study is `src/services/googleOAuthService.js`: I will trace the sign-in and explicit account-linking flows and explain the purpose of state, nonce, PKCE and identity-token verification in my own words. I will replace this paragraph with what I actually understand and what remains unclear after reviewing the code. I do not claim that I have already completed this study.
