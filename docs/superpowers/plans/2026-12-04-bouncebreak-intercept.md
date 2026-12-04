# BounceBreak Intercept Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Conviction scaffold with BounceBreak. It is a Forge app for JSM that catches a ticket's second Owning team change, proposes an owner with evidence, and routes the ticket with a "don't re-ask" brief once a human accepts. A Bounce Desk Rovo agent reports on bounces.

**Architecture:**
- **Event-driven.** A Forge `trigger` on `avi:jira:updated:issue` appends hop records to Forge KVS and creates an intercept at hop #2.
- **Shared records.** The issue panel, the project page and the Rovo actions all read the same records.
- **Pure logic, wired via injected dependencies.** All decisions (hop detection, owner proposal, brief building, stats) are pure functions in `src/bounce/`, unit-tested with `node --test`. Handlers wire them to Jira REST, KVS and Forge LLM through injected dependencies so they are testable.

**Tech Stack:** Forge (`@forge/api`, `@forge/resolver`, `@forge/react` UI Kit, `@forge/kvs`, `@forge/llm`), TypeScript, Node 22 test runner with `--experimental-strip-types`.

**Spec:** `docs/superpowers/specs/2026-12-04-bouncebreak-intercept-design.md`

## Global Constraints

- **Runtime:** `nodejs22.x`, arm64, 256 MB, as in the current `manifest.yml`. All UI is UI Kit with `render: native`.
- **Manifest:** keep the `app.rovo` block (`tag`, `description` ≤100, `keywords`). Retag it for BounceBreak.
- **Team options**, exactly: `Network`, `Desktop`, `Identity`, `Access`.
- **Intercept threshold:** a hop is a change of Owning team between two different non-empty values. The intercept is created at hop #2 on an open ticket, once per ticket.
- **No faked hops.** The seed never changes the Owning team of open tickets.
- **Timing limits:** resolvers finish in under 25 s, and the Forge LLM call has a 10 s timeout.
- **Brief fallback:** on LLM failure the brief uses verbatim quotes. The brief is labelled `AI-extracted` or `Verbatim`.
- **Citations:** every number the agent states carries an issue-key citation. The agent never invents tickets.
- **Seed:** idempotent. It looks objects up by name or label `bouncebreak-seed` before creating them. It creates no portal customers.
- **Cut order** when late: Confluence output → re-bounce tracking → Pick another → Forge LLM → manager page.
  - Never cut: detection, the card with Accept, the seed, and Bounce Desk with the exception brief.

## Review Focus

1. **Duplicate deliveries:** the same update event delivered twice (Forge retry) must not record two hops or two intercepts. Tests: Task 4, Task 6.
2. **Not a hop:** the field set from empty (first triage), or cleared to empty, is not a hop. A same-value or case/whitespace-only change is not a hop. Tests: Task 3.
3. **Bouncing continues after the intercept:**
   - After Dismiss: no second intercept.
   - After Accept: a later human move is counted as a re-bounce.
   - The app's own Accept edit (`selfGenerated`) is never a hop.
   - Tests: Task 6, Task 7.
4. **Bad LLM output:** Forge LLM returns non-JSON, empty, or facts whose `sourceId` isn't in the input. Drop the invalid facts; if none remain, use the verbatim brief. Tests: Task 5.
5. **Thin history:** no resolved history for the request type falls back to issue type, then "No history — pick manually". The current team stays eligible and the left teams are excluded. Tests: Task 3.

---

### Task 1: Spike — does an Owning team edit fire a usable changelog?

Throwaway. Answers the spec's riskiest assumption before anything else is built. Do it on branch `bouncebreak`, but don't keep the spike code (Task 2 replaces it).

**Files:**
- Modify: `manifest.yml` (temporary)
- Create: `src/spike.ts`, `src/frontend/field-edit.jsx` (temporary)

- [ ] **Step 1: User step (interactive).** Ask the user to run `! forge login`, then `! forge register`. Register writes the real `app.id` into `manifest.yml`. Keep that `app.id` from here on.
- [ ] **Step 2: Add the temporary modules.**
  - A `jira:customField` with key `owning-team`, `type: string`, name `Owning team`. Its edit resource is a UI Kit `Select` over the four team options, submitted with `view.submit`, plus `isInline: true` and the `issue-view` experience.
  - A `trigger` on `avi:jira:updated:issue` calling `spike.log`.
  - `spike.log` does `console.log(JSON.stringify({ selfGenerated, changelog, atlassianId, customFieldsStatus }))`.
