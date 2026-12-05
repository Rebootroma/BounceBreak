# BounceBreak privacy policy

Last updated: December 4, 2026

BounceBreak is a Forge app for Jira Service Management. It runs entirely on Atlassian's Forge platform. It sends no data to any server outside Atlassian.

## What the app stores

BounceBreak keeps these records in Forge Storage, which Atlassian hosts for the app:

- **Hops:** each change of the "Owning team" field, with the issue key, the old team, the new team, the time, and the Atlassian account ID of the person who made the change.
- **Intercepts:** for tickets that bounced twice, the proposed team, the issue keys used as evidence, the decision (accepted, picked another team, or dismissed), and when it was made.
- **Settings:** the IDs of the Jira fields the app uses, and the app's own account ID.

The app stores no names, email addresses, or ticket text.

## What the app reads

When it builds a handoff brief, the app reads the ticket's description and its public comments.

## AI processing

To list the facts a customer has already given, BounceBreak sends the ticket's description and public comments to Forge LLM. Forge LLM is Atlassian's hosted large language model service for Forge apps. The extracted facts are posted as an internal comment on the ticket. Neither the text nor the result is stored by BounceBreak. If Forge LLM is unavailable, the app quotes the customer's comments as written instead.

## What the app writes to your site

- The "Owning team" field value, when a user accepts a proposal or picks a team.
- Internal comments: the handoff brief, and the SLA exception brief when a user asks the Bounce Desk agent for it.
- Demo data, only when a project admin clicks "Seed demo": the Owning team field on the project's screens, and 15 demo tickets labelled `bouncebreak-seed`.

## Who can see the data

People with access to the Jira project can see the app's panel, page, and comments. The manager page shows only the current project. Bounce Desk and the MCP tools show only bounce records from projects the asking user can browse in Jira.

## Retention and deletion

Records stay in Forge Storage while the app is installed. Uninstalling the app removes its Forge Storage data under Atlassian's Forge data retention rules. Comments and field values already written to Jira stay on your tickets until you delete them.

## Contact

Questions or requests: https://github.com/Rebootroma/Forge/issues
