# Conviction — Ship Gate

Forge app for Codegeist 2026. Opens as a Jira issue panel and turns Teamwork Graph (plus Jira/Confluence reads) into a **Red / Amber / Green** ship decision. A Rovo agent can post a cited blocker comment.

## Run (Day 1 tonight)

You already have Node 24. Forge CLI is not installed until you run the first command.

```bash
npm install -g @forge/cli
cd "/Users/sujeethreddythatiparthi/Codegeist 2026"
npm install
npm run build
npm test
forge settings set usage-analytics false
forge login
forge register
# replaces the placeholder app id in manifest.yml
forge lint
forge deploy
forge install --demo-site
# or: forge site provision   then   forge install
```

Leave `app.id` as `ari:cloud:ecosystem::app/YOUR-APP-ID` until `forge register` succeeds. Do not invent an id.

After install: open any Jira work item → Apps → **Conviction — Ship Gate**.

## Seed checklist (later demo, not hardcoded in scoring)

Create these on the demo site; scoring uses live signals on **any** issue key.

1. Project `PAY` (or rename; keep two work items).
2. **PAY-441** (Red path): In Progress story. Link an open GitHub/Bitbucket PR. Create a JSM **Incident** in the same project and leave it unresolved. Link a Confluence page titled like `ADR-12 Payments cutover` whose body says **do not ship**.
3. **PAY-442** (Green path): Done story. Link a **merged** PR. No open incidents. Link an ADR page with no contradicting language.
4. Connect the GitHub/Bitbucket connector so `jiraWorkItemLinkedExternalPullRequests` can return rows.

## API notes (spec vs current Forge docs, Dec 2026)

- **Rovo actions** are top-level `action:`, not `rovo:action`.
- **`app.rovo`** is `tag` (≤8) / `description` (≤100) / `keywords` (combined ≤50), not `name`. Included because `rovo:mcp` is declared (required before 5 Jan 2027).
- **`rovo:agent` has no `human-in-the-loop` or `citations` YAML fields.** Those live in the agent prompt. `actionVerb: CREATE` is the mutating action Rovo confirms.
- **Teamwork Graph** is `api.asUser().requestTeamworkGraph(query, variables, operationName)`, not `requestGraph`. `operationName` must match `[company]_[operation]`.
- **HTTP 200 can still be a GraphQL error** (`DataFetchingException`). The client treats `errors[]` as failure and retries 429/5xx/timeouts (max 2 retries).
- No curated **issue → Confluence page** field in the catalog. Decision drift uses Jira remote links + Confluence REST until a persisted Cypher query is registered (`src/twg/queries.ts`).
- Extra TWG scopes beyond the spec, required by the actual queries: `read:graph:issue-status:jira`, `read:graph:pull-request:external`.
- **UI Kit:** `Badge` is numeric-only; ship color uses `Lozenge`. `SectionMessage`, `DynamicTable`, `Spinner`, `LoadingButton` are valid native components.
- Runtime is `nodejs22.x` as specified. Current hello-world templates recommend `nodejs24.x`; both are supported. Local CLI needs Node 22.23.4+ or 24.x.
- **Jira is required, Confluence optional** (`app.compatibility`) so the Rovo agent can see pages on the same site after you connect Confluence.

## Layout

```
manifest.yml
src/index.ts                 # panelHandler
src/actions.ts               # raiseBlockerHandler
src/frontend/index.jsx       # native UI Kit panel
src/twg/client.ts            # requestTwg + fetchSignalSafely
src/twg/queries.ts           # curated GraphQL
src/twg/signals.ts           # three independent signals
src/scoring.ts               # evaluateShipGate — unavailable never fails the gate; remaining pass → GREEN
src/jira/rest.ts             # issue, comments, labels, remote links
src/jira/blocker.ts
src/resolvers/panel.ts
```