- [ ] **Step 3:** Run `forge deploy && forge install --site <demo-site> --product jira`.
  - Expected: the install succeeds.
  - The demo site must have JSM and Rovo. If the user has none, run `forge site provision` first.
- [ ] **Step 4:** In a JSM ticket, set Owning team to Network, then Desktop, then Network. Run `forge logs -n 50`.
  - **Pass:** each edit logs a `changelog.items[]` entry whose `fieldId` starts with `customfield_`. Its `from` and `to` hold the team strings, null on the first set.
  - **Record:** whether `changelog.id` exists, and the exact `field` and `fieldId` values.
- [ ] **Step 5: Decide.**
  - **On pass:** keep the Forge custom field (`FIELD_MODE = "forge"`).
  - **On fail:** use the fallback (`FIELD_MODE = "select"`). The seed creates a global single-select field `Owning team` via `POST /rest/api/3/field` with the `select` type, and the trigger watches its id.
  - Write the outcome, the observed payload shape and `changelog.id` presence into the "Spike result" section at the bottom of this plan.
- [ ] **Step 6: Commit** only the plan note and the `app.id` change:

```bash
git add manifest.yml docs/superpowers/plans/2026-12-04-bouncebreak-intercept.md
git commit -m "Record Owning team changelog spike result"
```

Discard the other spike files with `git checkout -- src` (and delete the untracked spike files).

### Task 2: Strip Conviction and lay down the BounceBreak skeleton

**Files:**
- Delete:
  - `src/scoring.ts`, `src/scoring.test.ts`
  - `src/twg/` (all)
  - `src/jira/blocker.ts`, `src/actions.ts`
  - `src/resolvers/panel.ts`, `src/frontend/index.jsx`
- Modify:
  - `src/jira/rest.ts`: keep `jsonOrThrow`, `siteOriginFromSelf` and `toAdfParagraph`. Delete the incident, remote-link and Confluence-page, label and Conviction comment functions.
  - `src/types.ts`: replace its contents (see Produces).
  - `src/index.ts`
  - `package.json`
  - `manifest.yml`
  - `README.md` (title and one-paragraph description only)
- Test: `src/bounce/smoke.test.ts`

**Interfaces — Produces (`src/types.ts`):**

```ts
export type Team = string;
export type Hop = { id: string; issueKey: string; from: Team; to: Team; actorAccountId: string | null; at: string };
export type InterceptState = "open" | "prevented" | "prevented-manual" | "dismissed";
export type Evidence = { issueKey: string; team: Team; resolvedAt: string };
export type Proposal = { team: Team | null; keep: boolean; why: string; evidence: Evidence[] };
export type Intercept = {
  issueKey: string; state: InterceptState; proposal: Proposal; createdAt: string;
  decidedAt?: string; routedTo?: Team; briefKind?: "ai" | "verbatim"; rebounces: number;
};
export type HistoryTicket = { issueKey: string; requestType: string | null; issueType: string; finalTeam: Team; resolvedAt: string };
export type CustomerText = { id: string; at: string; text: string; source: "description" | "comment" };
export type Fact = { text: string; sourceId: string; at: string };
export const TEAMS: readonly Team[] = ["Network", "Desktop", "Identity", "Access"];
```

- [ ] **Step 1: Dependencies and test script.**
  - Run `npm i @forge/kvs @forge/llm`.
  - Set `package.json` `"test"` to `node --test --experimental-strip-types "src/**/*.test.ts"`.
- [ ] **Step 2: Manifest skeleton.** Keep the Task 1 `app.id`. Declare only:
  - the `owning-team` field, or nothing in select mode
  - `function` entries for `trigger-handler` → `handlers/trigger.handle`, `panel-resolver` → `index.panelHandler`, `page-resolver` → `index.pageHandler`
  - the `llm` module with key `bouncebreak-llm`, `model: [claude]`
  - `app.rovo`: `tag: bounce`, `description: Catches JSM tickets bouncing between teams and routes them with a no-re-ask brief`, `keywords: [jsm, sla, handoff]`
  - scopes `read:jira-work`, `write:jira-work`, `read:jira-user`, `manage:jira-configuration`, `storage:app`, `read:servicedesk-request`, `write:servicedesk-request`, `read:confluence-content.summary`, `write:confluence-content`, `read:confluence-space.summary`

  Later tasks add their own modules.
