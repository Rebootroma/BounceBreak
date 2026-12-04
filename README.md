# BounceBreak

BounceBreak is a Forge app for Jira Service Management. It catches tickets that bounce between teams. It proposes the team that resolved similar tickets before. When you accept, it routes the ticket and posts a handoff brief, so the customer is not asked the same questions again.

Built for Atlassian Codegeist 2026.

## Install

You need:

- A Jira site with a Jira Service Management (company-managed) service project. The seed is tested on the "IT service management" JSM template. Other templates may need manual history (their workflows can lack a direct resolve transition).
- Project admin rights on that project. The person who clicks Seed must be a project admin.
- Rovo enabled on the site. The Bounce Desk agent needs it.

Install link: [Install BounceBreak on Jira](https://developer.atlassian.com/console/install/79a3ad43-7630-40eb-aa59-42ab3a8bd6c2?signature=AYABeNSB%2B3NrOtRlvK8BVTeGFBkAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBVA5LGTvYNOltvuJW79doIgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDKF4Oll1nJVldAMI%2BwIBEIA7rNyVbyHn6GneoOGiq7Z6CMCeNn8vNulhi3wmXmULRjpV7QDIcKP2yvESzHh%2F4ISvnkY%2FAAMPSx3ZU58AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHJDreR4KkfR8df1xShN22gAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMDYz2pr8vV1R7oMh7AgEQgDsss5uJPvBPA6eVnUpY8Oa4FWalC0wIDoJ3UgaXBGczPoOrYYuTjUq%2BvyCQzF09UDmgfVeXnBsKHUqq%2FAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAb9TxSAHqr4eOyIk1gjz0DMAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwH88Ks6mJVHljlqUYCARCAO0kTDvQj7jH4KexFzqa08rpT%2FqjDeWivkOhh%2FpYOvU9Yo8wY3mSkluGEBH1kQearWmLuM%2BFX3NKOqNPSAgAAAAAMAAAQAAAAAAAAAAAAAAAAAMqoy%2BqzBLjftnGMTkmSuPL%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKTx%2B%2FIV%2FH6anrGmpW8PPd6PmBJ61UvKcfC44h7bmFtlXT%2F7mQpm%2Fv4kRYqC0YQP6AnFDMrzkC%2F7jNrRbz9cIjDRXA%3D&product=jira)

Privacy: see [PRIVACY.md](PRIVACY.md). Support: [GitHub issues](https://github.com/Rebootroma/Forge/issues).

There is no consent popup. The app acts as itself. The seed writes customer text as the app user. It never invites portal customers.

## Try it in 3 minutes

1. Open your service project. In the sidebar, go to Apps, then BounceBreak. Click **Seed demo**. It takes about 20 seconds.
2. Seed does this:
   - Adds the Owning team field (Network, Desktop, Identity, Access) to the project's screens.
   - Creates 12 resolved past tickets and 3 open tickets, all labelled `bouncebreak-seed`.
   - Reuses your existing request types, because apps cannot create them. It only uses types whose required fields are summary and description.
   - Re-running it reuses existing tickets.
3. Open the ticket "[Demo] Can't connect to VPN from home". It starts with no Owning team. A hop is a change between two non-empty teams.
4. Set Owning team to **Desktop**.
5. Change it to **Network**.
6. Change it back to **Desktop**. That is 2 hops.
7. Open the BounceBreak panel. Use the apps/panel button at the top of the issue. The intercept card shows:
   - The hop chain.
   - A proposed owner, for example `Proposed owner: Identity — Identity resolved 4 of last 5 "Get IT help"`.
   - An Evidence list of issue keys.
   - Three buttons: Accept & route, Pick another, Dismiss.
8. Click **Accept & route**. BounceBreak sets the Owning team. It posts an internal comment, "BounceBreak handoff brief". The comment has the hop chain and "Customer already answered (don't re-ask)". Forge LLM extracts those facts from the ticket, with a verbatim fallback. Accept also counts a prevented bounce.
9. Go back to Apps, then BounceBreak. The manager page shows these tiles, each with issue-key links: Caught, Prevented, Dismissed, Re-bounced. It also shows the worst team pair and the open intercepts.

## Bounce Desk

Bounce Desk is a Rovo agent for service desk managers. Open Rovo chat, go to agents, and pick Bounce Desk. Starters:

- "Which tickets bounced this week?"
- "Which team pair bounces most?"
- "Draft the monthly SLA exception brief."

Every number cites issue keys. If there is no data, it says "No data".

The exception brief is posted only as an internal comment, on an issue key you confirm. There is no Confluence output.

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
