# BounceBreak — Intercept Design

Date: 2026-12-04
Competition: Atlassian Codegeist 2026. Deadline Dec 22, 2026, 12:00 PM PT.
Repo: `~/Codegeist 2026` (replaces the Conviction scaffold on `main`; git history keeps it).

## Intent and why

The goal is to win Codegeist 2026. The target is a main-category placing plus the Best Agents bonus.

Service desks report "95% of SLAs met", yet managers get escalations over the few tickets that bounced between teams before they breached. Existing tools only report on bounces after the fact: Stuck Issues Guard flags ping-pong risk, the Report Builder bouncing report counts it, and native Rovo Summarize recaps the ticket. None of them **step in at the moment a ticket bounces**.

BounceBreak acts when a JSM ticket changes owning team for the second time:

1. It proposes the right team, with checkable evidence.
2. When a human accepts, it routes the ticket and posts a brief that tells the receiving team what the customer already answered.
3. It counts bounces prevented.

A Rovo agent, Bounce Desk, gives the service manager answers that cite issue keys, plus a monthly SLA exception brief.

## Goals

- Detect bounce #2 within seconds of the field change. Hop #1 → #2 is the intercept point.
- Show an intercept card in the issue panel: the hop chain, the proposed owner with a "why" line, an "already answered" list, and Accept / Pick another / Dismiss.
- Accept routes the ticket, posts an internal brief comment, and records a prevented bounce.
- A Bounce Desk Rovo agent answers questions about bounces and drafts an SLA exception brief, citing issue keys only.
- A manager project page shows bounces caught, prevented and dismissed, plus the worst team pair.
- A one-click seed makes the whole demo work on an empty judge site with one user, in about 3 minutes.

## Non-goals

- Blocking or validating reassignments. Jira cannot block a field edit, and a workflow validator risks locking a judge's site.
- Auto-routing without human confirmation.
- Atlassian Teams or Teamwork Graph team data. `atlassianUserInTeams` has a reported 403 bug.
- Bouncing between people inside one team.
- Marketplace publishing.
- An ML or LLM-based owner recommendation.

## Anti-goals (failure even if it works)

- The demo looks fake. Hops must be real field edits by a real user, at real times.
- The agent states numbers with no cited issue key.
- Any judge-site action runs without the user clicking or confirming. The seed is an explicit button.
- A Teamwork Graph or Forge LLM outage produces a confident wrong answer. Degrade visibly instead.

## Constraints

- Forge only, UI Kit (native render), TypeScript, runtime `nodejs22.x` as in the current scaffold.
- Forge resolver limit is 25 s. Rovo action limit is about 55 s.
- Judges use Atlassian demo sites that include Rovo, and Forge LLM works there (Atlassian staff, community forum, Nov 11 2026). A judge site may have one user and no JSM data.
- `rovo:agent`, the `action` module and `app.rovo` already work in the scaffold manifest. Keep `app.rovo`.
- No agent assignment in JSM projects (ROVO-801). The agent lives in Rovo chat, not as an assignee.
- Submission: a public YouTube video under 5 min (aim for under 3:30), plus an install link that works on any site.

## Approaches considered

- **A. Event-driven (chosen).**
  - A Forge `trigger` on `avi:jira:updated:issue` reads the changelog and appends hop records to Forge Storage.
  - The panel, the project page and the agent all read the same records.
  - Chosen because the card is ready immediately, the metrics are accurate, and agent queries stay fast.
- **B. Compute on view.**
  - The panel and agent read changelogs on demand.
  - Rejected: Accept, Dismiss and prevented counts need storage anyway, and scanning issues per agent question risks the 25 s limit.
- **C. Jira Automation detects.**
  - Rejected: the judge would have to configure automation by hand, which breaks the one-click demo.

## Decided design

### Team model

- The app ships its own **"Owning team"** field as a Forge custom field (`jira:customField`). Values are team names.
- The seed creates the options: Network, Desktop, Identity, Access.
- A **hop** is a change of this field's value, from one non-empty value to a different non-empty value.
- Bounce count is the number of hops on an open ticket. Hop #2 triggers the intercept.
- **Riskiest assumption (test first, within the first 2 hours):** edits to a Forge custom field fire `avi:jira:updated:issue` with a changelog entry, and that entry can be told apart from other edits.
  - **Fallback:** the seed creates a plain single-select custom field via REST and the trigger watches that field id.

### Detection (trigger)

- The trigger handles `avi:jira:updated:issue` and filters changelog items for the Owning team field.
- It appends a hop record `{issueKey, from, to, actorAccountId, at, changelogId}` keyed by `changelogId`. Retries are idempotent.
- On hop #2, if the ticket isn't already intercepted, it creates an intercept record `{issueKey, state: open, proposedTeam, evidence[], createdAt}`.
- Hops after the intercept are still recorded. A hop after Accept counts as a "re-bounce" and shows on the manager page.

### Owner proposal (deterministic)

- Look at past resolved tickets with the same request type. If none exist, fall back to the same issue type.
- Pick the final Owning team on those tickets with the most resolutions, weighting recent ones higher.
- The "why" line states its counts: "Identity resolved 4 of the last 5 'VPN access' tickets", with the cited issue keys available on expand.
- Exclude teams the ticket has *left* (earlier teams in the chain), unless every candidate is in that set. The current team stays eligible. *(Builder-check call.)*
- **If the proposed team is the current team**, the card says "Keep with Identity — resolved 4 of last 5". Accept then posts the brief without rerouting and still counts as `prevented`, because stopping the third move is the point.
- With no history, say "No history — pick manually". Never guess.