- [ ] **Step 3:** Write `src/bounce/smoke.test.ts`, asserting that `TEAMS` deep-equals `["Network","Desktop","Identity","Access"]`.
- [ ] **Step 4:** Run `npm run build && npm test && forge lint`.
  - Expected: tsc is clean, 1 test passes, and lint reports no errors. Warnings for modules that aren't wired yet are fine.
- [ ] **Step 5: Commit** with the message `Replace Conviction scaffold with BounceBreak skeleton`.

### Task 3: Hop detection and owner proposal (pure)

**Files:**
- Create: `src/bounce/hops.ts`, `src/bounce/proposal.ts`
- Test: `src/bounce/hops.test.ts`, `src/bounce/proposal.test.ts`

**Interfaces — Produces:**
- `extractHop(event: { changelog?: { id?: string; items?: Array<{ fieldId: string; from: string | null; to: string | null }> }; issue: { id: string; key: string; fields: { updated?: string } }; atlassianId?: string; selfGenerated?: boolean }, fieldId: string): Hop | null`
- `hopId(issueId: string, at: string, from: string, to: string, changelogId?: string): string`. Returns `changelogId` when present, otherwise `${issueId}:${at}:${from}>${to}`.
- `normalizeTeam(raw: string | null): Team | null`. Trims the value and matches `TEAMS` case-insensitively. Anything else returns `null`.
- `proposeOwner(input: { history: HistoryTicket[]; requestType: string | null; issueType: string; hops: Hop[]; currentTeam: Team; now: Date }): Proposal`

