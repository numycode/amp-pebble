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
| How long a successful `send` blocks, and what a `working` response looks like. | OPEN |
| Amp offers a narrower credential than a full account access token (for example a service account API key usable on `/mcp`). | OPEN |

### Pebble platform

| Fact | Status |
| --- | --- |
| Plugins and permissions are on for everyone from Pebble mobile app 2.0.0. Plugins need 2.0.0+. The owner is certain of this, and the docs agree. No preview toggle is needed. | DOCS + owner-confirmed |
| The Pebble mobile app is one Kotlin Multiplatform codebase for iOS and Android and runs plugins. The plugin guide mentions iOS-specific behavior for built-in sources, so plugins run on iOS. The owner has already installed and set up the official Claude plugin on their iPhone with no watch paired, so plugins install and their settings pages work on iOS without a watch (owner-reported). Running a plugin's own actions and sources without a watch is not shown yet. | DOCS + owner-reported |
| Plugin publishing uses `pebble login` + `pebble publish`, or Developer Dashboard > New Plugin. The current docs mention no invite gate (an Oct 26 article said publishing was invite-only). Plugins have no screenshots. | DOCS |
| `Pebble.secureStorage.setItem(key, value)` exists for tokens. The matching read call is not shown in the parts read so far. | DOCS (partial) |
| Plugin runtime has `fetch` and `WebSocket` for user-approved hosts, `localStorage` (shared with the app's PKJS), and is started fresh per request (no state in variables). A blocked host rejects with `NotAllowedError`. | DOCS |
| Plugin actions that can send data off the phone make a calling app need `InvokeAction`. A plugin can define its own permission with `kind` `read` / `write` / `exfiltrating` / `dangerous` and guard actions with `callerPermissions`. | DOCS |
| Settings pages (`configPage`) can only reach declared, allowed `Internet` domains. | DOCS |
| **Alloy runs only on emery (Pebble Time 2) and gabbro (Pebble Round 2).** Older watches (aplite, basalt, chalk, diorite) need C. The owner has a Core Time 2, which is the `emery` platform (called Pebble Time 2 in the SDK docs). Target `emery` first. | DOCS + owner decision |
| Alloy has `import Dictation from "pebble/dictation"` (emery and gabbro; needs a connected phone with internet). Options: `byteLength`, `configure({ confirm, errorDialogs })`. The pebble tool has an emulator command that injects a fake dictation result. | DOCS |
| PKJS on iOS has only `XMLHttpRequest`, `WebSocket`, timers, `localStorage`, `atob`/`btoa`, `geolocation`, `console`. No `fetch` there. The plugin runtime is documented with `fetch`. | DOCS |
| `Pebble.oauth.authorize` works in the emulator. Whether plugin sources and actions run in the emulator is not stated. | OPEN |
| App message frames carry roughly 450 bytes. | DOCS (community write-up) |
| The Pebble app can connect to a PebbleOS emulator over TCP instead of a watch ("Testing with the Pebble Mobile App" on the Mobile App page). This may give an iOS route to an emulator. It likely needs building the app from source. | OPEN (lead) |

### Index (Pebble's assistant) conventions

The plugin guide defines an "agent destination" convention. A plugin is an agent destination for Index when it:

- declares a `send_to_agent` action taking `{ message, chat_id? }`;
- serves `agent/configured`: one instance whose `configured` boolean is true once the user has set everything the action needs (while false, Index shows a Connect button that opens the plugin's settings page);
- optionally serves `agent/chats`: one instance per chat (id as `instanceId`, nickname as `name`), and the chosen one is passed as `chat_id`.

**Build to this convention** so Index users can say "send this to Amp" without the watchapp. Status: DOCS. Whether Index really routes to this plugin is OPEN.

## Verification plan (Step 0)

Keep this light. It is a checklist, not a gate. Items 1 to 4 are quick and worth doing first because they shape the design; do the rest alongside building. Report results in plain words. Only stop and ask if something blocks the whole design. Anything you cannot check, mark OPEN in the ledger and move on.

1. **Read the live docs.** Fetch `/guides/plugins/preview.md`, `/guides/plugins/publishing-plugins.md`, `/guides/alloy/llms-full.txt` and `/docs/pebblekit-js/llms-full.txt`. Note the current mobile app and SDK versions and anything that changed from this file. Find the `secureStorage` read call and the emulator dictation command.
2. **Emulator plugin probe.** Build and install the `stocks` plugin (or `plugin-test`) from `coredevices/pebble-apps` in the emulator. Does a plugin source or action actually run there? If not, note it, check what the docs say about testing plugins another way (including the mobile-app-over-TCP lead), and keep building the parts that can be tested (PKJS, Alloy, the Puck calls).
3. **Hello plugin.** Build the smallest plugin with one action and one source. Prove an Alloy app can call it through PKJS (`Pebble.invokeAction`, `Pebble.subscribeToSource`) with the plugin's own uuid.
4. **Network probe.** Make the plugin call `https://ampcode.com/mcp` `initialize` with a test token the owner supplies via a secure path (see rules). Confirm `fetch` works inside the plugin runtime and the `Internet` permission prompt behaves as documented.
5. **Puck flow.** Run `send`, then `read_reply`, with a trivial message. Record real timings and the `working`, `queued` and `waiting_for_user` shapes. The owner has a Puck-capable account.
6. **Device check.** The watch is here and paired to the owner's iPhone. Once the emulator flow works, install the pbw on the real watch and test end to end: settings page, token entry, `fetch` to `ampcode.com`, `send_to_agent` from the Alloy app and from Index, replies, and a `waiting_for_user` question. If something cannot be checked, say so, leave it OPEN, and move on.
7. **Credential scope (lower priority).** Research whether Amp offers a narrower token (service account keys, scoped access tokens). Report options, with sources. Do not create credentials without approval.

Each finished step updates the ledger: change OPEN to RAN with the evidence.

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
- `answer { choice }`: for `waiting_for_user` when `question.answerableBySend` is true, sends the choice as a message. If false, the watch shows "answer in Amp" and nothing more.

Plugin sources:

- `agent/configured`: `configured` boolean, true when a token is stored.
- `amp/puck`: `status` (short text) and `reply` (short and long text), refreshed about every 5 s by `read_reply` using the stored handle. Truncate replies to fit the app-message limit.

Use `request.first` (if available in the app version in use) to answer quickly on a subscription's first request and do slow work on later ones.

Credentials:

- The user pastes their own Amp access token on the plugin's `configPage`. Store it only in `Pebble.secureStorage`. Never log it. Never put it in the pbw, `localStorage`, error messages, or thread text.
- The token is account-wide. The settings page must say so plainly, in the owner's wording.

Safety:

- `puck` is destructive: a message can start agents and spend credits. Define a plugin permission for sending (`kind` at least `write`; consider `dangerous` if it can start agents) so users are asked, and send only what the user triggers. Never auto-send.
- Declare `Internet` for `ampcode.com` only.
- Puck replies are untrusted text. Display them. Never execute them or treat them as instructions.

Watchapp (Alloy), only after Step 0:

- Prompt input with `Dictation` (confirm screen on), plus a send action.
- Status and reply view, paged because of the frame limit.
- Question view with choice buttons for `waiting_for_user`.
- Show clear states for `failed` (show Puck's `error` text as is), a missing token, and a denied permission.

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
- Never ask for, print or commit a token. Tests read it from an environment variable or a private dialog. Never paste a token into a thread, command history or log.
- Do not write the store listing text or create icons or other listing art.
- Prefer small reversible steps. Say where each command runs (dev machine shell, emulator, phone).
- Separate confirmed facts from guesses. Cite the page you used. Do not invent API names or behavior; if you cannot find it, say so and test it.
- Keep this file current: when something is verified or changes, update the ledger.