### "Already answered" brief

- Input: the ticket description plus its public (customer-visible) comments, excluding BounceBreak's own comments. *(Builder-check call: on a one-user site there are no separate customer accounts. The seed writes the customer's words into the description and public comments, and never creates portal customers or sends invites.)*
- **Forge LLM** extracts up to 6 facts the customer already gave, each tied to its source comment and time.
- If Forge LLM fails or times out, quote the customer's comments verbatim, latest first, under a "Customer said (verbatim)" heading.
- Label the brief "AI-extracted" or "verbatim" accordingly.

### Intercept card (issue panel, UI Kit)

```
⚠ Bounced 2× in 47 min   Network → Desktop → Network
Proposed owner: Identity  — resolved 4 of last 5 "VPN access"
[ Accept & route ]  [ Pick another ▾ ]  [ Dismiss ]
Customer already answered (don't re-ask):
  • OS: macOS 15            (comment 09:12)
  • Error: "AUTH_TIMEOUT"   (comment 09:14)
```

- **Accept:**
  1. Set Owning team to the proposed team.
  2. Post an **internal** comment containing the brief and the hop chain.
  3. Mark the intercept `prevented`.
- **Pick another:** same as Accept, but with the chosen team. Recorded as `prevented-manual`.
- **Dismiss:** mark the intercept `dismissed` (a false positive). It counts against precision on the manager page.
- With fewer than 2 hops, the panel shows a quiet hop history only.

### Bounce Desk (rovo:agent), the Best Agents bonus

- **Persona:** the service desk manager.
- **Conversation starters:**
  - "Which tickets bounced this week?"
  - "Which team pair bounces most?"
  - "Draft the monthly SLA exception brief."
- **Read actions** (`action` modules, no confirmation needed):
  - `list-bounces(range)`
  - `team-pair-stats(range)`
  - `get-intercept(issueKey)`
  - All read from Forge Storage records.
- **Write action** `create-exception-brief` (`actionVerb: CREATE`; Rovo confirms first):
  - Posts the brief as a Confluence page when Confluence is installed, otherwise as a Jira comment on a chosen issue.
  - The brief lists issue keys, hop chains, idle time between hops, and counts of prevented, dismissed and re-bounced tickets.
- **Prompt rules,** reused from the Conviction prompt:
  - Every number has an issue-key citation.
  - "No data" is said plainly.
  - Never invent tickets.

### Manager page (jira:projectPage)

- Shows bounces caught, prevented, dismissed and re-bounced, plus the worst team pair and a list of open intercepts.
- Has the **Seed demo** button, and a banner whenever Forge LLM or Confluence isn't available.

### Seed (one click, explicit)

- Run it in a JSM project the judge picks. It is idempotent: re-running it doesn't duplicate.
- **Site config the seed may change** *(builder-check call; one click requires it, and the button press is the consent)*:
  - Add the Owning team field to the project's view and edit screens.
  - Create the 3 request types if they're missing, otherwise reuse matching ones.
  - Create the global select field only on the fallback path.
  - Scope: `manage:jira-configuration`. The judge must be a site or project admin; the page checks this and says so if not.
  - No undo flow, since it's a demo site. Every object is looked up by name before it's created.
- It creates:
  - The Owning team options.
  - About 12 resolved past tickets across 3 request types, with final teams skewed so the proposal is clear.
  - 3 open tickets with realistic customer comments, each at hop 0.
- The judge does the bouncing. No hops are faked.

### Demo script (target under 3:30)

1. Problem: 95% SLA met, but escalations come from bounced tickets.
2. Seed.
3. Change a ticket's Owning team twice.
4. The intercept card appears; click Accept.
5. Show the internal brief comment and the routing.
6. Ask Bounce Desk for the exception brief; it cites that ticket.
7. Manager page numbers.

## Scope cut order (user-approved)

Cut first to last when time runs short:

1. Confluence page output (post the brief as a Jira comment only)
2. Re-bounce tracking
3. Pick another (keep Accept and Dismiss)
4. Forge LLM extraction (the verbatim fallback alone)
5. Manager page (the agent alone gives the numbers)

**Never cut:** hop detection, the intercept card with Accept, the seed, and Bounce Desk with the exception brief.

Feature freeze is about 3 hours before the deadline, for the video and submission. Team size and hours per day are not yet stated.

## Reuse from the Conviction scaffold

- Keep:
  - `manifest.yml` structure and `app.rovo`.
  - `src/jira/rest.ts` (comments, issue reads).
  - The resolver/panel pattern in `src/resolvers/` and `src/index.ts`.
  - The citation rules in the agent prompt.
- Drop:
  - `src/scoring.ts` and `src/twg/*` (no Teamwork Graph dependency).
  - The PR and incident signals.
  - The TWG graph scopes.

## Left to the builder

- Exact Forge Storage layout (KVS keys vs custom entities) and the queries behind the agent's range filters.
- Recency weighting formula.
- Forge LLM model choice and prompt wording.
- UI Kit component choices and copy.
- Internal-comment API details for JSM (`jsdPublic: false` / service desk comment endpoint).
- Test layout. Pure logic (hop detection, proposal, idle time) gets unit tests in the existing `node --test` style.

## Open (needs the user, not the builder)

- The rules page hasn't been read in a browser. Confirm which category JSM apps fall under, the prize cap, and whether unlisted video is allowed.