Proposal algorithm (the spec fixes the rules; the weight is this plan's call):

```ts
// candidates = history filtered by same requestType (non-null match); if empty → same issueType; if empty → {team:null, keep:false, why:"No history — pick manually", evidence:[]}
// left = set of hop.from values for this ticket, minus currentTeam
// score(team) = Σ over its tickets of 1 / (1 + ageDays/30)   // recency weight
// pick max score among teams not in `left`; if all are in `left`, pick max over all
// keep = picked === currentTeam
// why = `${picked} resolved ${n} of last ${m} "${requestType ?? issueType}"`  (n = picked count, m = candidates.length, last ≤10 by resolvedAt)
// evidence = picked team's tickets, newest first, max 5
```

- [ ] **Step 1: Write the failing tests.**
  - `hops.test.ts`:
    - `extractHop` returns a `Hop` for `from:"Network", to:"Desktop"`, with `actorAccountId` from `atlassianId`.
    - It returns `null` when `from` is null (first set), `to` is null (cleared), `from:"network ", to:"Network"` (same team), `selfGenerated: true`, or the item's `fieldId` doesn't match.
    - `hopId` uses `changelog.id` when it is given, and the composite form otherwise.
  - `proposal.test.ts`, each case built from a `HistoryTicket[]` fixture:
    - Identity wins with 4 of 5 "VPN access" → `{ team: "Identity", keep: false }`, and `why` equals `Identity resolved 4 of last 5 "VPN access"`.
    - A newer ticket outweighs an older one when the counts tie.
    - A team the ticket has left is excluded (chain Network→Desktop with history favouring Network → the proposal is not Network).
    - The current team favoured → `keep: true`.
    - No request-type matches → falls back to issue type.
    - Empty history → `team: null` and `why` equals `No history — pick manually`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL (modules missing).
- [ ] **Step 3:** Implement both files to the signatures above.
- [ ] **Step 4:** Run `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** with the message `Add hop detection and owner proposal`.

### Task 4: Records store on KVS

**Files:**
- Create: `src/store/records.ts`
- Test: `src/store/records.test.ts`

**Interfaces:**
- Consumes: `Hop` and `Intercept` from `src/types.ts`.
- Produces: `type Kv = { get<T>(k: string): Promise<T | undefined>; set(k: string, v: unknown): Promise<void>; listByPrefix<T>(p: string): Promise<Array<{ key: string; value: T }>> }`
- Produces: `kvsAdapter(): Kv`. It wraps `@forge/kvs`, and `listByPrefix` pages with `WhereConditions.beginsWith` plus a cursor.
- Produces: `createStore(kv: Kv)`, which returns:
  - `appendHop(h: Hop): Promise<boolean>`. Returns false if the id was already stored.
  - `getHops(issueKey): Promise<Hop[]>`, sorted by `at`.
  - `createInterceptIfAbsent(i: Intercept): Promise<boolean>`
  - `getIntercept(issueKey): Promise<Intercept | undefined>`
  - `saveIntercept(i: Intercept): Promise<void>`
  - `listIntercepts(): Promise<Intercept[]>`
  - `listAllHops(): Promise<Hop[]>`
  - `getConfig(): Promise<{ fieldId?: string; fieldMode?: "forge" | "select"; projectKey?: string }>`
  - `setConfig(c): Promise<void>`

Keys: `hop:{issueKey}:{hop.id}`, `int:{issueKey}`, `config`. Range filtering happens in memory; demo volume is under 200 records.

- [ ] **Step 1: Write the failing tests** against an in-memory `Kv` fake:
  - `appendHop` twice with the same id → second call returns false and `getHops` has length 1.
  - `createInterceptIfAbsent` twice → `true`, then `false`.
  - `getHops` comes back sorted by `at`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add KVS-backed bounce records store`.

### Task 5: "Already answered" brief (pure + LLM wrapper)

**Files:**
- Create: `src/bounce/brief.ts`, `src/bounce/llm.ts`
- Test: `src/bounce/brief.test.ts`

**Interfaces — Produces:**
- `customerInput(issue: { description: string | null; created: string }, comments: Array<{ id: string; created: string; public: boolean; authorAccountId: string; text: string }>, appAccountId: string | null): CustomerText[]`
  - Returns the description (id `description`) plus the public comments not written by the app, newest first.
- `parseFacts(raw: string, input: CustomerText[]): Fact[]`
  - Expects a JSON array of `{text, sourceId}`.
  - Drops facts whose `sourceId` isn't in the input.
  - Returns at most 6 facts, with `at` copied from the source.
  - Returns `[]` on any parse error.
- `verbatimFacts(input: CustomerText[]): Fact[]`. Returns at most 6 facts, text truncated to 200 characters.
- `briefAdf(args: { hops: Hop[]; routedTo: Team; facts: Fact[]; kind: "ai" | "verbatim"; proposalWhy: string }): object`
  - Builds an ADF doc with the heading `BounceBreak handoff brief`, a line for the hop chain, a line for `Routed to {team} — {why}`, and a heading `Customer already answered (don't re-ask)` (`AI-extracted`) or `Customer said (verbatim)`, followed by one paragraph per fact as `{text} ({source} {HH:mm})`.
- `extractFacts(input: CustomerText[], deps: { chat: typeof import("@forge/llm").chat; timeoutMs: number }): Promise<{ facts: Fact[]; kind: "ai" | "verbatim" }>`, in `llm.ts`.
  - Sends one `chat` call that asks for a JSON array only.
  - Races it against `timeoutMs`.
  - Calls `parseFacts`, and falls back to `verbatimFacts` when the call throws, times out, or yields `[]`.

- [ ] **Step 1: Write the failing tests.**
  - `customerInput` excludes private comments and the app's own comments.
  - `parseFacts`:
    - `'not json'` → `[]`
    - a fact with an unknown `sourceId` → dropped
    - 8 valid facts → 6
  - `extractFacts`:
    - a fake `chat` that throws → `kind: "verbatim"`
    - a fake that never resolves with `timeoutMs: 20` → `kind: "verbatim"`
    - a fake returning valid JSON → `kind: "ai"`
  - `briefAdf` with kind `verbatim` contains the text `Customer said (verbatim)`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement. The model id and prompt wording are the builder's call. Read the assistant text from `response.choices[0].message.content`.
- [ ] **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add customer-facts brief with verbatim fallback`.

### Task 6: Trigger — record hops, create the intercept at hop #2

**Files:**
- Create: `src/handlers/trigger.ts`, `src/jira/service.ts` (Jira I/O used by the handlers)
- Modify: `manifest.yml` (add the `trigger` module: key `hop-trigger`, `events: [avi:jira:updated:issue]`, `function: trigger-handler`)
- Test: `src/handlers/trigger.test.ts`

**Interfaces:**
- Consumes: `extractHop`, `proposeOwner` (Task 3), `createStore` (Task 4).
- Produces, in `src/jira/service.ts`. All calls use `api.asApp()`, because a trigger has no user.
  - `getIssueContext(issueKey): Promise<{ requestType: string | null; issueType: string; projectKey: string; resolved: boolean; currentTeam: Team | null; description: string | null; created: string }>`
    - `requestType` comes from `/rest/servicedeskapi/request/{key}` → `requestType.name`, or null for issues that aren't requests.
  - `searchHistory(projectKey, fieldId): Promise<HistoryTicket[]>`
    - JQL: `project = "{key}" AND resolution IS NOT EMPTY AND "{fieldId}" IS NOT EMPTY ORDER BY resolutiondate DESC`, max 50, via `/rest/api/3/search/jql`.
  - `findOwningTeamFieldId(): Promise<string | null>`
    - Calls `GET /rest/api/3/field`. In forge mode it matches `schema.custom` ending in `/static/owning-team`; in select mode it matches name `Owning team`.
    - The result is cached into store config.
- Produces: `handleIssueUpdated(event, deps: { store; jira: typeof service; now: () => Date }): Promise<"ignored" | "hop" | "intercept" | "rebounce">`
- Produces: `handle = (event) => handleIssueUpdated(event, realDeps)`

Logic, in order:
1. Resolve `fieldId` from config, or call `findOwningTeamFieldId` and store it.
2. Run `extractHop`. If it returns null → `ignored`.
3. Run `appendHop`. If it returns false → `ignored` (duplicate delivery).
4. Look up the intercept:
   - If one exists and its state is `prevented` or `prevented-manual` → increment `rebounces`, save → `rebounce`.
   - If one exists in any other state → `hop`.
5. If `getHops().length >= 2` and the issue is unresolved → build the proposal from `searchHistory` and `getIssueContext`, then `createInterceptIfAbsent` with state `open` and `rebounces: 0` → `intercept`.
6. Otherwise → `hop`.

- [ ] **Step 1: Write the failing tests** with a fake store and a fake Jira:
  - The first hop returns `hop`.
  - The second hop returns `intercept`, and the stored intercept has `state: "open"`.
  - The same event delivered twice returns `ignored` the second time, with one intercept.
  - A third hop after a dismissed intercept returns `hop`, and no new intercept is created.
  - A hop after a `prevented` intercept returns `rebounce`, with `rebounces: 1`.
  - A resolved issue at hop 2 → no intercept.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement `trigger.ts` and `service.ts`.
- [ ] **Step 4:** Run `npm test && npm run build`. Expected: PASS, and tsc is clean.
- [ ] **Step 5: Commit** with the message `Record hops and create intercepts from issue updates`.

### Task 7: Intercept card — panel resolver and UI

**Files:**
- Create: `src/handlers/panel.ts`, `src/frontend/panel.jsx`
- Modify:
  - `src/jira/service.ts`: add `setOwningTeam`, `getComments`, `postInternalComment`
  - `src/index.ts`: export `panelHandler`
  - `manifest.yml`: add `jira:issuePanel` key `bouncebreak-panel`, title `BounceBreak`, resource `panel` → `src/frontend/panel.jsx`, resolver `panel-resolver`
- Test: `src/handlers/panel.test.ts`

**Interfaces:**
- Consumes: the store (Task 4), `customerInput`, `extractFacts` and `briefAdf` (Task 5), and `getIssueContext` (Task 6).
- Produces, in `service.ts`:
  - `setOwningTeam(issueKey, fieldId, team)`
    - Forge mode: `PUT /rest/api/3/app/field/{fieldId}/value` with `{ updates: [{ issueIds: [id], value: team }] }`.
    - Select mode: `PUT /rest/api/3/issue/{key}` with `{ fields: { [fieldId]: { value: team } } }`.
  - `getComments(issueKey): Promise<Array<{ id: string; created: string; public: boolean; authorAccountId: string; text: string }>>`
    - Calls `/rest/servicedeskapi/request/{key}/comment`, which gives `public` per comment.
    - Plain-text body. This is the shape `customerInput` consumes.
  - The app's own account id for `customerInput` comes from `GET /rest/api/3/myself` called `asApp`, cached in config.
  - `postInternalComment(issueKey, adf)`
    - Calls `POST /rest/api/3/issue/{key}/comment` with `properties: [{ key: "sd.public.comment", value: { internal: true } }]`.
- Produces: `getPanelState(issueKey, deps): Promise<{ hops: Hop[]; intercept: Intercept | null; teams: readonly Team[] }>`
- Produces: `decide(issueKey, action: { kind: "accept" } | { kind: "pick"; team: Team } | { kind: "dismiss" }, deps): Promise<Intercept>`
  - Accept or pick, in order:
    1. `extractFacts`, with `timeoutMs: 10000`.
    2. Unless `keep` is set and the kind is `accept`, run `setOwningTeam`.
    3. `postInternalComment(briefAdf(...))`.
    4. Save the intercept with state `prevented` (accept) or `prevented-manual` (pick), plus `routedTo`, `briefKind` and `decidedAt`.
  - Dismiss: save state `dismissed` with `decidedAt`. Nothing is posted.
  - Deciding on an intercept that isn't `open` throws `Already decided`.

UI states (UI Kit, copy fixed by the spec):
- **Fewer than 2 hops:** a quiet `Hop history` list, or `No bounces yet`.
- **Open intercept:**
  - A `SectionMessage` with appearance `warning` and title `Bounced {n}× in {duration}`.
  - The chain `A → B → C`.
  - `Proposed owner: {team}` with the `why` line, or `Keep with {team}` when `keep` is set.
  - An expandable evidence list of issue keys.
  - Buttons `Accept & route` (or `Accept & keep`), a `Pick another` select, and `Dismiss`.
  - `No history — pick manually` hides Accept.
- **Decided:** `Routed to {team}` / `Dismissed`, the brief kind, and the re-bounce count.
- **Banner:** `Brief used verbatim quotes (AI unavailable)` when `briefKind === "verbatim"`.

- [ ] **Step 1: Write the failing tests** for `decide` with fakes:
  - Accept calls `setOwningTeam` with the proposed team, posts one comment, and leaves state `prevented`.
  - Accept with `keep: true` does not call `setOwningTeam`.
  - Pick routes to the picked team, with state `prevented-manual`.
  - Dismiss posts nothing.
  - A second decide throws `Already decided`.
  - An LLM failure still posts the brief, with `briefKind: "verbatim"`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement the resolver (`getPanelState`, `decide`) and `panel.jsx`.
- [ ] **Step 4:** Run `npm test && npm run build && forge lint`. Expected: PASS and clean.
- [ ] **Step 5: Commit** with the message `Add intercept card with accept, pick and dismiss`.

### Task 8: Owning team field edit UI (forge mode only)

Skip this task if Task 1 chose select mode.

**Files:**
- Create: `src/frontend/field-edit.jsx`, `src/frontend/field-view.jsx`
- Modify: `manifest.yml` (`jira:customField` key `owning-team`, `type: string`, name `Owning team`; view resource `field-view`; edit resource `field-edit`, `render: native`, `isInline: true`, `experience: [issue-view, issue-create]`)

- [ ] **Step 1:** Implement the edit as a `CustomFieldEdit` wrapping a `Select` over `TEAMS`, submitted with `view.submit`. The view renders the value as plain text, or `—` when empty.
- [ ] **Step 2:** Run `npm run build && forge lint && forge deploy`. On the demo site, open a JSM ticket and set the field. Expected: the value persists, and `forge logs` shows the trigger returning `hop` on the second change.
- [ ] **Step 3: Commit** with the message `Add Owning team field UI`.

### Task 9: Seed

**Files:**
- Create: `src/seed/plan.ts`, `src/seed/run.ts`
- Modify: `src/jira/service.ts` (seed I/O helpers)
- Test: `src/seed/plan.test.ts`

**Interfaces — Produces:**
- `seedPlan(): { requestTypes: string[]; resolved: Array<{ summary: string; requestType: string; finalTeam: Team; description: string }>; open: Array<{ summary: string; requestType: string; description: string; comments: string[] }> }`. Fixed content:
  - Request types: `VPN access`, `Laptop setup`, `Account unlock`.
  - 12 resolved tickets:
    - VPN access → Identity ×4, Network ×1
    - Laptop setup → Desktop ×3, Access ×1
    - Account unlock → Access ×3
  - 3 open tickets, one per request type.
    - Each has a customer-style description and 2–3 customer comments with concrete facts (OS version, error code, location).
    - Example for VPN: description `Can't connect to VPN from home since this morning.`, then comments `I'm on macOS 15.1.` and `The error says AUTH_TIMEOUT after about 30 seconds.`
  - Every summary is prefixed `[Demo] `.
- `runSeed(projectKey, deps): Promise<{ created: number; reused: number; warnings: string[] }>`. Steps:
  1. Check that the user is an admin (`GET /rest/api/3/mypermissions?permissions=ADMINISTER_PROJECTS`, run `asUser`). If not → throw `Project admin required to seed`.
  2. Ensure the field exists (select mode: create it) and its options (select mode: `/rest/api/3/field/{id}/context/{ctx}/option`). Store `fieldId`, `fieldMode` and `projectKey` in config.
  3. Add the field to every screen used by the project:
     - Find the screens via `/rest/api/3/issuetypescreenscheme/project?projectId=` → mappings → screen scheme → screens.
     - Call `POST /rest/api/3/screens/{id}/tabs/{tabId}/fields`.
     - Skip screens that already have the field.
  4. Ensure the request types: look them up by name in `/rest/servicedeskapi/servicedesk/{id}/requesttype`, and create missing ones via `POST` on the same path.
     - If the API refuses, add the warning `Request types not created — seed uses issue type history` and continue.
  5. Ensure the resolved and open tickets: look up by JQL `labels = bouncebreak-seed AND summary ~ "\"{summary}\""` and create missing ones via `POST /rest/servicedeskapi/request` (as the current user).
  6. Set each resolved ticket's final team, then transition it to a done-category status via `/rest/api/3/issue/{key}/transitions`.
  7. Post the open tickets' customer comments as public comments.
  8. Add the label `bouncebreak-seed` to everything created.
  9. Never touch the Owning team of open tickets.

- [ ] **Step 1: Write the failing tests** on `seedPlan`:
  - 12 resolved and 3 open tickets.
  - The VPN access final teams count Identity 4 and Network 1.
  - Every summary starts with `[Demo] `.
  - No open ticket has a team.
  - Every open ticket has at least 2 comments.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement `plan.ts`, then `run.ts` with injected Jira deps.
- [ ] **Step 4:** Run `npm test && npm run build`. Expected: PASS.
- [ ] **Step 5: Manual check:** run the seed twice on the demo site (via Task 10's button). Expected: the second run reports `created: 0`.
- [ ] **Step 6: Commit** with the message `Add idempotent demo seed`.

### Task 10: Stats and the manager page

**Files:**
- Create: `src/bounce/stats.ts`, `src/handlers/page.ts`, `src/frontend/page.jsx`
- Modify:
  - `src/index.ts` (export `pageHandler`)
  - `manifest.yml` (`jira:projectPage` key `bouncebreak-page`, title `BounceBreak`, resource `page`, resolver `page-resolver`)
- Test: `src/bounce/stats.test.ts`

**Interfaces — Produces:**
- `computeStats(intercepts: Intercept[], hops: Hop[], range: { from: Date; to: Date }): { caught: number; prevented: number; dismissed: number; rebounced: number; worstPair: { a: Team; b: Team; count: number; issueKeys: string[] } | null; open: string[] }`
  - Pairs are unordered: Network↔Desktop counts both directions together.
  - `prevented` covers `prevented` plus `prevented-manual`.
  - Range filtering uses `createdAt` for intercepts and `at` for hops.
- `idleMinutes(hops: Hop[]): number[]`. Returns the minutes between consecutive hops.
- Page resolver: `getDashboard()` → `computeStats` for the last 30 days, plus `{ llmOk: boolean }` from the last brief kind. `runSeed()` calls `runSeed(context.extension.project.key)`.

- [ ] **Step 1: Write the failing tests:**
  - Two intercepts (one prevented, one dismissed), plus hops Network→Desktop, Desktop→Network, Network→Desktop on another issue → `worstPair` is `{a:"Desktop", b:"Network", count:3}`, with both issue keys.
  - `rebounced` counts intercepts with `rebounces > 0`.
  - Records outside the range are excluded.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement `stats.ts`, `page.ts` and `page.jsx`.
  - The page shows four number tiles (Caught, Prevented, Dismissed, Re-bounced).
  - Then `Worst pair: {a} ↔ {b} ({count})` with the issue keys, and a list of open intercepts.
  - Then a `Seed demo` button showing the `runSeed` result and warnings, and the `AI unavailable` banner when relevant.
- [ ] **Step 4:** Run `npm test && npm run build && forge lint`. Expected: PASS and clean.
- [ ] **Step 5: Commit** with the message `Add stats and manager page with seed button`.

### Task 11: Bounce Desk Rovo agent

**Files:**
- Create: `src/handlers/actions.ts`, `src/bounce/exception-brief.ts`
- Modify:
  - `manifest.yml`: the `rovo:agent` and `action` modules, `function` entries, and `rovo:mcp` removed. That makes Best Agents the only bonus.
  - `src/jira/service.ts`: add `createConfluencePage` and `findSpaceId`.
- Test: `src/bounce/exception-brief.test.ts`

**Interfaces — Produces:**
- Actions, each returning a string the agent reads. Every line that contains a number includes the issue keys behind it.
  - `listBounces({ days?: number })`: default 7. One line per intercept, `{KEY}: {chain} — {state}`, or `No bounces in the last {days} days.`
  - `teamPairStats({ days?: number })`: default 30. Uses `computeStats` and renders `worstPair` with its keys.
  - `getIntercept({ issueKey: string })`: renders the chain, the proposal and why, the state, and the evidence keys.
  - `createExceptionBrief({ days?: number; spaceKey?: string; issueKey?: string })`: `actionVerb: CREATE`.
    - If `spaceKey` is given and the space resolves, create a Confluence page titled `BounceBreak SLA exception brief — {YYYY-MM-DD}`.
    - Otherwise, if `issueKey` is given, post it as an internal comment.
    - Otherwise return `Need a Confluence space key or an issue key to post the brief.`
    - Returns the URL or comment id.
- `exceptionBriefMarkdown(stats, intercepts, hops, days): string`. Sections:
  - `## Summary`, with counts and each count's keys.
  - `## Handoff chains`: one line per intercept, chain plus idle minutes.
  - `## Worst team pair`
  - `## Prevented vs dismissed`
  - No section without a key, unless it says `None`.
- Agent: key `bounce-desk`, name `Bounce Desk`.
  - Conversation starters, exactly:
    - `Which tickets bounced this week?`
    - `Which team pair bounces most?`
    - `Draft the monthly SLA exception brief.`
  - Prompt rules:
    - Use only action output.
    - Cite issue keys for every number.
    - Say "No data" plainly.
    - Never invent tickets.
    - Call `create-exception-brief` only after the user confirms where to post.

- [ ] **Step 1: Write the failing tests** on `exceptionBriefMarkdown`:
  - With one prevented and one dismissed intercept, the output contains both issue keys under `## Prevented vs dismissed`.
  - Empty input → every section reads `None`, and the output contains no digits other than zeros in the counts.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement the actions, the brief builder and the manifest entries.
- [ ] **Step 4:** Run `npm test && npm run build && forge lint && forge deploy`. In Rovo chat on the demo site, ask the three starters. Expected: the answers cite real seeded or bounced keys.
- [ ] **Step 5: Commit** with the message `Add Bounce Desk Rovo agent and exception brief`.

### Task 12: End-to-end on a clean site and submission prep

**Files:**
- Modify: `README.md` (install steps, the demo script from the spec, the judge prerequisites: a JSM project, an admin user, Rovo on the site)

- [ ] **Step 1:** Run `forge deploy -e production`. Install on a **second, clean** demo site through the production install link.
- [ ] **Step 2:** Run the spec's demo script exactly:
  1. Seed.
  2. Change one open ticket's Owning team twice.
  3. The card appears; click Accept.
  4. Check the internal comment.
  5. Ask Bounce Desk for the exception brief, which cites that ticket.
  6. Check the page numbers.

  Expected: every step works. Time it; the target is under 3:30.
- [ ] **Step 3:** Run `npm test && npm run build && forge lint`. Expected: all clean.
- [ ] **Step 4: Commit** with the message `Document install and demo for judges`.

---

## Spike result

**PASS — `FIELD_MODE = "forge"`.** Run on 2026-12-04, site bouncebreakdemo.atlassian.net, project HD (JSM, company-managed), ticket HD-1. Three UI edits through the Forge field editor: Network, then Desktop, then Network.

- The Forge field was created as `customfield_10045`, with `schema.custom = ari:cloud:ecosystem::extension/79a3ad43-…/d7dd203e-…/static/owning-team`. It shows a `DEV` badge in the development environment. The admin Fields page lagged; `/rest/api/3/field/search?query=` found it at once.
- Each edit fired `avi:jira:updated:issue` once with `selfGenerated: false` and `changelog.id` present (`10001`, `10002`, `10003`).
- Item shape in the **trigger payload**: `{ field: "Owning team", fieldtype: "custom", fieldId: "customfield_10045", from?, to }`.
  - There are **no `fromString`/`toString`** keys.
  - On the first set, **`from` is omitted**, not null.
  - In the REST changelog, `from`/`fromString` and `to`/`toString` all hold the team string.
- `customFieldsStatus: "INCLUDED"`. `customFields.customfield_10010` (JSM request type) carries `requestType.name` (`"Get IT help"`).
- Defect found: `extractHop` crashed (`TypeError: Cannot read properties of undefined (reading 'trim')` in `normalizeTeam`) when `from` was absent. Every hop on the live site failed until this was fixed.
- To show on issues, the field must be on the project's view/edit screens. The seed does this. For the spike it was added to HD screens 10007, 10009 and 10011 by REST.
