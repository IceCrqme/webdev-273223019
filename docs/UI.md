# UI checklist

<!-- Exercise 4 hands this in. Tick an item only when you have checked it, and replace
     the "how I checked" line with what you actually did. An unticked box is not a
     failure: it is a gap you then write into READINESS.md. A ticked box you cannot
     demonstrate at the defence is worse than an unticked one. -->

"Modern" is not a style. It is a short list of things a user notices when they are
missing: the screen tells you what is happening, you can get through it with a keyboard,
the text is readable, and nothing jumps around while it loads.

## Layout and typography

- [x] **One spacing scale and one type scale.** Sizes come from a small set of design tokens, not from numbers typed where they were needed.
  - How I checked: `node checks/ui-browser.mjs` scanned stylesheet spacing and `font-size` declarations and passed with values using CSS tokens. `--space-control-y`, `--text-section-heading`, and `--text-card-heading` retain the former 10px, 20px, and 19.2px values.
- [x] **Responsive at 380, 768 and 1280 pixels wide.** No horizontal scrollbar, no text running under another element.
  - How I checked: the previously documented user-reported Chrome review covered 380, 768, and 1280 CSS pixels. Playwright Chromium also found no document horizontal overflow on all five pages at each width. It did not automate overlap detection; screenshots show the event page at all three widths and the organizer page at 768px.
  - Captures: [events at 380px](ui-evidence/browser-viewport-380.png), [768px](ui-evidence/browser-viewport-768.png), [1280px](ui-evidence/browser-viewport-1280.png); [organizer at 768px](ui-evidence/browser-organizer-768.png).
- [x] **Nothing jumps while the page loads.** Images and cards reserve their space before their content arrives.
  - How I checked: `node checks/ui-browser.mjs` held each list API response and measured visible, non-focusable, `aria-hidden` placeholders before release at 380, 768, and 1280px: Events 3 cards, My Events 1, Organizer 2; each measured 240px high. Placeholders cleared after empty and error responses. The cold-load audit also measured CLS 0.0000 with no tracked element movement on all 15 route/viewport combinations (cache disabled, 150ms/50KB/s). Captures: [Events loading](ui-evidence/events-loading.png), [My Events loading](ui-evidence/my-events-loading.png), [Organizer loading](ui-evidence/organizer-loading.png).

## The four states, on every screen

A screen that only handles "it worked" is a screen that lies to the user on the day it matters.

- [x] **Loading.** Something tells the user the app is working, within about 100 ms.
  - How I checked: `node checks/ui-browser.mjs` measured feedback at 33ms for events, 98ms for login, 50ms for registration, 33ms for My Events, 10ms for organizer events, and 52ms for the model suggestion. The audit held relevant requests open; see [events loading](ui-evidence/events-loading.png) and [model thinking](ui-evidence/model-thinking.png).
- [x] **Empty.** The screen says what this list is for and what to do next, instead of showing nothing.
  - How I checked: the browser audit returned empty arrays and asserted “No upcoming events. Check back soon,” “No registrations yet. Browse upcoming events,” and “No events to manage yet. Use the Create an event form.” The [events empty capture](ui-evidence/events-empty.png) shows the first state; the other two messages were verified by browser assertions.
- [x] **Error.** A sentence a person can read. Never a raw JSON body, never a stack trace, never just "Error".
  - How I checked: `node checks/ui-browser.mjs` intercepted failures for events (503), registrations (500), login (401), organizer events (500), and model description (503). Each showed readable UI without exposing the mocked response body. See [events error](ui-evidence/events-error.png) and [model failure](ui-evidence/model-failure.png).
- [x] **Success.** The user can see that what they did took effect, without reloading the page to find out.
  - How I checked: in the isolated browser audit, a student registered and cancelled an event and an organizer created an event; each showed success and updated the current page. The audit explicitly confirmed organizer creation did not navigate/reload. See [registration success](ui-evidence/events-success.png).

## Keyboard and accessibility

- [x] **The main flow works with the keyboard alone.** Sign in, do the core action, sign out, without touching the mouse.
  - How I checked: Playwright keyboard input used Tab, typing, Enter, Shift+Tab, and Enter to sign in, register for an event, and sign out; the audit confirmed the signed-out state.
- [x] **The focused element is visible.** A `:focus-visible` outline that is not switched off.
  - How I checked: the browser audit tabbed through visible focusable controls on all five pages and checked for a visible computed outline or shadow and an in-viewport target; it reported no failures.
