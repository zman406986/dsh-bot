# Research: how dsh plugins expose settings, and where the per-session model-route allowlist really lives

- Question: Before designing a "settings menu" that picks which provider/model routes subagents and team leaders may use by default, how do dsh plugins expose configurable settings in the dsh GUI today, where is the per-session route allowlist captured and enforced, can a plugin influence it, and what does dsh-bot already read as config?
- Scope: the installed **dsh** product only (v0.2.2-rc.1, first-party packages under `C:\Users\TZ\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\node_modules\@deepseek-ai\`, written `D/` below) and this repo's `src/`. The forbidden reference tree was not opened. No secondary sources.
- Method: read the host half (`lib/index.js`) and the browser half (`lib/client.js`) of the settings, loader, plugin-manager and subagent packages; grepped the whole install for the policy strings; read the plugin's Config, settings card, model-choice and spawn glue.
- Date: 2026-11-30
- Builds on: `dsh-plugin-ui-patterns.md` (written against an older build — its `ctx.settings.installSection(...)` API **no longer exists**, see 1.1), `dsh-adapter-api-notes.md`, `plugin-install-workflow.md`.
- Every claim is tagged **[confirmed]** (read at the cited line) or **[inferred]** (reasoned from cited lines, not executed).

Path abbreviations: `D/<pkg>/lib/index.js` is `C:\Users\TZ\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\node_modules\@deepseek-ai\<pkg>\lib\index.js`. Plugin paths are relative to the repo root.

## Verdict

1. dsh plugins expose settings by **exporting a cordis `Config` schema whose editable fields are marked `.volatile()`**. dsh's settings service turns every running plugin's schema into a form automatically; the form's name (namespace) is the plugin's **Loader row id** in `cordis.patch.yml` (`dsh-bot`). There is no registration call any more. **[confirmed]**
2. The GUI does **not** draw those forms by itself in this build. A plugin that wants a settings page must ship a **client plugin** that registers into a named slot and binds to the form handle dsh hands it. dsh-bot **already does this**: it has a client module and a settings card on its Plugins-panel row page. The "settings menu" surface exists; only model fields are missing from it. **[confirmed]**
3. The route allowlist is **durable per session**: dsh's own `subagent-model-selection-settings` plugin writes a `subagent/model-selection-policy` event into every new top-level session at creation time, copying it from the parent for child sessions. Changing the profile setting later never touches existing sessions. **[confirmed]**
4. The allowlist is enforced in **exactly one place**: the stock `subagent` tool's `execute`, and only when the model's tool call names a provider/model explicitly. Pure inheritance is exempt. The subagent manager (`ctx.subagents.startActivation`) and `ctx.agents.create` have **no** policy check. **[confirmed]**
5. dsh-bot's own `spawn_worker` and `spawn_dispatcher` tools spawn through the manager / `agents.create`, so they **bypass** the dsh gate entirely. The only dsh-bot path that hits the gate is the mirrored stock `subagent` verb, where dsh-bot injects the stored route before calling the stock tool. That is the "this chat started before the route was unlocked" error. **[confirmed]**
6. Therefore a plugin-owned route setting applied **at spawn** is feasible **without any dsh core change**, and it takes effect for every spawn immediately (no "new sessions only" problem). A dsh change is needed only if existing sessions' frozen stock-tool policy must change. **[inferred from 3–5]**
7. `bindingFailure` at `D/dsh-ptc-runtime-node/lib/process.js:1068` is the tool-call runtime's generic error wrapper — it is where the rejection *surfaces*, not where it is decided. **[confirmed]**

## 1. How a dsh plugin declares settings that appear in the GUI

### 1.1 Host half: the plugin's `Config` schema *is* the settings form

**[confirmed]** The settings service is `SettingsForms`, registered on the context under the name `"settings"` (`D/dsh-settings/lib/index.js:322-330`). Its public contract (`D/dsh-settings/lib/types/index.d.ts`):

- `describe()` returns one `SettingsDescriptor` per Loader entry, "Forms keyed by unique profile entry ids" (`:92-96`). A descriptor is `{ ns, autoGenerate, schema, value, revision, base?, user?, applies: 'live', secrets? }` (`:8-19`).
- `update(ns, patch, expectedRevision?)` merges editable fields into an entry's config (`:97-102`); `replace()` resets all live fields (`:103-108`); `mutate(ns, ops)` applies path edits — "unsetting an array index removes its element" (`:109-114`). All three refuse to overwrite a form that changed since it was read (`SettingsConflictError`, `:30-44`).
- `configure({ auto? })` registers the calling plugin's "automatic-page policy"; `auto` defaults to true (`:74-82`).

How `describe()` finds forms (`D/dsh-settings/lib/index.js`):

- It walks every entry the configuration editor knows (`:415`), takes the entry's plugin `Config` from `entry.fiber.runtime.Config` (`:416`, helper at `:538-541`), and projects it with `volatileForm()` (`:106-129`): **only fields whose nearest ancestor is a `.volatile()` node are kept**; a schema with no volatile node yields `undefined` and therefore no form (`:129`). `isVolatilePath()` (`:153-158`) is the guard used when a write comes in.
- The descriptor's `ns` is the **Loader row id** (`entry.options.id`), and `applies` is always `"live"` (`:413-464`). This is why dsh-bot's bundle patch comment says the row id "must equal the settings namespace so the plugin's Config form is addressable" (`cordis.patch.yml:1-8`) and the plugin pins `SETTINGS_NAMESPACE = "dsh-bot"` (`src/adapter/settings-section.ts:12`).
- The older `installSection` API is gone: a grep for `installSection` across every `*.js`/`*.d.ts` in the install returns **0 hits**. The plugin's own comment recorded the same when it moved (`src/adapter/settings-section.ts:17-18`: "0.2.1 has no settings registration API: `ctx.settings` only serves forms derived from each Loader entry's own `Config`").

**Writes go to the profile patch file and apply live.** `update()` (`:470`) ends in `write()` (`:503-520`), which calls `configEditor.edit(entry, …)` — the active profile's patch document (the same kind of file as `cordis.patch.yml`; the service exposes it as `documentPath` / `prepareDocument()`, `types/index.d.ts:85-91`). The Loader then commits the new values: a volatile-only change is written into the running fiber's references **without remounting** the plugin; if ordinary (non-volatile) config also changed, the entry takes the ordinary update path instead (`D/cordis-plugin-loader/lib/index.js:522-545`, comment "Parse a volatile-only raw config change and commit its values into the running fiber's references" at `:522`).

dsh-bot's Config already follows this shape: every field is `.volatile()` (`src/plugin.ts:141-199`), with the header comment that an unmarked field is "invisible and unwritable" and that the plugin reads each field once and freezes it for the session (`src/plugin.ts:131-140`).

**First-party example, using exactly this mechanism:** dsh's own subagent route lock plugin, `subagent-model-selection-settings`. Its `Config` is two volatile fields, a boolean `enabled` (default false) and an array `allowedModels` of `{ provider, model }` routes (default empty) (`D/dsh-tool-subagent/lib/model-selection-settings.js:75-78`); its service/row name is `"subagent-model-selection-settings"` (`:119`). Its settings card is a separate client package that binds to that form by namespace (`D/dsh-client-ui-settings-subagent/lib/client.js:1058`). dsh-bot already writes that same form from the host side through `ctx.settings.update("subagent-model-selection-settings", …)` (`src/adapter/model-choice-settings.ts:30-31`, `:94-132`).

### 1.2 Browser half: who draws the form

**[confirmed]** There is **no generic, auto-rendered settings page in this build**. The host sets `autoGenerate` on each descriptor ("Whether the UI may generate a page when no custom page exists", `types/index.d.ts:10-11`), but a grep for `autoGenerate` over every `*.js` in the install finds it only in `dsh-settings`, `dsh-api-settings-controller`, `dsh-api-remotes` and `dsh-tool-cordis` — no browser bundle reads it. Every settings page the user sees is written by a *client plugin* that registers into a named slot.

The slots involved (contracts in `D/dsh-cordis-client-runner/lib/client.js`):

- `settings.section` — one page in the Settings panel; `settings.plugins.tab` — one tab inside the "Built-in plugins" page (`:5680-5700`). The Built-in plugins page draws **only** registered tabs (`D/dsh-client-ui-settings-plugins/lib/client.js:100-129`).
- `plugins.item` — one card in the Plugins list; `plugins.row.config` — the configuration area of **one Loader row**, keyed `<package name>#<row id>`. The page owner hands the registrant `{ view: "page" | …, form }` and the registrant draws the fields (`:5108-5189`). Its occupants list is empty (`occupants: []` at `:5187`, commented "none are taken yet", `:5170-5189`) — so a bundle must bring its own renderer.
- Plugins panel (the `plugins` layout panel): a row gets a **Configure** control only when some client registrant exists for `rowConfigKey(pkg.name, row.rowId)` (`D/dsh-client-ui-plugin-manager/lib/client.js:7003`); the form handle is handed out only when `settings.describe()` contains that `ns` (`:6917-6927`); the row page renders `renderSlot("plugins.row.config", { view: "page", form }, { entryKey })` (`:5870-5873`).
- The binding API a card uses: `ctx.configForms.get(ns)` returns a controller with `.field(name)`, `.set()`, `.mutate()`. First-party example: the Subagent card gets two handles by namespace (`D/dsh-client-ui-settings-subagent/lib/client.js:1054-1058`) and registers a `plugins.item` card inside `configForms.whileServed([…])` so the card exists only while those forms are served (`:1074-1080`).
- A client plugin is declared in `package.json` with `"dsh": { "client": { "platform": "web", "inject": [...], "external": [...] } }` plus an `exports["./client"]` entry (see `D/dsh-client-ui-settings-plugins/package.json`).

**dsh-bot already has the whole browser half** **[confirmed]**: `package.json` declares `dsh.client` and `exports["./client"]`; `src/client/index.ts:16-30` documents that "one plugin entry's configuration comes from the `plugins.row.config` slot" and `:88` notes the slot owner supplies the form; `settingsCardRegistration()` (`src/client/settings-card-store.ts:77`) returns the registration; the card's render model is a list of field boxes built from a hard-coded spec table `SETTINGS_CARD_FIELDS` (`:240`) whose kinds are only `"boolean" | "number" | "string"` (`:112-116`), each parsed from text (`:139-175`); `src/client/settings-card.tsx:321` maps `view.fields` to controls. The Config comment explains the flat-key rule: "the settings card maps Config rows 1:1 to flat controls (pinned parity test), and the settings service writes flat fields only" (`src/plugin.ts:156-159`).

### 1.3 Minimal illustrative snippet (own words, not vendored code)

Host half — add flat volatile fields to the plugin's `Config`:

```ts
// schemastery via cordis; the row id in cordis.patch.yml ("dsh-bot") becomes the form namespace
const Route = z.object({ provider: z.string(), model: z.string() });
export const Config = z.object({
  enabled: z.boolean().default(true).volatile(),                 // already there
  workerDefaultProvider: z.string().default("").volatile(),       // new: "" = inherit
  workerDefaultModel: z.string().default("").volatile(),          // new
  leaderDefaultProvider: z.string().default("").volatile(),       // new
  leaderDefaultModel: z.string().default("").volatile(),          // new
  allowedRoutes: z.array(Route).default([]).volatile(),           // new
});
```

Browser half — what the existing card already does, extended with a new field kind:

```ts
// client module (what src/client/index.ts registers for row "dsh-bot")
ctx.slots.register({ name: "plugins.row.config", key: `${pkgName}#dsh-bot`, component: SettingsCard });
// inside the card: props.form.field("workerDefaultProvider") to read, props.form.set(...) / mutate(...) to write
```

Writes from the host side (what `model_choice` already does for dsh's own form):

```ts
await ctx.settings.update("dsh-bot", { workerDefaultProvider: "deepseek", workerDefaultModel: "…" });
```

## 2. The per-session allowlist: where it is captured, where enforced, what a plugin can do

### 2.1 Capture — durable, at session creation

**[confirmed]** `D/dsh-tool-subagent/lib/model-selection-settings.js:86-101` is an `agent/created` listener:

- If the new session already carries a policy, it is left alone (`:90`) — this is the "frozen" rule.
- If the new session is a child (`header.origin === "subagent"` with a parent), the **parent's** policy is copied (`:92-95`).
- If it is a fresh top-level session (first live sequence number is 0 and the first event is not a session end-seed), the **profile setting right now** is snapshotted: `enabled ? allowedModels : undefined` (`:96-99`).
- If that produced a list, it is appended to the session as a `subagent/model-selection-policy` event (`:100`) — i.e. stored in the session's own event log.

Route shape is `{ provider, model }`, both required non-empty strings (`:8-11`). `enabled: true` with an empty list throws (`:112`). When no policy was ever recorded, `subagentModelSelectionPolicy()` returns `undefined`, documented as "restrict selection to the parent route" (`:105-125`). The event type is a first-class session event (`D/dsh-subagent/lib/typert.host.js:761`).

Consequence: the profile setting (the `subagent-model-selection-settings` form) only reaches **sessions created after** the change. **[confirmed]** There is no writer of that event except this listener.

### 2.2 Enforcement — one function, one call site

**[confirmed]** `D/dsh-tool-subagent/lib/index.js:89-100`, `assertAllowedModelSelection(policy, parentOptions, requested, request)`:

- `:90` — if the tool call did **not** explicitly select a model (`hasDelegationModelRequest` is false), return: pure inheritance is outside the policy.
- `:94` — no recorded policy → an explicit selection is allowed only if it equals the parent's own route; otherwise throw.
- `:95-96` — a recorded policy → the requested `provider/model` must be in `policy.routes`; otherwise throw `child LLM route "<provider>/<model>" is not allowed for this Session`.

It is called from the stock `subagent` tool's `execute` at `:444`, **before** `ctx.subagents.startActivation` at `:466`.

**Nowhere else.** A grep for `is not allowed for this Session`, `allowedModels`, `model-selection` and `subagentModelSelection` across all `@deepseek-ai/*` hits only `dsh-tool-subagent` (plus the session-format migration and the settings card). The subagent manager's start path has no check: `startActivation(spec)` → `manager.startLocal(spec)` (`D/dsh-subagent/lib/index.js:3051-3063`) → `resolveChildAgentOptions(parent, request.agentOptions, depth)` (`:316-332`) → `ctx.agents.create`. Same for the spawn-in-process provider (`D/dsh-subagent-spawn-in-process/lib/index.js`, which only merges `agentOptions` over the parent's, `:13-17`). The team packages (`dsh-experimental-agent-team*`) carry no route policy either (grep).

The `bindingFailure` frame the task cited (`D/dsh-ptc-runtime-node/lib/process.js:1068`, `:1096`) is the tool-call runtime's generic wrapper: during this research a plain "cannot read … not found" on a bad path surfaced at exactly that line. It reports errors from tools; it does not decide the policy. **[confirmed]**

### 2.3 Which dsh-bot spawn path hits the gate

| Path | Where | dsh API used | dsh allowlist check? |
|---|---|---|---|
| Dispatcher → plugin tool `spawn_worker` (incl. fork) | `spawnWorker` `src/adapter/cordis-dsh-host.ts:4416`; route chosen at `:4468-4471`; call at `:4528` | `ctx.subagents.startActivation({ …, agentOptions: { provider, model } })` | **No** — never enters the stock tool's `execute` **[confirmed]** |
| Dispatcher → plugin tool `spawn_dispatcher` (summons a team leader) | `spawnDispatcher` `:4693`; route = explicit `model` argument, else the summoner's live model selection, else the summoner's options (`:4740-4790`); `ctx.agents.create` at `:4917-4941` | top-level session (`agents.create`) carrying `agentOptions` | **No** (no parent, no tool). But `agent/created` fires, so the **leader's own session gets a fresh policy snapshot** from the profile setting at that moment (`model-selection-settings.js:96-100`) **[confirmed]** |
| Dispatcher → stock `subagent` verb (mirrored as a "stock worker" tool) | mirror installed at `src/plugin.ts:1898-1899`; bridge `src/adapter/stock-worker-model-default.ts:106-273` | injects `provider`/`model`/`reasoning_effort`, then calls the stock tool's `execute` | **Yes** — the injected explicit route trips `:90`, the frozen policy rejects it (`:444`), and the bridge rewrites that one failure into "this chat started before the route was unlocked" (`stock-worker-model-default.ts:100-105`, `:184-189`) **[confirmed]** |

So the "lock" the user ran into exists only on the third path. The first two are governed solely by dsh-bot's own rules (explicit argument → the default the leader was given when summoned → inherit the parent route; "locked" means inherit only, `stock-worker-model-default.ts:208`). **[confirmed]**

### 2.4 What a plugin can and cannot influence

- **At session creation:** nothing directly — the policy event is written by dsh's own plugin from the profile setting. The plugin's only lever is to change that profile setting (`ctx.settings.update("subagent-model-selection-settings", …)`), which reaches only future sessions. **[confirmed]**
- **After creation:** a plugin *could* append its own `subagent/model-selection-policy` event to a session (the event type is public, `typert.host.js:761`), but dsh's listener honours the **first** recorded policy (`:90`). Whether a later append is ignored by the projection was not executed here — treat as **[inferred]**, and do not rely on it.
- **At spawn time:** the plugin can avoid the gate by spawning through `ctx.subagents.startActivation` / `ctx.agents.create` (it already does), making its own policy the only gate. For the stock verb it can also pre-check in the bridge and either (a) drop the explicit route so the call is pure inheritance (exempt at `index.js:90`) or (b) fail with its existing clear message. **[inferred from the cited lines]**
- **Wrapping the stock tools:** already done (`stock-worker-model-default.ts`), so a pre-check there is a small change, not a new mechanism. **[confirmed]**

## 3. What dsh-bot reads as config today, and how routes are picked

**[confirmed]** unless marked.

- **cordis Config** (`src/plugin.ts:141-199`): `enabled`, `wakeCoalesceWindowMs`, `inboxEnabled`, `racoonsEnabled`, `racoonsRecordOnly`, `racoonsStorageRoot`, `racoonsContextWindowTokens`, `inboxDir`, `inboxRescanIntervalMs`, `microcompactEnabled`. **No model/route field.** Every field is read once at apply and frozen for the session (`:138-140`).
- **`cordis.patch.yml`** (bundle patch, selected by `dsh.bundle.patch` in `package.json`): one row, `id: dsh-bot`, `name: dsh-multitask-dispatcher`, `config: { enabled: true }` (`cordis.patch.yml:1-8`). Profile patches (e.g. `.scratch/smoke-home/profiles/smoke/cordis.patch.yml`) override it. No env var selects a model; the only `process.env` read is `DSH_RACOONS_JOURNAL_FULL_TEXT` (`src/adapter/racoons-mount.ts:136,193`).
- **Model choice state** lives outside the Config: a durable row per DSH profile in the plugin's own storage, mode `"locked" | "all" | "subset"` plus routes (`src/core/model-choice.ts:45-60`). The only user surface is the `model_choice` command (`src/adapter/model-choice-command.ts`). An unlock (`all`/`subset`) is written into dsh's `subagent-model-selection-settings` form (`src/adapter/model-choice-settings.ts:94-132`) — hence "only affects sessions created after it".
- **Worker route today** (`src/adapter/cordis-dsh-host.ts:4468-4471`): the explicit `provider`/`model` the model passed, else the default stored for that leader session (`workerModelDefaults.get(parentSessionId)`), else inherit the parent route via the manager.
- **Team-leader route today** (`:4740-4790`): explicit `model` argument → else the summoner's live model selection → else the summoner's options.
- **Catalog** the pickers would use: `ctx.llm` `listProviders()` / `listModels()` / `resolveModelInfo()` (`src/adapter/model-catalog.ts:1-15`, `:78-90`).
- **Settings card today** edits only the plugin's own Config rows (`src/client/settings-card-store.ts:240`, `src/client/settings-card.tsx:321`).

## 4. Design recommendation

**What the setting should be** — flat volatile fields on the plugin's own Config (namespace `dsh-bot`), because the card maps Config rows 1:1 to flat controls and the settings service writes flat fields (`src/plugin.ts:156-159`):

- `workerDefaultProvider` / `workerDefaultModel` — default route for workers; empty = inherit the dispatcher's route (today's behaviour).
- `leaderDefaultProvider` / `leaderDefaultModel` — default route for summoned team leaders; empty = inherit the summoner's live route (today's behaviour).
- `allowedRoutes: { provider, model }[]` — the allowlist; mirrors dsh's own `allowedModels` shape (`model-selection-settings.js:75-78`). Empty-list meaning is an open question (see below).
- Optional: a reason-effort default per role, since dsh's policy also gates an explicit effort (`index.js:90`).

**Where it lives** — the plugin's Config, edited on the existing `plugins.row.config` card (needs two new field kinds: a route picker fed by `ctx.llm`, and a route list). Keep the `model_choice` command as a second writer of the same Config values so there is one store, not two.

**When it is applied** — at spawn, inside `spawnWorker` and `spawnDispatcher`. Because both go through the manager / `agents.create`, the plugin's setting is the only gate and applies to **every** spawn immediately, including in sessions that existed before the setting changed. This removes the "new sessions only" limitation for dsh-bot's own tools without any dsh change. **[inferred from 2.2–2.3]**

Keep writing dsh's `subagent-model-selection-settings` form in sync (as `model_choice` does now) so that the mirrored stock `subagent` verb on **new** sessions agrees with the setting. For **existing** sessions, whose frozen policy dsh never rewrites, change the bridge (`stock-worker-model-default.ts`) to read the setting at call time and: if the chosen route is not in that session's recorded policy, fall back to inheritance (drop the explicit route — exempt at `index.js:90`) and tell the user in the tool result that this chat predates the setting.

**Fallback order when a route is rejected or absent** — (1) an explicit route in the tool call, if it is in `allowedRoutes`; (2) the role default from Config, if in `allowedRoutes`; (3) inherit the parent's live route. If the stock tool still rejects (frozen session), go to (3) with a one-line explanation. Never retry the same rejected route.

**Does anything still require a dsh core change?** No for dsh-bot's own spawn tools and for new sessions' stock verb. Yes only if the user insists that an **existing** session's frozen stock-tool policy must change (dsh exposes no API for that; the `agent/created` listener is the sole writer) or that dsh-bot be exempt from the stock tool's check without the bridge workaround.

**Open questions for the user**

1. When `allowedRoutes` is empty, should that mean "any route in the catalog" or "inherit only" (today's locked mode)?
2. Should team leaders have their own default route, or always inherit the summoner's?
3. For chats that already exist: is "inherit + notice" acceptable for the stock verb, or should such a dispatcher be respawned (ADR-0032 top-level session) to pick up a fresh policy?
4. Should the `model_choice` command and the settings card be two views of one setting (recommended), or stay separate?
5. Should the route include a reasoning-effort default per role?
6. UI: free-text provider/model fields (cheapest, matches today's text-parsed card) or a dropdown from the live catalog (needs a new field kind and the catalog on the client)?

## Not verified

- No code was executed against a running dsh; the GUI rendering path in 1.2 is from reading the shipped bundles, not from observing the page at http://127.0.0.1:3080.
- Whether appending a second `subagent/model-selection-policy` event to a session changes its effective policy (2.4) was not tested.
