# Peer review — Campus Events

## Review information

- Author of reviewed project: Aleksandar Dimitrov Moev (273223004)
- Repository: `webdev-273223004`, branch `main`
- Reviewed commit: `d6a4d209eab36fa5028a37b27b0c66f825f143a2`
- Reviewer: Artem Vieshkin (273223019)
- Review date: 15 December 2026

## Scope and method

Two agent passes (Gemini and Copilot) preceded manual review. The reviewer used an isolated local Codespace, synthetic accounts, a local application and the project's existing test commands. No changes were committed to the reviewed repository. The final working tree was clean. Findings below distinguish retained evidence, provisional earlier observations and incomplete verification. Severity is a reviewer proposal, not an official grade.

## Findings and verdicts

| ID | Finding | Source | Proposed severity | Verdict | Evidence and recommendation |
|---|---|---|---|---|---|
| R1 | Login processing consistency | B1 | Medium | Confirmed | Earlier local review recorded inconsistent processing of rejected sign-in requests. Review the authentication implementation for consistent handling. No production impact established. |
| R2 | Registration around event start | B2 | Low | Confirmed | Local review recorded a registration completing after the event began; the request began before the event. Clarify the intended time boundary in AC-9 and ensure consistent enforcement. |
| R3 | Concurrent organiser departures | B3 | Low | Unsure | Earlier review summary reported reproduction, but the original supporting evidence is not retained in the material used for this draft. Review the club membership invariant before final acceptance. |
| R4 | Past event editing | B4 | Low | Unsure | Partial reproduction reported. The intended editing policy and complete evidence need clarification. |
| R5 | Input type validation | B5 | Medium | Unsure | Partial reproduction reported; exact evidence is not retained here. Review input contracts and validation consistency. |
| R6 | HTTP middleware ordering | B6 | Low | Unsure | Earlier summary reported an observation, but original evidence is not retained here. Review middleware responsibilities and ordering. |
| R7 | Skip-to-content accessibility | B7 | Medium | Unsure | Earlier summary reported reproduction; the original keyboard observation is not available in this draft. Verify that the skip link moves focus to the main content. |
| R8 | Responsive UI text overflow | B8 | Medium | Confirmed | Chrome DevTools on the local Events screen: viewport/content widths 380/980 px, 768/1127 px, and 1280/1280 px. Long text visibly exceeds the available space at narrower widths. This conflicts with the responsive checklist in `docs/UI.md`. Use appropriate word wrapping and card width constraints, and add responsive regression checks. |
| R9 | Malformed cookie handling | B9 | Low | Unsure | Earlier summary reported reproduction, but the original response and supporting evidence are not retained here. Review graceful handling of invalid session input. |
| R10 | Atomic sign-up | B10 | Low | Confirmed | A controlled local failure during session creation left an account recorded even though sign-up reported failure. A retry reported the account already existed. Consider transactional account/session creation or a clear recovery flow. Successful recovery by normal sign-in was not independently verified. |

## Independent verification

| Area | Evidence | Result |
|---|---|---|
| Authorization | Local functional check: ordinary member could not edit or delete an organiser's event; the event and title remained unchanged; organiser edit succeeded. Existing AC-11 tests also passed. | Pass for tested scenarios |
| Architecture | Route imports delegate to services; MCP project handlers import services; source search found no SQL statements in routes, services or MCP. `SPEC.md` acknowledges HTTP cookie configuration inside the authentication service. | Pass with documented caveat |
| MCP | `npm run mcp:check`: 12/12; `test/mcp.test.js`: 7/7, including shared service rules, protocol and error handling. | Pass |
| Model fallback | `test/suggest.test.js`: 16/16, including missing key, timeout, provider errors, invalid output and deterministic fallback. Browser showed a labelled basic suggestion; applying it populated the title and the user could edit it. | Pass for tested cases |
| Model data boundary | `src/services/suggest.js`, `src/model/gemini.js`, `src/data/modelCalls.js`: the provider request contains instructions and the event description; the call record contains user ID, source, reason, input length and duration, not the description or generated answer. Free text can nevertheless contain personal information. | Static review; live provider not verified |
| Responsive UI | Events screen at three widths; see R8. | Fail |
| Contrast | `node scripts/contrast.mjs`: 24/24 token combinations passed; minimum 5.18:1 in light mode, 5.75:1 in dark mode; threshold 4.5:1. | Pass for checked pairs |
| AI suggestion UI | Labelled fallback, apply action, editable title and visible tech tag confirmed. Workshop tag selection was not separately visible in the final screenshot; event creation was not performed in this check. | Pass for tested interaction |
| Dependencies | `npm ci`: 83 packages added, 84 audited, zero known vulnerabilities reported. | Pass for this audit |
| Git history | 12 commits, sequential development history, final clean working tree. | Pass for history organization only |

