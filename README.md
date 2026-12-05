# BounceBreak

BounceBreak is a Forge app for Jira Service Management. It catches tickets that bounce between teams. It proposes the team that resolved similar tickets before. When you accept, it routes the ticket and posts a handoff brief, so the customer is not asked the same questions again.

Built for Atlassian Codegeist 2026.

## Install

You need:

- A Jira site with a Jira Service Management (company-managed) service project. The seed is tested on the "IT service management" JSM template. Other templates may need manual history (their workflows can lack a direct resolve transition).
- Project admin rights on that project. The person who clicks Seed must be a project admin.
- Rovo enabled on the site. The Bounce Desk agent needs it.

Install link: [Install BounceBreak on Jira](https://developer.atlassian.com/console/install/79a3ad43-7630-40eb-aa59-42ab3a8bd6c2?signature=AYABeIcvfkuez5zm4MS8rAlwy64AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBe9wouKVW72ouVI0MC5x0yAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJ882TdJlEmsE6MeTgIBEIA7IKUJxWrPgDfO6U5A%2FwTm3b84%2FEm2DDGXRhMkGvups5JU%2FKjyF1G3iNxn70bj7SPYsvP6JvtdBG4qd7MAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGD1grqZLjT7%2FijZA4QFoyWAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMwb%2F8uG%2Fm4b3PEyILAgEQgDve3T7bkbDjFccFhiuqjmhDCE0E%2BM%2FUd%2FEaU5kQ7dkzeP7EpRgGChugyAWsDWdELuA%2F4I9V7JQ7D6T9YQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAY99boTziUBkhujL8Ee7eRAAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAyOCoy6fpqxAtx672ECARCAO0n1FELKeBg4F7nqJnA2pwJVcQ%2FCLYeL1UFDJcT6SJhrtD86%2F4P5BS6TSE7r6%2B3QgFOAOGp4PMwjUaNvAgAAAAAMAAAQAAAAAAAAAAAAAAAAAOQOALGMe%2FFd2sz2qhNyleH%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKzweL3dnjxHeOaft98M67I39q8o7IKUX%2BAqKv%2Blurz3JQsxCLRDOtlTR6FEdxq5hq4iKegpHfXGUrLxViLlFTN1Bs%3D&product=jira)

Privacy: see [PRIVACY.md](PRIVACY.md). Support: [GitHub issues](https://github.com/Rebootroma/Forge/issues).

There is no consent popup. The app acts as itself. The seed writes customer text as the app user. It never invites portal customers.

## Try it in 3 minutes

1. Open your service project. In the sidebar, go to Apps, then BounceBreak. Click **Seed demo**. It takes about 20 seconds.
2. Seed does this:
   - Adds the Owning team field (Network, Desktop, Identity, Access) to the project's screens.
   - Creates 12 resolved past tickets and 3 open tickets, all labelled `bouncebreak-seed`. Seed raises tickets on your behalf, so you show as the reporter. If Jira does not allow that, the app is the reporter.
   - Reuses your existing request types, because apps cannot create them. It only uses types whose required fields are summary and description.
   - Re-running it reuses existing tickets.
3. Open the ticket "[Demo] Can't connect to VPN from home". It starts with Owning team **Network**. Seed sets the starting team only while the field is empty, so re-running it never overwrites your edits. A hop is a change between two non-empty teams.
4. Change Owning team to **Desktop**. That is hop 1.
5. Change it back to **Network**. That is hop 2.
6. Look at the right-hand side of the issue. BounceBreak is listed there with a status lozenge: "1 hop" after the first change, "Bounced 2×" after the second. Click it to open the card. (The same card is also in the apps/panel button at the top of the issue.) The intercept card shows:
   - The hop chain.
   - A proposed owner, for example `Proposed owner: Identity — Identity resolved 4 of last 5 "VPN access"`. The counts cover every past ticket the pick was scored on. If the best team is one the ticket already left, the line ends with `(Network skipped: the ticket already left it)`.
   - An Evidence list of issue keys.
   - Three buttons: Accept & route, Pick another, Dismiss.
7. Click **Accept & route**. BounceBreak sets the Owning team. It posts an internal comment, "BounceBreak handoff brief". The comment has the hop chain and "Customer already answered (don't re-ask)". Forge LLM extracts those facts from the ticket, with a verbatim fallback. Accept also counts a prevented bounce. The lozenge changes to "Routed" (or "Dismissed" if you click Dismiss).
8. Go back to Apps, then BounceBreak. The manager page shows these tiles, each with issue-key links: Caught, Prevented, Dismissed, Re-bounced. It also shows the worst team pair and the open intercepts.

## Bounce Desk

Bounce Desk is a Rovo agent for service desk managers. Open Rovo chat, go to agents, and pick Bounce Desk. Starters:

- "Which tickets bounced this week?"
- "Which team pair bounces most?"
- "Draft the monthly SLA exception brief."

Every number cites issue keys. If there is no data, it says "No data".

The exception brief is posted only as an internal comment, on an issue key you confirm. There is no Confluence output.

## MCP tools

BounceBreak exposes the same four actions as tools through the Atlassian MCP server (`rovo:mcp` module "BounceBreak MCP"):

- `list-bounces`, `team-pair-stats` and `get-intercept` are read-only.
- `create-exception-brief` posts the brief as an internal comment. It checks that the calling user can browse the project and add comments on that issue.

To use them:

- **In Rovo Studio:** create a custom agent and add the BounceBreak MCP tools.
- **In a third-party MCP client:** connect the Atlassian MCP server and enable the BounceBreak tools.

[skills/bouncebreak/SKILL.md](skills/bouncebreak/SKILL.md) is an open-source skill file you can add to that agent. It lists each tool, its inputs and the citation rules.

## How it works

- A trigger listens for `avi:jira:updated:issue`. When Owning team changes between two non-empty teams, it records a hop.
- At 2 hops, BounceBreak ranks the teams that resolved past tickets with the same request type. If there are none, it uses the same issue type. It proposes the best one and cites those tickets as evidence.
- The issue panel shows the card. Accept, Pick another and Dismiss update the ticket and the counters.
- Accept posts the internal handoff brief. Forge LLM extracts the customer's answers, with a verbatim fallback.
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