- [x] **Text contrast is at least 4.5:1.** Name the tool you measured with.
  - How I checked: the custom Playwright Chromium computed-color scan in `checks/ui-browser.mjs` found no normal-text contrast failures on all five pages (4.5:1 threshold; large text 3:1). It does not report a minimum ratio.
- [x] **Every input has a label** a screen reader reads, not just placeholder text.
  - How I checked: Chromium accessibility-tree checks found every visible login, registration, and organizer field name in the tree. No physical screen reader was used.
- [x] **The page has a correct `<title>` and `lang`.**
  - How I checked: Chromium confirmed the document title, `html[lang]="en"`, and `:lang(en)` matching on all five pages; each title also matched the accessibility-tree root name. Chromium's tree did not expose a language property, and no screen-reader speech was tested.
- [x] **Touch targets are at least 44 pixels.**
  - How I checked: Playwright measured visible links, buttons, and fields at 380px; all targets were at least 44×44 CSS pixels.

## The model feature

- [x] **It shows that it is thinking.** A model call is slow and a free service may have been asleep; a frozen button is the worst possible answer.
  - How I checked: a held Playwright route delayed the mocked description response; loading feedback and the disabled button appeared in 53ms. Capture: [model thinking](ui-evidence/model-thinking.png).
- [x] **It shows when it failed,** and the rest of the screen still works.
  - How I checked: the mocked model endpoint returned 503; the page showed a readable failure and the description field remained editable. Capture: [model failure](ui-evidence/model-failure.png). A provider timeout was not separately exercised.
- [x] **The user can tell the model's suggestion from a fact.** It is labelled as a suggestion, not presented as data the app knows.
  - How I checked: the mocked response populated the editable description field and the page announced “Review and edit it before creating the event”; the audit changed the field before saving.

## Decisions

- [x] **Dark mode, or a written decision not to have one.**
  - Decision: keep one light theme for this course app; an alternate theme is outside the current scope. This is a written decision, not a claim of dark-mode support.

## Evidence

<!-- Screenshots of at least the four states of one screen, and of the model feature
     thinking and failing. A link to them is enough; they do not have to be in the repo. -->

### Assessment record · 2026-11-26

The first local probe used `DB_PATH=:memory:`; because the initializer and app are
separate processes, that did not share the initialized schema. It verified `/health`
and static pages only, not the event API or UI. Follow-up testing used the disposable
file `/tmp/club-events-ui-ex4-20261126/club_events.db`, initialized and seeded with the
project scripts. With `PORT=3100`, `/health` returned 200 and `/api/events` returned
three future events. `/`, `/login.html`, `/register.html`, `/my-events.html`, and
`/organizer.html` each returned 200 with `text/html` and a page title. These are HTTP
checks only, not rendered layout, state timing, or accessibility checks.

The user subsequently reported manual Chrome checks at 380, 768 and 1280 CSS pixels,
plus account registration, duplicate-email handling, event registration and
cancellation, and successful logout. The responsive-layout checklist item is ticked
based on that report. The interaction results are recorded here, but do not by
themselves verify the broader keyboard, accessibility, or four-states-on-every-screen
criteria below.

At that assessment, screenshots shown in chat were conversation-only and no repository
screenshots or durable links existed. The chat images were not claimed as evidence for
states or pages they did not show. The deployment and checker status recorded above
were also specific to that date; current browser evidence is below.

### Browser evidence · 2026-11-30

`node checks/ui-browser.mjs` ran Chromium 159.0.8154.6 against a local app with a
disposable SQLite database and synthetic student/organizer accounts. The model endpoint
and selected API failures were intercepted; no production accounts/data or real model
provider were used. Viewport captures are full-page screenshots at 900px viewport
height; state captures use 768px width except the event-registration success capture
(1280px).

**Events states**

![Events loading at 768px](ui-evidence/events-loading.png)
![Events empty at 768px](ui-evidence/events-empty.png)
![Events error at 768px](ui-evidence/events-error.png)
![Event registration success at 1280px](ui-evidence/events-success.png)

**Model states**

![Model thinking at 768px](ui-evidence/model-thinking.png)
![Model failure at 768px](ui-evidence/model-failure.png)

### Reserved card verification

The previously missing list-space check is now supported by held-response browser
assertions and the three loading captures linked above. No manual verification is
needed for this visual loading behavior.
