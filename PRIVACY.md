# BounceBreak privacy policy

Last updated: December 4, 2026

BounceBreak is a Forge app for Jira Service Management. It runs entirely on Atlassian's Forge platform. It sends no data to any server outside Atlassian. The one exception is described under "External MCP clients" below: it applies only if a site admin turns that on.

## What the app stores

BounceBreak keeps these records in Forge Storage, which Atlassian hosts for the app:

- **Hops:** each change of the "Owning team" field, with the issue key, the old team, the new team, the time, and the Atlassian account ID of the person who made the change.
- **Intercepts:** for tickets that bounced twice, the proposed team and its reason line, the issue keys used as evidence (with their team and resolve date), the decision (accepted, picked another team, or dismissed), and when it was made.
- **Settings:** the IDs of the Jira fields the app uses (Owning team and request type), the Owning team field mode, and the key of the project the demo was seeded in.

The app stores no names, email addresses, or ticket text.

## What the app reads

- When a ticket reaches its second hop (an intercept opens), the app reads that ticket's fields, including the description, issue type, request type, status and Owning team. It also reads the issue type, request type, resolve date and Owning team of the project's 50 most recent resolved tickets that have an Owning team.
- When it builds a handoff brief, the app reads the ticket's fields again (including the description) and its public comments. Public comments include agent replies.

## AI processing

To list the facts already given in the request and its public replies, BounceBreak sends the ticket's description and public comments to Forge LLM. Forge LLM is Atlassian's hosted large language model service for Forge apps. The extracted facts are posted as an internal comment on the ticket. Neither the text nor the result is stored by BounceBreak. If Forge LLM is unavailable, the app quotes the description and public comments as written instead.

## What the app writes to your site

- The "Owning team" field value, when a user accepts a proposal or picks a team.
- Internal comments: the handoff brief, and the handoff exception brief when a user asks the Bounce Desk agent for it.
- Demo data, only when a project admin clicks "Seed demo": the Owning team field on the project's screens, and 15 demo tickets labelled `bouncebreak-seed`.

## Who can see the data

People with access to the Jira project can see the app's panel, page, and comments. The manager page shows only the current project. Bounce Desk and the MCP tools show only bounce records from projects the asking user can browse in Jira.

## External MCP clients

BounceBreak's tools are available through the Atlassian MCP server. If a site admin enables external MCP clients (an Atlassian preview feature) and a user authorises a client, the tool results are returned to that external client. Those results contain issue keys, hop chains, team names and counts. What the client does with them is governed by that client's provider, not by BounceBreak.

## Retention and deletion

Records stay in Forge Storage while the app is installed. Uninstalling the app removes its Forge Storage data under Atlassian's Forge data retention rules. Comments and field values already written to Jira stay on your tickets until you delete them.

## Contact

Questions or requests: https://github.com/Rebootroma/BounceBreak/issues
