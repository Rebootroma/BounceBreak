# BounceBreak

BounceBreak watches the Owning team field in Jira Service Management. When an open ticket changes teams twice, it shows the handoff chain and flags a return to a previous team. Agents can review similar resolved tickets, choose an owner and leave an internal brief with the details the customer already shared.

BounceBreak currently tracks its own Owning team field. It does not monitor Jira's native Team field or change the assignee. Bounce Desk is the Rovo agent managers use to investigate handoffs.

Built for Atlassian Codegeist 2026.

## Install

You need:

- A Jira site with a Jira Service Management (company-managed) service project. The seed is tested on the "IT service management" and "Basic IT service management" JSM templates. Other templates may need manual history (their workflows can lack a direct resolve transition).
- Project admin rights on that project. The person who clicks Seed must be a project admin.
- Rovo enabled on the site. The Bounce Desk agent needs it.

Install link: [Install BounceBreak on Jira](https://developer.atlassian.com/console/install/79a3ad43-7630-40eb-aa59-42ab3a8bd6c2?signature=AYABeIcvfkuez5zm4MS8rAlwy64AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBe9wouKVW72ouVI0MC5x0yAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJ882TdJlEmsE6MeTgIBEIA7IKUJxWrPgDfO6U5A%2FwTm3b84%2FEm2DDGXRhMkGvups5JU%2FKjyF1G3iNxn70bj7SPYsvP6JvtdBG4qd7MAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGD1grqZLjT7%2FijZA4QFoyWAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMwb%2F8uG%2Fm4b3PEyILAgEQgDve3T7bkbDjFccFhiuqjmhDCE0E%2BM%2FUd%2FEaU5kQ7dkzeP7EpRgGChugyAWsDWdELuA%2F4I9V7JQ7D6T9YQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAY99boTziUBkhujL8Ee7eRAAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAyOCoy6fpqxAtx672ECARCAO0n1FELKeBg4F7nqJnA2pwJVcQ%2FCLYeL1UFDJcT6SJhrtD86%2F4P5BS6TSE7r6%2B3QgFOAOGp4PMwjUaNvAgAAAAAMAAAQAAAAAAAAAAAAAAAAAOQOALGMe%2FFd2sz2qhNyleH%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKzweL3dnjxHeOaft98M67I39q8o7IKUX%2BAqKv%2Blurz3JQsxCLRDOtlTR6FEdxq5hq4iKegpHfXGUrLxViLlFTN1Bs%3D&product=jira)

Privacy: see [PRIVACY.md](PRIVACY.md). Support: [GitHub issues](https://github.com/Rebootroma/BounceBreak/issues).

There is no consent popup. The app acts as itself. The seed writes customer text as the app user. It never invites portal customers.

## Try it in 3 minutes

1. Open your service project. In the sidebar, go to Apps, then BounceBreak. Click **Seed demo**. It takes about 20 seconds.
2. Seed does this:
   - Adds the Owning team field (Network, Desktop, Identity, Access) to the project's screens.
   - Creates 12 resolved past tickets and 3 open tickets, all labelled `bouncebreak-seed`. Seed raises tickets on your behalf, so you show as the reporter. If Jira does not allow that, the app is the reporter.
   - Reuses your existing request types, because apps cannot create them. It only uses types whose required fields are summary and description.
   - Re-running it reuses existing tickets.

   The 12 resolved tickets are the history BounceBreak reads, so the proposal on the demo ticket comes from seeded data. On a real desk, the history builds as tickets with an Owning team are resolved after install. Until then, the card says "No history — pick manually".
3. Open the ticket "[Demo] Can't connect to VPN from home". It starts with Owning team **Network**. Seed sets the starting team only while the field is empty, so re-running it never overwrites your edits. A hop is a change between two non-empty teams.
4. Change Owning team to **Desktop**. That is hop 1.
5. Change it back to **Network**. That is hop 2.
6. Look at the right-hand side of the issue. BounceBreak is listed there with a status lozenge: "1 hop" after the first change, "Bounced 2×" after the second. Click it to open the card. (The same card is also in the apps/panel button at the top of the issue.) The hop is recorded a few seconds after each change. If the card still says "No bounces yet", click **Refresh** in the card, and reload the issue to update the lozenge. The intercept card shows:
   - A title by chain shape: "Ownership loop detected" when the ticket came back to a team it already had (Network → Desktop → Network), otherwise "Multiple handoffs detected".
   - The hop chain, and how many handoffs happened in how long.
   - A proposed owner and the reason, for example `Identity resolved 4 of 5 matching "VPN access" tickets (from the project's 50 latest resolved)`. The counts cover every past ticket the pick was scored on. The line also says when:
     - the request type had no history and the same issue type was used instead;
     - the best team was skipped because the ticket already left it, for example `(Network skipped: the ticket already left it)`;
     - recency weighting, not the raw count, put the team first (`ranked first after weighting recent resolutions; its latest match closed 3 days ago`).
   - If every team in the history is one the ticket already left, there is no proposal: "No eligible team — pick manually".
   - If the evidence is weak, there is no proposal. Weak means the top eligible team resolved fewer than 2 matching tickets, or less than half of all matching tickets (tickets from teams the ticket left still count). The card says `No clear owner — pick manually (top eligible team resolved N of M, ...)`. If two eligible teams tie for the top score, it says `No clear owner — tied evidence, pick manually`. The counts are past tickets, not a chance of success.
   - Evidence: links to up to 5 of the matching tickets, with "showing 5 of N" when more matched.
   - Accept & route, Dismiss, and Pick another. Pick another asks "Route to {team}?" before it does anything.
7. Click **Accept & route**. BounceBreak sets the Owning team field. Then it tries to post an internal comment, "BounceBreak handoff brief", with the hop chain and "Already in the request and public replies (don't re-ask)". Forge LLM extracts those facts from the ticket description and its public comments, with a verbatim fallback. Public comments include agent replies, not only the customer's. The intercept counts as Routed and the lozenge changes to "Routed" (or "Dismissed" if you click Dismiss). If the field was set but the brief could not be posted, the card says so.
8. Go back to Apps, then BounceBreak. The manager page shows these tiles, each with issue-key links: Caught, Routed, Dismissed, Re-bounced after decision. It also shows the most frequent handoff pair (every hop counts, one-off transfers included), the most frequent loop (A → B → A on one ticket), and the open intercepts.

Accept sets the Owning team field and tries to post the brief. It does not change the assignee or the queue by itself. To route work by the field, a project admin must first set up a JSM queue per team, filtered on Owning team (for example, an "Identity" queue with `"Owning team" = Identity`). BounceBreak does not create queues.

## Bounce Desk

Bounce Desk is a Rovo agent for service desk managers. Open Rovo chat, go to agents, and pick Bounce Desk. Starters:

- "Which tickets bounced this week?"
- "Which team pair bounces most?"
- "Draft the monthly handoff exception brief."

Every number cites issue keys. If there is no data, it says "No data".

The handoff exception brief lists the hop chains, the counts and the time between handoffs. It does not read any SLA clock. It is posted only as an internal comment, on an issue key you confirm. There is no Confluence output.

## MCP tools

BounceBreak exposes the same four actions as tools through the Atlassian MCP server (`rovo:mcp` module "BounceBreak MCP"):

- `list-bounces`, `team-pair-stats` and `get-intercept` are read-only.
- `create-exception-brief` posts the brief as an internal comment. It checks that the calling user can browse the project and add comments on that issue.

To use them:

- **In Rovo Studio (tested):** create a custom agent and add the BounceBreak MCP tools.
- **In an external MCP client (untested):** a site admin must first enable Atlassian's external MCP access, which is a preview feature. Then the user connects the client to the Atlassian MCP server and authorises it. We have not tested this path. When it is on, tool results (issue keys, hop chains, team names and counts) go to that external client.

[skills/bouncebreak/SKILL.md](skills/bouncebreak/SKILL.md) is an open-source skill file you can add to that agent. It lists each tool, its inputs and the citation rules.

## How it works

- A trigger listens for `avi:jira:updated:issue`. When Owning team changes between two non-empty teams, it records a hop.
- At 2 hops, BounceBreak reads the project's 50 most recent resolved tickets that have an Owning team. It keeps the ones with the same request type; if there are none, it uses the same issue type. Each team scores 1/(1 + age in days / 30) per matching ticket, so recent resolutions count more. Teams the ticket already left are skipped. It proposes the top team and cites its tickets as evidence. If no team is eligible, or the evidence is weak or tied, it proposes nothing.
- The issue panel shows the card. Accept, Pick another and Dismiss update the ticket and the counters.
- Accept sets the Owning team and tries to post the internal handoff brief. Forge LLM extracts facts already given in the description and public comments, with a verbatim fallback.
- The manager page and the Bounce Desk actions read the same stored data.

## Development

```
npm install
npm test
npm run build
forge deploy
forge install
```

`npm run build` type-checks with `tsc --noEmit`. Run `forge lint` before you deploy.

## License

MIT. See [LICENSE](LICENSE).