## Tests and coverage

The initial host test run was blocked by missing Express and PGlite dependencies. After `npm ci`, `npm test` passed 73/73 tests with zero failures, cancellations or skips (20.69 seconds). Expected simulated error logs were not test failures. Test groups: HTTP API 17, MCP 7, OAuth 10, business rules 23, model feature 16.

| Coverage | Lines | Branches | Functions |
|---|---:|---:|---:|
| Services | 100% | 98.32% | 100% |
| Backend scope | 95.71% | 96.11% | 96.25% |

Both configured coverage gates passed. Backend coverage excludes frontend code. High coverage does not establish exhaustive behavioral correctness. `db.js` and `providers/google.js` have lower line coverage (67.09% and 59.52%).

## Deployment readiness and limitations

`README.md`, `SPEC.md`, `READINESS.md` and `docs/UI.md` were inspected. The readiness report dated 12 December documents pending production deployment, unverified live Google and Gemini integration, and other known limitations. These are author-documented gaps, not newly discovered findings. Local HTTP availability was confirmed; production availability was not. Real provider behavior, a complete historical secret scan, all screens and all input combinations were not independently verified. No claim of complete security assurance is made.

## Precision per pass

- Pass A — Gemini: zero reported findings. Precision is undefined (N/A), not 0% or 100%.
- Pass B — Copilot: ten reported findings. Earlier review summary classified eight as fully reproduced and two as partially reproduced. In this conservative draft, four have sufficiently retained evidence to record as confirmed and six remain unsure pending the original supporting material. Confirmed share is 4/10 (40%); there are no established false positives. Precision among decided findings is 4/4 (100%), excluding six unsure findings; this is not precision over all ten. The eventual all-findings confirmed share lies between 40% and 100% depending on unresolved verdicts. Do not interpret these small samples as a general ranking of agents.

## What no agent found

No agent-independent new defect is established by the retained evidence. The reviewer noted a possible privacy documentation improvement: descriptions are free text, so users may enter personal information even though unrelated account records are not automatically included in the model request. The author already documents the cookie configuration layering exception. Neither observation is counted as a new confirmed defect or in agent precision.

## Replies to the review of my project

Incoming reviewer: Aleksandar Dimitrov Moev (273223004).

Incoming review:
https://github.com/Sashe-Bashe/webdev-273223004/blob/main/REVIEW.md

Reviewed version of my project: e0cc9f4.

| ID | Verdict | Resolution | Evidence |
|---|---|---|---|
| R1 | Confirmed | Fixed upcoming event filtering using chronological SQLite date comparison. | test(R1): 4a6bf87; fix(R1): 49dd6bb; CI RED #30, GREEN #31. |
| R2 | Confirmed | Replaced textual date ordering with chronological ordering in all three event lists. | test(R2): 905e363; fix(R2): f01fa68; CI RED #32, GREEN #33. |
| R3 | Confirmed | Added draft version tracking to prevent delayed AI suggestions from being applied after a draft change. | test(R3): 9ac4fae; fix(R3): 0f89236; CI RED #34, GREEN #35. |
| R4 | False positive | No code change required based on the reviewer verdict and existing authorization test results. | Existing event management, session authorization and frontend tests passed. |
| R5 | Confirmed | Completed the nine missing traceability references in SPEC.md. | All 26 acceptance criteria now have evidence references. Exercise 5 structural check passes 16/16. |

### Verification after functional fixes

- All 163 Mocha tests passed.
- Legacy backend checks passed.
- All three functional fixes followed the test-first RED/GREEN workflow.
- GitHub Actions run #35 passed all four jobs: test, coverage, mcp and spec.
- Exercise 5 structural verification passed 16/16.
- No acceptance criteria or existing tests were removed.

### Remaining limitations

The R2 regression test directly verifies upcoming event ordering.
Separate timezone regression tests for the other two lists were not added.

The R3 regression test verifies a delayed successful suggestion after
cancelling an edit. Other asynchronous error and draft-change scenarios
were not exhaustively tested.

R5 is a documentation correction linked to existing evidence, not a
functional defect requiring an artificial failing test.

## Conclusion

Campus Events has a clear layered design and a strong automated test suite. The local review confirmed responsive layout issues and several behavioral concerns; some earlier agent findings still need their original evidence attached before a final verdict. Prioritize clear behavior, regression tests and the outstanding deployment checks. This report is a working peer-review draft, not a claim that Exercise 5 is complete.
