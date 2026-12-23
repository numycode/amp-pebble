# Pebble x Amp: plugin + Alloy watchapp

Project brief for Amp. Read all of it before writing code. "Step 0: verify" is a light checklist to run alongside the early build, not a gate.

Owner: numycode. Status labels used below:

- **RAN**: the owner ran a real request and saw the result.
- **DOCS**: stated in official docs, not yet run by anyone here. Re-check against the live page before relying on it.
- **OPEN**: unknown. Has a test in "Verification plan".

## Goal

Ship a `.pbw` to the Pebble appstore containing:

1. A **Pebble plugin**: JavaScript that runs on the phone inside the Pebble mobile app (not an Amp plugin). It calls Amp's Puck MCP over HTTPS.
2. An **Alloy watchapp** (JavaScript on the watch) that controls the plugin: send a message to Puck, show status and the latest reply, and answer a waiting question (approve/reject).

Hard constraints:

- **No relay server and nothing that has to stay running.** Everything runs on the phone.
- Publishable to the public appstore, so no secrets in the pbw.
- The plugin system is new and may change. Pin versions and recheck the changelog.

## Current state (2026-11-29, read first)

- **Published:** version 1.0.0 is live and Listed at https://apps.repebble.com/1e486cf97e8d4072911473a1 (app id `1e486cf97e8d4072911473a1`, uuid `ca09a474-73e1-4b70-81b5-bdf26e63bd74`, never change it). Category "Tools & Utilities, AI Agents". Developer profile name "numycode" (the profile `pebble publish` created had an empty name, so the listing said "Unknown" until the owner set it in the Developer Dashboard). The only workflow is `.github/workflows/publish.yml` (manual publish, see Next release); checks are `node --test test/*.test.js` (31 tests) and `pebble build`.
- **Steps 0 to 6 are done.** Verified on the owner's iPhone and watch: token entry, dictation and send, inline and polled replies, long replies, a question closing within about 5 s of answering in Amp, the chat picker, New chat, BACK and the dark theme (build 0eddf0d). Agent Chat sends through `send_to_agent`.
- **1.0.1 is published** (by the GitHub Actions workflow, 2026-11-29 23:31 UTC, release notes "bug fixes"; the store API lists it as the latest release). **1.0.2 is published** (workflow run 46419917031 on `main` 922b888, 2026-11-30 12:34 UTC, owner's notes "new settings for text size and vibration, optional message prefix, bug fixes"; the store API lists it as the latest release). Store-to-store token survival (1.0.1 to 1.0.2) not checked yet. New in 1.0.1 since 1.0.0: BACK on the main screen exits, a Settings screen below Ready (Theme moved there from the picker), Back to Ready under a finished reply (plugin `clear` action), and no reply flash after Back to Ready. Owner tested the 1.0.1 sideload on the iPhone and watch: "it worked perfectly"; after the flash fix, "flash is gone now" (2026-11-29).
- **Sideloading wipes the token when switching builds (owner-reported, 2026-11-29):** installing a dev (sideloaded) build over the store release, or the store release over a dev build, deletes the plugin's `Pebble.secureStorage` token; the owner attributes it to a Pebble app security feature. Installing the same kind of build over itself keeps it. So after a sideload test, re-enter the token, and again when going back to the store build. Store-to-store updates (1.0.0 to 1.0.1) are expected to keep it; not checked yet.
- **Not yet checked on their own on the real watch:** the launch fix (watch sends `hello` every 5 s until the first full state) and the "Sending shown at once" fix after dictation. The store copy (1.0.0) installs and works on the owner's watch (owner-reported, 2026-11-29).
- **New in 1.0.2 (2026-11-30), owner tested the sideload (922b888) on the watch: "everything works":** watch Settings rows for text size (Small/Medium/Large, key `size`) and vibration per reply/question/failure (Off/Short/Long/Double, key `vibe`, default `sds`: short on a failure is new); an optional message prefix on the settings page (owner wording, plugin `localStorage` key `messagePrefix`); the "Allow Amp" card while a permission is unanswered; fixes for a crash on replies of many short lines and for held DOWN passing a footer (both were in 1.0.1). See the ledger.
- **Still OPEN:** what `working` / `queued` look like; Index (owner has none); denying a permission on the phone. Narrower Amp credential (2026-12-02): `/mcp` refuses scoped PATs (403), so Puck still needs `sgamp_`; a PAT works only with the Threads HTTP API, a possible second mode ("send to a thread", orb threads in a project). See the Threads API table in the ledger; no plugin code yet.
- **Waiting on an SDK:** automatic dark theme. When a released SDK reaches revision 113, read `dark_mode_service_peek()` / `dark_mode_service_subscribe()` from C (`src/c/mdbl.c`) and pass it to JS (FFI or a message); keep the manual row as an override or remove it, owner's call. TODO in `src/embeddedjs/main.js`.
- **Owner's possible listing tweak:** the description does not say questions are answered in Amp; the owner may add it in the dashboard.
- **Owner working files:** the publishing wording artifact (thread artifact "Publishing wording (owner fills in)") holds the description drafts; the final text is `store/description.txt`. Store assets: `store/icon-small-80.png`, `store/icon-large-144.png`, `store/screenshots/emery_1..5_*.png`.
- **Next release (GitHub Actions):** bump `version` in `package.json` (each release needs a new one) and push to `main`, then run "Publish to Pebble appstore" from the Actions tab on `main` with the owner's release notes (`gh workflow run publish.yml --ref main -f release_notes="..."`). The `build` job (no `id-token`) runs the tests and `pebble build` with pinned pebble-tool 5.3.0 and SDK 4.44; the `publish` job (`id-token: write`) trades GitHub's OIDC token (audience `https://appstore-api.repebble.com`) for a store token and posts `version`, `releaseNotes`, `isPublished=true` and `pbwFile` to `/api/dashboard/apps/1e486cf97e8d4072911473a1/releases`, the same form `pebble publish` sends (pebble-tool 5.3.0 `_upload_release`). The store accepts it only after the owner adds `numycode/amp-pebble`, `publish.yml`, `main` under Developer Dashboard > Publish from GitHub Actions. Build steps checked in a fresh HOME in the orb (on a runner the pbw is `build/amp-pebble.pbw`); the publish job ran for 1.0.1 and the store accepted it (RAN, 2026-11-29). Running it publishes, so it needs owner approval each time.
- **Next release (from the orb, fallback):** bump `version` in `package.json`, build, then `env -u AMP_PUCK_TOKEN pebble publish --non-interactive --is-published --pbw build/repo.pbw --release-notes "..."` (existing apps only use version, release notes and screenshots; `--is-published` defaults to false in pebble-tool 5.3.0). Publishing needs owner approval each time.

## Owner decisions (settled; do not reopen)

- Target watch: Core Time 2. It is the same device as the Pebble Time 2, codename `emery`; the docs use either name. Target the `emery` platform. Write the watch app in Alloy. The owner has the watch now: use the emulator for fast iteration and the real watch (paired to the owner's iPhone) for device tests.
- The owner has a Puck-capable Amp account (Claude Pro linked).
- Plugins are on for everyone in Pebble mobile app 2.0.0. Do not add preview-toggle instructions.
- Amp billing, credits and Claude plan linking are the user's concern. Do not build around them or spend effort researching them. Only surface Puck's `error` text when a call fails.
- No relay, no server, nothing always on.
- The owner writes the store listing and makes the icons.

## Research tools: use them, and use them first

Do not rely on memory for Pebble or Amp APIs. Look things up with these, in this priority order.

1. **Official Pebble docs, live.** Start at https://developer.repebble.com/llms.txt (an index of every page). Fetch the Markdown version of any page by replacing the trailing `/` with `.md`. Section bundles: `/guides/llms-full.txt`, `/guides/alloy/llms-full.txt`, `/docs/pebblekit-js/llms-full.txt`. `/api-index.json` lists every C and PebbleKit JS symbol. Key pages: `/guides/plugins/preview/`, `/guides/plugins/publishing-plugins/`, `/guides/alloy/`, `/guides/ai-agents/`, `/guides/tools-and-resources/pebble-tool/`.
2. **Context7.** Pebble library IDs: `/websites/developer_repebble` (SDK docs, preferred), `/google/pebble` (PebbleOS source). Ignore `/websites/developer_rebble_io`, which is the older Rebble mirror. Context7 can lag the live docs (it still showed "Preview, API will change" wording after the guide said plugins are on for everyone), so confirm anything important against the live `.md` page.
3. **Exa** for everything else: Amp docs (ampcode.com/docs), MCP details, Pebble community posts, the `coredevices/pebble-apps` examples. Prefer primary sources (official docs, source repos). Treat blog posts and forum posts as anecdotes and say so.

Set up the MCP servers if they are not already available (confirm syntax with `amp mcp add --help` and https://ampcode.com/docs/customize/mcp):

```
amp mcp add context7 -- npx -y @upstash/context7-mcp
amp mcp add exa https://mcp.exa.ai/mcp
```

Amp's docs recommend bundling MCP servers in a skill instead of global settings, to keep the tool list small. Either is fine. Do not paste API keys into threads; if Exa asks for one, ask the owner to enter it in a private dialog.

Pebble also publishes agent help: `pebble new-project --ai --alloy <name>` writes a `CLAUDE.md` with project layout, build and emulator commands. Copy anything useful from it into this file. There is also a Pebble agent skill (github.com/coredevices/pebble-watchface-agent-skill). You may use it for the build, emulator and screenshot loop. **Do not use its icon generation, preview image generation, or publishing steps** (see "Store listing and branding").

## Verification ledger

### Amp Puck MCP (https://ampcode.com/mcp)

| Fact | Status |
| --- | --- |
| `Authorization: Bearer <sgamp_ access token>` is accepted. Amp's docs only describe these tokens for the CLI and SDK, so this path is undocumented and could change. | RAN |
| Requests need `Content-Type: application/json` and `Accept: application/json, text/event-stream`. Responses were plain JSON (not SSE). No `Mcp-Session-Id` was returned; it looks stateless. | RAN |
| `initialize` works (protocol `2025-06-18`, server title "Puck" 1.0.0). `tools/list` returns `puck`, `new_puck_conversation` (deprecated, do not use) and `orbs`. | RAN |
| `puck` input: `{ action: "send" \| "read_reply", params }`. `send` params: `message` (required), `attachments?`, `newConversation?`. `read_reply` params: `replyHandle?`. | RAN (schema) |
| `puck` output: `conversationID`, `url`, `replyHandle`, `status` (`replied` \| `working` \| `queued` \| `waiting_for_user` \| `failed`), `reply`, `error?`, `question?` (`title`, `message`, `choices`, `answerableBySend`). | RAN (schema) |
| `tools/call` results carry the object twice: `result.structuredContent`, and a JSON string in `result.content[0].text`. Prefer `structuredContent`. | RAN |
| Tool guidance: poll `read_reply` while `queued`/`working`; "retry reads, not sends"; when `waiting_for_user` and `answerableBySend` is true, answer with `send`. The tool is annotated `destructiveHint: true`. | RAN (schema) |
| A trivial `send` with an account that had no usable credits returned `status: "failed"` with an `error` string, after about 14 s. Owner decision: billing and plan setup are the user's business, not this project's. Just show Puck's `error` text when `status` is `failed`; do not build credit or plan logic. | RAN |
| A trivial successful `send` (\"Reply with the word pong.\", `newConversation: true`) blocked 7.9 s and 8.7 s (two runs) and came back already `status: \"replied\"` with `reply: \"pong\"`, so no polling was needed. Result keys: `conversationID`, `url`, `replyHandle`, `status`, `reply` (no `error`, no `question`). Plain JSON (`application/json`), not SSE. 2026-11-28. | RAN |
| `conversationID` is an Amp thread ID (`T-...`) and `url` is `https://ampcode.com/threads/<id>`. `replyHandle` looks like `v1:<thread id>:<message id>`; treat it as opaque. | RAN |
| `read_reply` with a handle returns the same object for that message (about 260 ms). Without a handle it returns the **most recent** conversation's latest reply, not necessarily ours. So always pass the stored handle. | RAN |
| `waiting_for_user`: a `send` asking Puck to ask Red or Blue blocked 8.1 s and returned `status: \"waiting_for_user\"`, `reply: null`, `question: { title: \"Red or Blue?\", message: null, choices: [\"Red\", \"Blue\"], answerableBySend: true }`. `read_reply` with the handle returns the same object (432 ms), so the source can show the question. `question.message` can be null. The answer path (`send` of a choice) is not run yet. 2026-11-28. | RAN |
| A web-search prompt still replied inline: `send` blocked 18.3 s and returned `replied`. Short tasks finish inside the blocking `send`. | RAN |
| **Answering a question with `send` did not reach Puck.** With `answerableBySend: true`, `send` of \"Reject\" returned `ok` in 1.3 s with `status: waiting_for_user`, the same question and a new handle. `read_reply` 2.5 min later: still the same open question. The Amp thread shows no \"Reject\" message: Puck asked through an `ask_user_choice` dialog that is still open (dialog created 19:58:09, when the answer was sent). Whether the message is queued behind the dialog or dropped is unknown. Do not rely on `answerableBySend` until this is understood. 2026-11-28. | RAN |
| **A `send` while Puck's `ask_user_choice` dialog is open is queued, not answered.** The emulator's \"Reject\" (19:54) was held; at 23:41 a new message (\"pong\", from Agent Chat on the owner's phone) cancelled the dialog, Puck replied \"pong\", then the queued \"Reject\" was delivered and Puck said nothing was pending. So answering a question by `send` does not answer it, and the answer shows up later, out of context. 2026-11-28. | RAN |
| **`send` can only reach Puck's current conversation or a new one** (`puck` schema: `message`, `attachments?`, `newConversation?`; no conversation ID). So `agent/chats` serves two instances, `current` and `new`, not a list of past chats. 2026-11-29. | RAN (schema) |
| `read_reply` with a handle from a conversation that is no longer this client's current one returns `isError: true`, text \"Puck conversation not found or not accessible\" (HTTP 200). A handle in the current conversation still reads. After a question is answered in Amp, the old handle reads `replied` with Puck's next reply. 2026-11-29. | RAN |
| What `working` and `queued` look like, and how long `send` blocks before returning `working` on a long task. Not seen in 4 sends (7.9 to 18.3 s, all inline). A long task sent from the watch on the iPhone finished and its reply reached the watch (owner, 2026-11-29); which statuses it passed through was not logged. | OPEN |
| Amp offers a narrower credential than a full account access token (for example a service account API key usable on `/mcp`). Partly answered 2026-12-02: scoped personal access tokens (`amp_pat_...`) exist but `/mcp` refuses them (HTTP 403, `"Personal access token does not permit this endpoint"`, for both `initialize` and `tools/list`). So Puck still needs the account-wide `sgamp_` token; a PAT only works with the Threads HTTP API (next table). | RAN |

### Amp Threads HTTP API (https://ampcode.com/api/v2), checked 2026-12-02

Source: [docs](https://ampcode.com/api/external), [OpenAPI JSON](https://ampcode.com/api/v2/openapi.json), [announcement](https://ampcode.com/news/thread-creation-api). Probes used the owner's PAT with exactly `amp.api:threads:write`, `amp.api:threads.meta:read` and `amp.api:threads.contents:read` (stored as the Amp project secret `AMP_THREADS_PAT`, never printed). Probes were GET only, plus `/mcp` `initialize`/`tools/list`. No thread was created and no message was posted.

| Fact | Status |
| --- | --- |
| PAT endpoints: `POST /threads` (create), `GET /user/threads` (list own), `GET /threads/{id}/metadata`, `GET /threads/{id}/messages`, `POST /threads/{id}/messages` (follow-up), `GET /actor`. Everything else (`/workspace/threads`, projects, usage, delete) is M2M or Sign in with Amp only; a PAT gets HTTP 403 `"Personal access token does not permit this endpoint"` (seen on `/workspace/threads`). So a PAT can't list projects. | DOCS + RAN (403) |
| `GET /actor` returns `{ actor: { type: "user", id, scopes: [...] } }` for a PAT (666 ms). A settings page could check a pasted token and its scopes this way without sending anything. | RAN |
| Auth errors: no token or a bad token gives HTTP 401 `{ status: 401, message: "Unauthorized" }`; an unknown or unreadable thread gives 404 `{ error: "Thread not found" }`. The docs only show `{ error }`, so read both `error` and `message`. A missing thread scope is documented as 403. It was not run: the probe token has all three scopes. | RAN + DOCS |
| CORS: `OPTIONS` and `GET` answer `Access-Control-Allow-Origin: *` and allow `Authorization, Content-Type` (matters for the settings page check; the plugin's `fetch` doesn't need it). | RAN |
| `POST /threads` body: `project` (**required**, UUID or `namespace/name`), `message` (required, up to 1,000,000 characters), `agentMode?`, `title?`, `labels?`. Response 201 `{ thread: { id, url, agentMode } }`, returned "once the thread is accepted; the agent keeps working after it". It always starts an **orb** thread (or an actor-only custom agent). There is no "no project" option; a personal project gives a thread with no workspace. Errors: 402 out of credits, 403 scope or workspace policy, 404 project not found, 429 more than 100 threads per minute. | DOCS |
| `POST /threads/{id}/messages` body `{ message, steer? }`, response 202 `{ thread: { id, url }, messageID }`. It accepts only **the token owner's own orb threads** (and actor-only custom agent threads); threads shared with them give 404, and archived threads give 409. A message sent while the agent works is queued after its turn (`steer: true` delivers it into the running turn). 429 after 100 posts per minute. Whether a Puck conversation thread accepts it is OPEN (needs a real post). | DOCS |
| The agent of a thread created or messaged by a PAT "runs ... as them: the agent uses their access, credentials, and Amp credits, and is not limited to the token's other scopes". So a `threads:write` PAT is narrower than `sgamp_` as an **API key** (one workspace if workspace-scoped, separately revocable, no `/mcp`, no other endpoints), but **not** narrower in what the agent it starts can do. Only a read-only PAT (`meta:read` + `contents:read`) is truly narrow. | DOCS |
| Agent status is `agentState { state: working \| idle \| awaiting_approval \| error, updatedAt }` on metadata and list items. Per the docs it can trail the agent by about 10 s and is unset until the agent first reports. `awaiting_approval` covers tool-call approvals; no state names an open `ask_user_choice` question. Our own orb thread read `working` while it ran; idle threads read `idle`. What `agentState` shows while a question is open is OPEN. | DOCS + RAN |
| Documented reply flow: post, poll metadata until `idle`, then read the messages after the returned `messageID`. Metadata `GET` took 254 to 962 ms. | DOCS + RAN |
| `GET /threads/{id}/messages`: oldest first, `limit` 1 to 100 (default 50), `cursor`; response `{ messages, nextCursor?, eventCursor }` (`eventCursor` is undocumented). Only `messageID`, `messageVersion` and `createdAt` are stable; the docs say other fields "may change at any time". Seen: `role` `user`/`assistant`, `content[]` blocks of type `text` (`text`), `thinking` (Puck's thinking text is readable with `contents:read`), `tool_use` (`id`, `name`, `input`) and `tool_result` (`toolUseID`, `run { status, result?, reason? }`). | DOCS + RAN |
| Paging cost: a 330-message thread took 4 pages and 1.8 s. One 100-message page was **310 kB** (tool results are large). The cursor is base64 `offset:N` (`b2Zmc2V0OjMyNQ==` = `offset:325`), and a hand-made cursor returned the tail (5 messages, 7.5 kB, 494 ms). But the cursor format is undocumented, and the last page has no `nextCursor`, so a documented "read only new messages" needs a stored earlier cursor or a fresh walk from the start. | RAN |
| **Puck's questions are visible in messages**: an assistant `tool_use` with `name: "ask_user_choice"` and `input { question, options[] }`. An open question has no `tool_result` yet. An answered one gets `run { status: "done", result: "User selected option 1: Yes", progress.userInputAnswer { answeredAt, answeredBy } }`. A new user message cancels it: `run { status: "cancelled", reason: "Question interrupted by a new user message before the user chose an option. Read that message for their answer or new instructions instead of asking again." }` (seen in the Ping-pong Puck thread `T-01a2238f-...`). So a post probably reaches the agent as the answer, unlike Puck `send`, which was queued behind the dialog. This is not tested through `POST /messages`. | RAN (read) / OPEN (answer by post) |
| `GET /user/threads` lists the owner's threads, most recently updated first (archived and empty threads left out), with a `limit` of up to 100 and a cursor. Our probe got 5 threads, all orb threads with repositories. The Puck conversations `T-01a2238f-...` and `T-01a2248d-...` were **not listed** but could be read by ID. Why is unknown. Threads shared with the owner are also not listed (DOCS). | RAN |
| Rate limits: 100 creates and 100 posts per minute per owner (429). No limit is documented for GETs, and no rate-limit headers were returned. | DOCS + RAN (no headers) |
| Fit for the plugin runtime (judgement, not run): fetch-only, plain JSON, no SSE needed. Create and post return on accept, so `send_to_agent` stays fast and a send is never retried. The reply comes from the existing poll loop: watch `poll` → `refresh` → metadata (about 0.3 s) + a small messages page; state (thread ID, `messageID`, cursor) lives in `localStorage`. Risks: unstable message fields, large pages (keep `limit` small; plugin memory is unknown), the 10 s `agentState` lag (also check that an assistant message follows ours), an orb start per new thread, and a required project (a text field, since a PAT can't list projects). | judgement |

### Pebble platform

| Fact | Status |
| --- | --- |
| **Only `Internet` is asked at install; `SendToAmp` and `InvokeAction` come when the app first runs** (owner, iPhone). Cause (mobileapp source at tag 2.1.0, read, not run): the install review (`AppPermissions.reviewDecisions`) gets plugin-defined permissions from plugins already installed, so the pbw's own `SendToAmp` has no kind (Denied, left out) and its own `InvokeAction` is dropped (`isUnneededInvokeAction`: `canExfiltrate` is false before install). Once installed both are undecided, and the waiting-permissions notification asks when the app runs. The docs only say another plugin's permissions are approved at install "if that plugin is already installed". Nothing in the pbw can change it. Also `PluginClient.run` never requires `InvokeAction` for an app calling its own plugin. Owner decision 2026-11-30: keep the permissions; PKJS checks them with `Pebble.permissions.query` (`Internet/ampcode.com`, `<uuid>:SendToAmp`, `<uuid>:InvokeAction`) at start and on every `hello`/`poll`, the watch shows "Allow Amp" while `Internet` or `SendToAmp` is unanswered or denied (`InvokeAction` never blocks: a send works without it, and a card raised after that send hid its reply and invited a resend, found in review 2026-11-30, owner-approved). A send refused for permissions puts the previous view back, and the card closes Settings and polls so the card closes by itself; report to coredevices (the orb's GitHub token can't open issues there, so the owner files it). pypkjs has no `Pebble.permissions`, so the card path is tested in `test/pkjs.test.js` only; not yet on the phone. | RAN (source read); phone pending |
| Plugins and permissions are on for everyone from Pebble mobile app 2.0.0. Plugins need 2.0.0+. The owner is certain of this, and the docs agree. No preview toggle is needed. | DOCS + owner-confirmed |
| Versions checked 2026-11-28: plugin guide describes mobile app 2.0.0 (page `last_updated` 2026-11-25); SDK 4.44 (released 2026-11-04, needs pebble-tool 5.1.0+); pebble-tool 5.3.0 and pypkjs 3.1.0 installed in the orb with `uv tool install --python 3.13 pebble-tool` (Python 3.14 not supported). SDK 4.44 builds `manifestVersion` 2 by default. | RAN (orb install) |
| The Pebble mobile app is one Kotlin Multiplatform codebase for iOS and Android and runs plugins. The plugin guide mentions iOS-specific behavior for built-in sources, so plugins run on iOS. The owner has already installed and set up the official Claude plugin on their iPhone with no watch paired, so plugins install and their settings pages work on iOS without a watch (owner-reported). Running a plugin's own actions and sources without a watch is not shown yet. | DOCS + owner-reported |
| Plugin publishing uses `pebble login` + `pebble publish`, or Developer Dashboard > New Plugin. The current docs mention no invite gate (an Oct 26 article said publishing was invite-only). Plugins have no screenshots. | DOCS |
| `Pebble.secureStorage`: `await getItem(key)`, `setItem(key, value)`, `removeItem(key)`, encrypted by the phone keystore, private to the plugin (**PKJS cannot read it**), deleted when the app is removed ([plugin guide](https://developer.repebble.com/guides/plugins/preview.md)). In the emulator it is plain JSON at `~/.local/share/pebble-sdk/4.44/emery/plugin-secure-storage/<uuid>.json`; `getItem` on a missing key returned null in the `probe_mcp` run. | DOCS + RAN (emulator) |
| **The phone's plugin runtime has no `setTimeout`/`clearTimeout`** (iOS, Pebble app 2.0.0): a send failed with \"Can't find variable: setTimeout\" and did not reach Puck. The plugin guide's list of plugin APIs ends with \"Nothing else\" and names no timers; pypkjs installs timers in plugin sessions anyway, so the emulator hid this. The plugin now only uses a deadline when timers exist; a test runs it without them. Treat the emulator's plugin globals as a superset of the phone's. 2026-11-28. | RAN (phone) |
| Dictation from the Alloy app works on the real watch without declaring `WatchMicrophone` (the user dictated, confirmed, and the send reached the plugin). `WatchMicrophone` is only for the raw microphone API. | RAN (phone) |
| Plugin runtime has `fetch` and `WebSocket` for user-approved hosts, `localStorage` (shared with the app's PKJS), and is started fresh per request (no state in variables). A blocked host rejects with `NotAllowedError`. | DOCS |
| `fetch` POST to `https://ampcode.com/mcp` from the plugin runtime works in the emulator: `probe_mcp` without a token got HTTP 401 in 222 ms; with the owner's token from `secureStorage`, `initialize` got HTTP 200, `Puck` 1.0.0, protocol `2025-06-18`, in 218 ms (2026-11-28). `localStorage` shared between plugin and PKJS also seen working (echo action wrote it, source read it). | RAN (emulator) |
| The emulator does **not** enforce permissions: pypkjs `plugins/network.py` says "the phone refuses a request its declared permissions don't cover; the emulator makes it anyway and warns". So the `Internet` prompt, `NotAllowedError`, `PERMISSION_DENIED` and `InvokeAction` checks can only be seen on the phone. | RAN (source read) |
| `request.first` is marked **Next release** in the plugin guide changelog, so it is not in 2.0.0. Code must work without it. | DOCS |
| Plugin actions that can send data off the phone make a calling app need `InvokeAction`. A plugin can define its own permission with `kind` `read` / `write` / `exfiltrating` / `dangerous` and guard actions with `callerPermissions`. | DOCS |
| Settings pages (`configPage`) can only reach declared, allowed `Internet` domains. | DOCS |
| **Alloy runs only on emery (Pebble Time 2) and gabbro (Pebble Round 2).** Older watches (aplite, basalt, chalk, diorite) need C. The owner has a Core Time 2, which is the `emery` platform (called Pebble Time 2 in the SDK docs). Target `emery` first. | DOCS + owner decision |
| Alloy has `import Dictation from "pebble/dictation"` (emery and gabbro; needs a connected phone with internet). Options: `byteLength`, `configure({ confirm, errorDialogs })`. In the emulator, run `pebble transcribe "text"` (or `pebble transcribe --error <err>`) before the app starts dictation ([pebble tool](https://developer.repebble.com/guides/tools-and-resources/pebble-tool.md)). | DOCS |
| PKJS on iOS has only `XMLHttpRequest`, `WebSocket`, timers, `localStorage`, `atob`/`btoa`, `geolocation`, `console`. No `fetch` there. The plugin runtime is documented with `fetch`. | DOCS |
| Plugin sources and actions run in the emulator. pypkjs 3.1.0 has a plugin host whose JS is "a verbatim copy of the phone app's" PluginHostJs. `plugin-test` built, installed and showed live tiles on emery. Our own pbw: an Alloy button sends an app message, PKJS calls `Pebble.invokeAction({ plugin: <own uuid>, action: "echo" })`, gets `{ ok: true, text: "echo: hi 1", refreshed: ["amp/hello"] }`, and the `Pebble.subscribeToSource({ plugin: <own uuid> })` subscription re-reads straight away. `Pebble.oauth.authorize` also works in the emulator (DOCS, not used here). | RAN (emulator) |
| Two `Pebble.sendAppMessage` calls in a row collide (the second one is lost) unless they are queued. PKJS now sends one at a time. | RAN (emulator) |
| App message frames carry roughly 450 bytes. | DOCS (community write-up) |
| The default 32 kB Alloy JavaScript pool is too small for the watch UI (`fxAbort memory full` at start). `src/c/mdbl.c` now passes a `ModdableCreationRecord` (stack 6 kB, slots 32 kB, chunks 24 kB), as the Alloy reference describes. Works on the real watch. | RAN (emulator + phone) |
| **How much reply text the watch app can hold.** The long-task reply (2240 characters, read back with a read-only `read_reply`) was cut at the old 1500-character limit. In the emulator (24 kB chunks): 4000 characters showed; 5000, 6000 and 8000 hit `fxAbort memory full`, even after laying text out per paragraph instead of per line or as one array. 40 kB chunks only moved the limit to between 6000 and 8000, so the heap stays at the size proven on the watch. PKJS now clips the reply to 3000 UTF-8 bytes at a word and ends it with "The rest is in Amp."; the plugin keeps up to 6000 characters. Also: the watch's `localStorage` (an 8 kB settings file) threw on a 4000-character saved view, which stopped the screen updating; the saved preview is now capped at 1000 characters and a failed save is ignored. 2026-11-29. | RAN (emulator) |
| **A reply of many short lines crashed the watch app, also in 1.0.1** (`fxAbort memory full`, at Medium and Large): 3000 bytes of prose laid out fine at Large, but a list of short lines crashed at 1200 bytes and only passed at 700, so a byte limit would have had to be about 700. Two costs: one layout item per paragraph (each item takes several slots), and `split("\n")` holding every paragraph at once. Fix: items of up to 20 lines, paragraphs read one at a time with `indexOf`. With it, 3000 bytes at Large: prose, about 140 bullet lines and 375 lines of `• ok N` all lay out and scroll. Both changes are needed: one item per line still crashed. Clip stays 3000 bytes (owner asked for a character limit; that limit would have been 700). 2026-11-30. | RAN (emulator) |
| **The watch's `Date.now()` jumps by about a second while a button is held** (gaps of 1145 ms and -855 ms between 150 ms repeats), so the old "fresh press = more than 400 ms since the last" check let a held DOWN pass "Back to Ready" and go on into Settings (also in 1.0.1). Fix: the Button's own `repeat` argument (true on held repeats, Alloy docs, SDK 4.33+). Emulator: a 20 s hold through a 375-line reply stopped at "Back to Ready"; one more press cleared it. 2026-11-30. | RAN (emulator) |
| BACK from the app returns to wherever it was opened from (PebbleOS `system_app_state_machine.c`: an app launched from the launcher closes to the launcher; one launched from the watchface, by Quick Launch or by the phone, such as right after install, closes to the watchface). The only exit control an app has is `app_exit_reason_set`, which can send it to the watchface, never to the launcher. Emulator: after the install launch BACK went to the watchface; opened from the launcher, BACK went back to the launcher. | RAN (emulator) + source read |
| The watch refuses app messages while the Alloy app is still starting, so the first state update can be lost. PKJS retries display-only messages up to 3 times, then resends on the next refresh. Sends to Puck are never retried. | RAN (emulator) |
| **A stale screen could stay up after launch.** If both the phone's first update and its answer to the watch's `hello` arrive while the app is still starting, both are lost (acknowledged, never reach `onReadable`); the watch then only sent `poll`, and PKJS skips updates it thinks the watch already has, so the saved screen stayed. Seen in the emulator while taking store screenshots (a saved \"Working\" screen stayed for 50 s over a question). Fix: until the first full state arrives, the watch sends `hello` every 5 s. Checked with a temporary build that dropped the first two state messages: the state arrived on the third `hello`, 10 s later. 2026-11-29. | RAN (emulator) |
| `watch.connected.pebblekit` takes a while to turn false after the phone drops (the docs say 15 to 30 s). Until then SELECT still opens dictation, and the system shows its own error. | RAN (emulator) |
| App messages that reach the Alloy app while the system dictation or confirm screen covers it are acknowledged (no NACK) but never reach `Message.onReadable`, so they are lost. The app asks PKJS for the full state (`hello`) whenever it regains focus (in the emulator `didFocus` fired only at launch, see below). Checked with a temporary build whose plugin refused every send (no Puck calls). | RAN (emulator) |
| On the iPhone the watch app said \"Connect your phone\" while the phone was connected: gating on `watch.connected.pebblekit` alone is unreliable there (owner-reported; values not logged yet). The app now counts the phone as linked when `watch.connected.app` or `pebblekit` is true or any app message gets through, and logs both values when it refuses. | RAN (phone, owner-reported) |
| Agent Chat (community watchapp) can call this plugin's `send_to_agent` on the real phone; the message reached Puck's current conversation. | RAN (phone, owner-reported) |
| The watch fonts render curly quotes, `•` and emoji (from the emoji font). | RAN (emulator) |
| **`dangerous` is not accepted as a plugin permission kind** by SDK 4.44 or pypkjs 3.1.0: the build's `validate_plugin` (`PLUGIN_PERMISSION_KINDS = (\"exfiltrating\", \"read\", \"write\")`) fails the build, and pypkjs `manifest.py` lists the same three. The plugin guide documents `dangerous` (since 1.16.0.4). So `SendToAmp` uses `write` for now. | RAN (source read) |
| Timeouts in the emulator (pypkjs source): `invokeAction` defaults to 15 s (`timeoutMs` up to 60 s), and a plugin request is cut off after 20 s. The phone's limits are not documented. The plugin answers a send after 12 s at most; if Puck hasn't replied by then, `amp/puck` picks up the reply later. | RAN (source read) |
| **On the iPhone, `amp/puck` was not re-read after a question was answered in Amp** (owner: the watch \"never refreshed\"; Puck's thread shows the answer at 00:07:45 and its reply 2 s later). Hypothesis, not confirmed: the phone re-reads sources far less often than `suggestedRefreshIntervalSec` (the guide says the interval \"may change\"). Fix 1 (a PKJS `setTimeout` loop calling a read-only `refresh` action) did not help on the phone: the question still stayed, but reopening the app (watch sends `hello`, PKJS calls `refresh` at once) closed it. Hypothesis: iOS holds back PKJS timers while the Pebble app is in the background, but a message from the watch wakes it. Fix 2: the watch sends `CMD poll` every 5 s while a send is pending or a question is open, and PKJS calls `refresh` on it; a refused display update is also retried on the next watch message, not only by timer. Checked in the emulator with the interval at 600 s: `refresh` ran at launch and then every 5 s. On the iPhone (build 8e836f4) the watch closed the question within about 5 s of answering in Amp, without reopening the app. 2026-11-29. | RAN (phone, owner-reported) |
| After a send, the watch briefly showed the previous message and reply before switching to "Sending" (owner, iPhone). Causes: the watch redrew its old state when dictation closed, before the phone's update arrived; and a source read started before the send could land after it. Fix: the watch shows "Sending" with the dictated text as soon as it has it; PKJS ignores `amp/puck` data older than its own last send (test fails without the guard). Also seen in the emulator: `didFocus` fires only at launch, not when the dictation confirm screen closes, and full draws during that transition are lost (grey body), so the ticker repaints the whole screen for 1 s after dictation. Emulator check with the plugin's send stubbed out (no Puck calls): straight from the confirm screen to "Sending / New question here". 2026-11-29. | RAN (emulator); phone retest pending |
| `suggestedRefreshIntervalSec: 5` is honored in the emulator: `amp/puck` was re-read about every 5 s while PKJS was subscribed. | RAN (emulator) |
| Settings page (`configPage`) to plugin messages are not logged by pypkjs, so the token sent from the page to the plugin does not reach `pebble logs`. Opening the page headless in the orb is not tried yet. | RAN (source read) |
| **System Dark Mode can't be read by apps yet.** PebbleOS 4.47.1 added Dark Mode ([changelog](https://ndocs.repebble.com/pebbleos-changelog)) and exports `dark_mode_service_peek()` / `dark_mode_service_subscribe()` to apps at SDK revision 113 (PebbleOS `tools/generate_native_sdk/exported_symbols.json`, `pebble/applib/dark_mode_service.c`). SDK 4.44 is revision 110 (`PROCESS_INFO_CURRENT_SDK_VERSION_MINOR 0x6e`) and has neither function; Alloy and PKJS can't see the setting. Owner decision: a manual Light/Dark row (now on the Settings screen below Ready) (saved on the watch); switch to the watch setting from C via FFI once a released SDK has revision 113. 2026-11-29. | RAN (source read) |
| Agent Chat's BACK: on its main screen BACK opens its own settings menu; BACK there calls `window_stack_pop_all`, the same exit as ours, so the OS still picks the destination (`src/c/main_window.c`, `src/c/settings_menu.c`). Owner decision: copy it. BACK on the main screen opens the picker; BACK there calls `watch.exit()`; a picker opened with SELECT still closes on BACK; BACK on a setup card exits at once. Emulator: main → BACK → picker → BACK → app menu (opened from the menu). Owner confirmed BACK and the dark theme on the real watch (build 0eddf0d); the "BACK exits" hint was removed at the owner's request. 2026-11-29. **Reversed later on 2026-11-29 (owner):** BACK on the main screen opening the picker felt like SELECT, so BACK now exits from the main screen and only closes a picker. Emulator: Ready → SELECT → picker → BACK → Ready → BACK → watchface (install launch). | RAN (phone, owner-reported); new behavior RAN (phone, owner-reported, 1.0.1 sideload) |
| The Pebble app can connect to a PebbleOS emulator over TCP. It needs PebbleOS built from source (`pbl qemu`, port 12344). On iOS it works only in the iOS Simulator with the app built from source (`xcrun simctl launch booted coredevices.coreapp -qemu 127.0.0.1:12344`), not on an iPhone. On Android it works through `adb reverse` plus a broadcast ([testing with the mobile app](https://developer.repebble.com/guides/tools-and-resources/testing-with-the-mobile-app.md)). Not needed for now: pypkjs already runs plugins. Use the real watch and iPhone for permission checks. | DOCS (not pursued) |

### Index (Pebble's assistant) conventions

The plugin guide defines an "agent destination" convention. A plugin is an agent destination for Index when it:

- declares a `send_to_agent` action taking `{ message, chat_id? }`;
- serves `agent/configured`: one instance whose `configured` boolean is true once the user has set everything the action needs (while false, Index shows a Connect button that opens the plugin's settings page);
- optionally serves `agent/chats`: one instance per chat (id as `instanceId`, nickname as `name`), and the chosen one is passed as `chat_id`.

**Build to this convention** so Index users can say "send this to Amp" without the watchapp. Status: DOCS. Another app calling `send_to_agent` works on the phone: Agent Chat sent through it (RAN, phone, owner-reported). Index itself is still OPEN: the owner has no Index.

## Verification plan (Step 0)

Keep this light. It is a checklist, not a gate. Items 1 to 4 are quick and worth doing first because they shape the design; do the rest alongside building. Report results in plain words. Only stop and ask if something blocks the whole design. Anything you cannot check, mark OPEN in the ledger and move on.

1. **Read the live docs.** Fetch `/guides/plugins/preview.md`, `/guides/plugins/publishing-plugins.md`, `/guides/alloy/llms-full.txt` and `/docs/pebblekit-js/llms-full.txt`. Note the current mobile app and SDK versions and anything that changed from this file. Find the `secureStorage` read call and the emulator dictation command.
2. **Emulator plugin probe.** Build and install the `stocks` plugin (or `plugin-test`) from `coredevices/pebble-apps` in the emulator. Does a plugin source or action actually run there? If not, note it, check what the docs say about testing plugins another way (including the mobile-app-over-TCP lead), and keep building the parts that can be tested (PKJS, Alloy, the Puck calls).
3. **Hello plugin.** Build the smallest plugin with one action and one source. Prove an Alloy app can call it through PKJS (`Pebble.invokeAction`, `Pebble.subscribeToSource`) with the plugin's own uuid.
4. **Network probe.** Make the plugin call `https://ampcode.com/mcp` `initialize` with a test token the owner supplies via a secure path (see rules). Confirm `fetch` works inside the plugin runtime and the `Internet` permission prompt behaves as documented.
5. **Puck flow.** Run `send`, then `read_reply`, with a trivial message. Record real timings and the `working`, `queued` and `waiting_for_user` shapes. The owner has a Puck-capable account.
6. **Device check.** The watch is here and paired to the owner's iPhone. Once the emulator flow works, install the pbw on the real watch and test end to end: settings page, token entry, `fetch` to `ampcode.com`, `send_to_agent` from the Alloy app and from Index, replies, and a `waiting_for_user` question. Owner decision (2026-11-28): keep the watch's choice buttons and retest answering a question here. The emulator round trip showed `send` of a choice did not reach Puck while its `ask_user_choice` dialog was open; check whether the answer lands, is queued, or is dropped, and decide then whether questions fall back to "Answer in Amp". Decided 2026-11-28 after the queued-answer finding: questions are answered in Amp; the watch's choice buttons and the `answer` action are removed. If something cannot be checked, say so, leave it OPEN, and move on.
7. **Credential scope (lower priority).** Research whether Amp offers a narrower token (service account keys, scoped access tokens). Report options, with sources. Do not create credentials without approval.

Each finished step updates the ledger: change OPEN to RAN with the evidence.

### Step 0 progress (2026-11-28)

1. Live docs read: RAN. See the version row and the changes noted in the ledger.
2. Emulator plugin probe: RAN. Plugins run in the pebble tool's emulator.
3. Hello plugin: RAN in the emulator (echo action + `amp/hello` source, own uuid, from Alloy through PKJS).
4. Network probe: RAN in the emulator. Without a token: HTTP 401. With the owner's token read from `Pebble.secureStorage`: HTTP 200, `Puck` 1.0.0, protocol `2025-06-18`, 218 ms. The token did not appear in logs. The `Internet` permission prompt can only be checked on the phone (step 6).

### Step 5 progress (2026-11-28)

Puck flow: partly RAN, from a scratch Python script in the orb (token from the environment, never printed). The plugin's `fetch` path itself was already proven in step 4. A script bug sent the test message twice (two new conversations, both replied \"pong\"). Scratch code that sends is now kept apart from code that only reads. Then, with approval, two more sends (one each): a web-search prompt (replied inline after 18.3 s) and a Red/Blue question (`waiting_for_user`, shape recorded; left unanswered). `working` and `queued` are still OPEN.

### Step 3 progress (2026-11-28)

Plugin built to the design: `send_to_agent` (sends once, never retried, returns an inline reply or question), `answer` (only one of Puck's choices, only when `answerableBySend`), `agent/configured`, `amp/puck` (polls `read_reply` with the stored handle only while `sending`/`queued`/`working`), and a settings page that checks a token with `initialize` before saving it to `secureStorage`. `npm test` (Node, fake Puck, no network) covers inline replies, no-retry, `failed` text, polling by handle, not adopting another conversation, questions and answers, no token, and token save. Emulator: build, install and the idle `amp/puck` read work. Real send through the plugin: RAN in the emulator (2026-11-28). `pebble transcribe "Reply with the word pong."`, SELECT, the confirm screen, SELECT once: PKJS called `send_to_agent`, the plugin sent once (no `newConversation`), Puck replied inline in about 9.2 s, and the watch showed "Status: Amp replied" / "pong". It went to conversation `T-01a2238f-fbd1-76e2-8832-0961e039f2e7`, not the Red/Blue thread that was still `waiting_for_user`: Puck picked its own current conversation. No token in the logs.

### Step 4 progress (2026-11-28)

The Alloy watch UI is built and every state was rendered in the emulator by seeding the plugin's `localStorage` (no sends): conversation (short and long replies, scrolling, Markdown cleaned up on the phone), working (progress sweep, elapsed time), question (choices, confirm dialog, BACK cancels), a question that has to be answered in Amp, failed, delivery unknown, idle, no token, permission denied (simulated: the emulator can't deny it), new conversation dialog, and phone disconnected. PKJS splits text into 320-byte parts and skips unchanged updates; `test/pkjs.test.js` covers that. Not yet run: a real send and answer through this UI, vibration (the emulator has no motor), and anything on the real watch.

### Round trip (2026-11-28)

Two real sends from the watch UI, as approved. Send 1 (dictated, asked for an Approve/Reject question): the plugin had `waiting_for_user` within 7.6 s, but the watch stayed on \"Sending\" over a grey screen: the update arrived while the dictation screen still covered the app (fixed, see the ledger). After a reinstall the real question showed, DOWN, SELECT, the confirm dialog, SELECT. Send 2 (`answer` \"Reject\"): delivered to the watch fine, but Puck did not take the answer (see the Puck ledger); the question is still open in the Amp thread.

### Step 5 security review (2026-11-28)

Checked in code and in the built pbw, no sends:
- Token: only in `Pebble.secureStorage`. Not in `localStorage`, responses, logs, the pbw or the waf lock files (byte search with the real token). The plugin and settings page log nothing; PKJS logs only states and error codes.
- Network: `Internet` declares `ampcode.com` only. The settings page loads nothing external (no `src`, `href` or `url()`).
- Puck text: stored and drawn as text. No `eval`, `innerHTML` or links built from it; PKJS strips Markdown for display only.
- Input limits added: `send_to_agent` refuses messages over 4000 characters (the schema's limit, which the host may not enforce), and settings refuses a token with spaces or non-ASCII before contacting Amp. Tests for both (15 pass; each fails with its check removed).
- Permissions: `SendToAmp` is `write` because SDK 4.44 rejects `dangerous`. On install the iPhone's Pebble app listed three permissions: "Connect to ampcode.com" (`Internet`), "Send data off your phone (via Amp (dev))" (the app's `InvokeAction` on its own plugin), and `SendToAmp` with its DRAFT label as written ("DRAFT (owner to word): Send messages to Amp ..."), so the label must be worded before publishing. RAN (phone, owner-reported, 2026-11-29). Denying a permission on the phone is not tried yet.
- Owner wording applied 2026-11-29: name "Amp", `SendToAmp` label "Send messages to Amp", the three `reason` strings and the settings-page token warning. Its claims checked against the code: the token lives only in `Pebble.secureStorage` on the phone, is sent only to `https://ampcode.com/mcp`, and the Remove token button deletes it.

### Question close and chat picker (2026-11-29, owner request)

- While `waiting_for_user`, `amp/puck` keeps polling `read_reply` with the question's handle. When it reads anything but `waiting_for_user`, or Puck says the conversation is not found, the state becomes `answered`: question and reply cleared (the owner already saw the reply in Amp), the watch shows \"Ready\" with \"You answered Amp's question in Amp.\" and polling stops. A network error keeps the question open.
- SELECT opens a \"Send to\" picker like Agent Chat's: **Current chat** (labelled with your last message) or **New chat**; BACK closes it. This replaces hold-SELECT-for-new. The plugin serves `agent/chats` with the same two instances, and `send_to_agent` accepts `chat_id` `current`, `new` or nothing.
- Checked in the emulator with saved state and a temporary build that refused sends: the answered screen, the picker, and that \"Current chat\" sends no `chat_id` and \"New chat\" sends `chat_id: \"new\"`. 19 tests. Not yet run on the phone.

### Publishing facts (checked 2026-11-29)

- A pbw with a watchapp and a plugin keeps type `watchapp` and is listed with apps and with plugins (appstore API docs at appstore-api.repebble.com). It goes through the normal app route (`pebble publish` or dashboard _New_), not _New Plugin_, which takes only plugin-only pbws ([publishing plugins](https://developer.repebble.com/guides/plugins/publishing-plugins.md)).
- Two categories: a watchapp category the owner picks (Daily, Tools & Utilities, Notifications, Remotes, Health & Fitness, Games; [preparing a submission](https://developer.repebble.com/guides/appstore-publishing/preparing-a-submission.md)), plus a plugin category the store reads from the manifest. Every store plugin whose sources start with `agent` is under "AI Agents" (slug `agent`), including Claude (plugin-only, so only "AI Agents") and OpenCode Status (watchapp + plugin: "Tools & Utilities, AI Agents"). Ours serves `agent/configured` first, so it should get "AI Agents" the same way. Seen in the API data, not documented.
- Icons: small 80×80, large 144×144, PNG/JPEG/GIF, at most 4.4 MB. Screenshots: emery 200×228, up to 5, not framed; a new app needs at least one with `pebble publish`. Apps go live as soon as they are submitted (no review) and start Listed.
- Description: shown in a `<pre>` (`white-space: pre-wrap`) on apps.repebble.com, so it is plain text with line breaks kept; URLs are not linked and Markdown is shown as typed (checked on Universal AI's listing, 2026-11-29). Clickable links go in the Website URL and Source code URL fields.
- Owner decisions 2026-11-29: version 1.0.0; watchapp category Tools & Utilities (AI Agents should come from the plugin); owner-made icons in `store/` (`icon-small-80.png` 80×80, `icon-large-144.png` 144×144, not bundled in the pbw); published Listed. Description not written yet. Store screenshots (emery, 200×228) in `store/screenshots/`, taken from seeded states with a fake emulator token and no sends.
- Owner's description is in `store/description.txt` (plain text, reviewed for accuracy 2026-11-29). pebble-tool 5.3.0 `publish` (source read): the interactive prompt reads the description as one line, so pass it with `--non-interactive --description "$(cat store/description.txt)"`; `--category tools` is Tools & Utilities; `--is-published` defaults to false (the docs say releases publish immediately), so without it the release is a draft; it needs `pebble login` (the orb is not logged in).
- **Published 2026-11-29** (owner approved): version 1.0.0, https://apps.repebble.com/1e486cf97e8d4072911473a1, Listed. Live listing checked through the appstore API: type `watchapp`, category "Tools & Utilities, AI Agents" (AI Agents came from the plugin as expected), owner's icons (re-encoded by the store), 5 emery screenshots, description, source URL, and the three permissions with the owner's reasons. `pebble login` in the orb: `--no-open-browser` with stdin from `/dev/null`, then pass the `http://localhost:60000/...` redirect to the waiting login with curl; a sign-in link posted in the thread was used up before the owner opened it. `pebble publish` created the owner's developer profile (none was linked).

## Build and emulator commands (orb or dev machine shell)

Copied from the `pebble new-project --ai --alloy` template and adjusted. Add `--vnc` to every emulator command when there is no display (always in the orb).

```
.agents/setup                                      # orbs run it on start: pebble-tool 5.3.0 + SDK 4.44, as CI pins
env -u AMP_PUCK_TOKEN pebble build               # waf writes the whole environment to .lock-waf_*; keep the token out
env -u AMP_PUCK_TOKEN pebble install --emulator emery --vnc --logs   # logs stream; stop when done
pebble emu-button click select --emulator emery --vnc
pebble screenshot --no-open --emulator emery --vnc out.png
pebble transcribe "hello"                          # fake dictation result
pebble kill && pebble wipe                         # emulator in a strange state
node --test test/*.test.js                                  # plugin logic against a fake Puck; no network
AMP_PUCK_TOKEN=... python3 -I tools/seed-emulator-token.py   # emulator only; never prints the token
```

Recipes that worked (orb):

- `export PATH=$HOME/.local/bin:$PATH` first. Sideload builds for the owner: copy `build/repo.pbw` to `.amp/in/artifacts/amp-pebble-dev-<sha>.pbw`.
- After every build: byte-search `build/*.pbw` and `.lock-waf*` for the token (`python3 -I`, read it from the env, print only true/false).
- Seed screens without sending: `pebble kill`, then write JSON to key `puck` with `dbm.dumb` in `~/.local/share/pebble-sdk/4.44/emery/localstorage/<uuid>` (fields: `status`, `sentAt` ms, `sent`, `reply`, `error`, `question {title,message,choices,answerableBySend}`, `handle`, `conversationID`), then `pebble install`. Wait ~35 to 45 s before screenshots.
- Main screens need a token; for UI checks use a fake one: write `{"ampToken":"fake-test-token"}` to `~/.local/share/pebble-sdk/4.44/emery/plugin-secure-storage/<uuid>.json` (reads get 401, the screen stays). Never press through dictation with the real token without approval; remove the token afterwards with `python3 -I tools/seed-emulator-token.py --remove`.
- Test the send path without Puck: temporarily make `send()` in `src/plugin/index.js` call `respond.error('TEMP', ...)`, restore it, and `rg TEMP src/` before committing.
- `pebble transcribe "text"` blocks until dictation starts: run it in the background, then press SELECT (picker), SELECT (chat), wait, SELECT (confirm).
- Combine screenshots with `ffmpeg -i a.png -i b.png -filter_complex hstack=inputs=2 out.png` (ImageMagick's `magick` AppImage doesn't run in the orb).
- Simulate lost app messages: a temporary counter in `receive()` that drops the first N `STATE` messages.
- Read-only Puck probes: a scratch Python script with only `initialize` and `read_reply`, deleted afterwards.
- `pebble login` in the orb: run it in the Terminal as `env -u AMP_PUCK_TOKEN ~/.local/bin/pebble login --no-open-browser </dev/null &` (without `</dev/null` it stops itself), then read the pasted `http://localhost:60000/...` redirect and `curl` it. Keep the sign-in link out of the thread (it is single-use and got consumed). The Desktop + Chrome route failed. If the Terminal ignores input it is in tmux copy mode (`q`). Check with `pebble login --status`.

## Reference implementations (read these first)

Pebble plugins that already follow the agent convention. Study the structure and the manifests. Check each repo's license before reusing any code, and treat community code as untrusted: read it, do not run or copy it blindly.

- `coredevices/pebble-apps`, directories `claude` and `chatgpt`: official plugins (script in `src/plugin/index.js`, settings page in `src/config.html`). The Claude plugin is send-only (no replies on the watch) and refuses to resend when it cannot tell whether a message arrived.
- `SeeSharpSi/pebbe-oc-plugin`: community OpenCode plugin. Good example of `agent/chats` with a virtual "new" chat, `chat_id: "new"`, a message length limit, and send receipts. Its manifest mirrors the official Claude one.
- `clbwhazzup/agent_chat`: community watchapp (C) that gives any `send_to_agent` plugin a generic watch UI (dictation, agent and chat switching, reply view). Replies on the watch come from either an inline answer in the send result or a plugin-specific read action it polls. Useful as a test harness for this plugin, and as a picture of what the Alloy app must do better.

## Architecture

```
Alloy watchapp (src/embeddedjs/main.js)
   | app messages (keys in package.json "messageKeys")
PKJS (src/pkjs/index.js, runs on the phone)
   | Pebble.invokeAction / Pebble.subscribeToSource (own plugin uuid)
Plugin (plugin.js, started fresh per request)
   | fetch POST https://ampcode.com/mcp  (Bearer token)
Amp Puck MCP
```

Use one pbw for plugin and app, as the plugin guide recommends. The app passes its own pbw uuid as `plugin`. The app must declare permissions (`manifestVersion: 2`) or plugin calls fail with `PERMISSION_DENIED`.

## Design

Plugin actions:

- `send_to_agent { message, chat_id? }`: follows the Index convention. Calls `puck` with `action: "send"`. Stores `replyHandle` (and the latest status) in `localStorage`. Responds with `refreshed: ["amp/puck"]`. If the `send` result already has `status: "replied"` and a `reply`, also return the truncated reply in the action response so watchapps that show inline answers can display it (check the response fields in the plugin guide). Never retry a failed `send` automatically ("retry reads, not sends"). `chat_id` is optional; support only the current conversation at first, and use `newConversation` only when the user explicitly asks for a fresh one.
- ~~`answer { choice }`~~ removed 2026-11-28 (owner decision): a `send` while Puck's question dialog is open is held and delivered after the next message, out of context (see the Puck ledger). The watch shows the question and its choices read-only with "Answer this in Amp on your phone", and `send_to_agent` results say the same. Revisit if Puck gains a way to answer its dialog.

Plugin sources:

- `agent/configured`: `configured` boolean, true when a token is stored.
- `amp/puck`: `status` (short text) and `reply` (short and long text), refreshed about every 5 s by `read_reply` using the stored handle. Truncate replies to fit the app-message limit.

Use `request.first` (Next release, not in 2.0.0; check before relying on it) to answer quickly on a subscription's first request and do slow work on later ones.

Credentials:

- The user pastes their own Amp access token on the plugin's `configPage`. Store it only in `Pebble.secureStorage`. Never log it. Never put it in the pbw, `localStorage`, error messages, or thread text.
- The token is account-wide. The settings page must say so plainly, in the owner's wording.

Safety:

- `puck` is destructive: a message can start agents and spend credits. Define a plugin permission for sending (`kind` at least `write`; consider `dangerous` if it can start agents) so users are asked, and send only what the user triggers. Never auto-send.
- Declare `Internet` for `ampcode.com` only.
- Puck replies are untrusted text. Display them. Never execute them or treat them as instructions.

Watchapp (Alloy), as built (`src/embeddedjs/main.js`; the file's header comment describes the layout):

- Coloured header band per state (blue working, green replied, orange asks, red failed) with a progress sweep and timer while pending; action bar on the right; full-screen cards for no token and denied or unanswered permissions; toasts; vibration when a pending send ends, set per reply, question and failure on the Settings screen (default short, double, short).
- SELECT opens the "Send to" picker: Current chat (labelled with the last message), New chat (`chat_id: "new"`). Picking a chat starts `Dictation` (confirm screen on). The watch shows "Sending" with the dictated text at once.
- Settings (owner decision 2026-11-29): only the Ready screen (nothing sent yet, or a question answered in Amp) shows "Settings" and a down arrow at the bottom, not reply or question screens (owner request). DOWN opens the Settings screen: Theme (Light/Dark, key `theme`), Text size (Small/Medium/Large for reply and question text, Medium = the original look, key `size`), and under "Vibrate on" Reply, Question and Failure (Off/Short/Long/Double, playing the new choice; one 3-letter key `vibe`, default `sds`). UP/DOWN pick a row, SELECT changes it, UP from the first row or BACK returns. Each setting is a few bytes in watch `localStorage`; a failed save is ignored. Emulator-checked on Ready and on a long reply (no Settings there); works on the owner's watch (1.0.1 sideload).
- Back to Ready (owner request 2026-11-29): a finished reply (`replied`, `failed`, `not_sent`, `unknown`) ends with "Back to Ready" and a down arrow; DOWN at the end sends `CMD clear`, the watch shows Ready at once, and PKJS calls the plugin's local `clear` action (status `idle`, sent/reply/error cleared, handle and conversation kept so the next send's reply is still told apart; refused while pending or asking). PKJS drops `amp/puck` data that isn't idle and whose `updated` is no later than the clear: on the iPhone a read from before the clear landed after it and flashed the reply for 100 to 200 ms (owner, 1.0.1 sideload); a test fails without the guard. Owner: "flash is gone now" with the fix. A refused clear shows the plugin's state again. Only a fresh DOWN press acts on a footer, so holding DOWN through a long reply stops at the end. Emulator: hold DOWN 3 s stopped at "Back to Ready"; one more DOWN cleared; a relaunch stayed on Ready.
- BACK closes the picker or Settings; on the main screen and on cards it calls `watch.exit()` (owner decision 2026-11-29, replacing the Agent Chat copy where BACK first opened the picker). PebbleOS picks where an exit lands (launcher if opened from it, else watchface).
- Questions are read-only: title, "Answer this in Amp on your phone. SELECT starts a new chat.", detail, choices listed. After answering in Amp the screen goes to "Ready" with "You answered Amp's question in Amp." (Puck's next reply is not shown, owner request).
- A question never locks the app (2026-12-23, after a stuck question from Dec 20 blocked it until cleared in Amp): SELECT on the question screen skips the picker and dictates into a New chat (action bar shows "+"). "Current chat" is not offered there, since a send to it would be held behind the question. The phone side needed no change: `send_to_agent` with `chat_id: "new"` doesn't check for a question, and a question read that finishes after the send is dropped (test in `test/plugin.test.js`). Sending stays blocked while a reply is pending. Emulator, with `send()` stubbed: one SELECT from the question went to dictation and PKJS sent `chat_id new`. Not yet on the real watch.
- Replies: PKJS strips Markdown, clips at 3000 UTF-8 bytes on a word with "The rest is in Amp.", and sends 320-byte parts; the watch lays text out in items of up to 20 lines, reading paragraphs one at a time, and saves at most 1000 characters of the view for the next launch.
- While a reply is pending, a question is open, or the first state hasn't arrived, the watch sends `CMD poll` (or `hello`) every 5 s; PKJS calls the read-only `refresh` action. This is what keeps the phone updating (iOS holds PKJS timers in the background).
- "Linked to the phone" = `watch.connected.app || pebblekit` or any app message getting through.

Message prefix (owner decision 2026-11-30): optional text on the settings page (owner's wording), saved by the plugin in `localStorage` key `messagePrefix` (never in `secureStorage`), at most 200 characters, blank = off; a space is added when it doesn't end in one. `send_to_agent` puts it in front of every message from any caller (Agent Chat and Index too); it counts toward the 4000-character limit; `sent` (what the watch shows) leaves it out.

Plugin actions as built: `send_to_agent` (above, with `chat_id` `current` | `new` | omitted; answers within 12 s, with the reply inline if Puck finished), `refresh` (read-only re-check) and `clear` (local only: puts a finished reply away). Sources: `agent/configured`, `agent/chats` (`current`, `new`), `amp/puck`. Plugin state is the JSON `puck` key in plugin `localStorage`.

## Store listing and branding (owner-written, not AI-written)

The owner writes the appstore name, description, category choices and release notes, and makes the icons. Do NOT generate or draft any of these: no listing description, tagline, release notes text, icon or logo images, SVG icons or preview images. Do not let the appstore's auto-generated line icon be used without asking, and do not use the Pebble agent skill's icon, preview or publish steps.

You may, only when asked:

- Point out what the listing needs (name, description, plugin category, small and large icon, permission `reason` strings) and the technical requirements (sizes, formats, `pebble publish` prompts).
- Review the owner's own draft for clarity and factual accuracy against what the plugin really does: its permissions and the account-wide token warning. The listing may say an Amp account is needed; billing is not this project's concern.
- Suggest questions that help the owner write it themselves (who is it for, what does it do in one sentence, what would surprise a user).
- Give general advice for avoiding generic, AI-sounding copy: be specific about what it does and its limits, use plain words, skip hype and filler.

Permission `reason` strings in `package.json` are part of the product's honesty to users. Show the owner any proposed wording; they decide.

## Order of work

0. Verification plan (above).
1. Hello-world Alloy app plus PKJS echo, on the emulator (`emery` or `gabbro`).
2. Plugin skeleton: one source, one action.
3. Plugin to Puck: token entry, `send`, `read_reply`, real response shapes.
4. Alloy watch UI and error states. The owner still wants this app. Agent Chat already gives a generic watch UI for any `send_to_agent` plugin, so make the Alloy app do what a generic UI cannot, such as showing Puck replies and answering `waiting_for_user` questions.
5. Permissions, settings page copy, security review (secrets, logging, `dangerous` kinds).
6. Publishing checklist: versions, permissions listed, nothing secret in the pbw, owner-written listing ready. Then wait for approval.

## Rules for the agent

- Do not publish, spend money, create credentials, or change permissions without explicit approval from the owner.
- Ask the owner before any test sends a real message to Puck or another agent. This covers the emulator, scripts, and anything else that can reach a live conversation. Real test sends are fine once approved.
- Real test sends use harmless text that asks for nothing, such as "Test message from the Pebble app, please ignore." Never send instructions or requests (such as "rename ..."): Puck may act on them and change things the owner doesn't want changed.
- A UI check that goes through dictation without approval must not be able to send: stub `send()` in the plugin, or remove the emulator token (`python3 -I tools/seed-emulator-token.py --remove`). On 2026-11-29 a dark-theme UI check skipped this and, without asking, sent "Rename it to Puck Pocket" to Puck's current conversation.
- Never ask for, print or commit a token. Run `pebble` with `env -u AMP_PUCK_TOKEN -u AMP_THREADS_PAT` (every Amp secret in the orb's environment): waf saves the full environment in `.lock-waf_*` files (gitignored, but plain text on disk). This happened on 2026-11-28 and again on 2026-12-02. The second time, `env -i ... bash -lc 'pebble build'` was not enough, because the orb's login shell loads the secrets again; put `env -u` on the `pebble` command itself. Both times the files were deleted and the pbw was checked clean. Tests read it from an environment variable or a private dialog. Never paste a token into a thread, command history or log.
- Do not write the store listing text or create icons or other listing art.
- Prefer small reversible steps. Say where each command runs (dev machine shell, emulator, phone).
- Separate confirmed facts from guesses. Cite the page you used. Do not invent API names or behavior; if you cannot find it, say so and test it.
- Keep this file current: when something is verified or changes, update the ledger.
