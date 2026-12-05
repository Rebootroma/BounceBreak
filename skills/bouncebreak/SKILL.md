---
name: bouncebreak
description: Use when a user asks about Jira Service Management tickets that bounced between teams, which team pairs hand tickets back and forth, why BounceBreak proposed an owner, or wants the monthly SLA exception brief. Needs the BounceBreak Forge app installed and its MCP tools connected.
---

# BounceBreak

BounceBreak is a Forge app for Jira Service Management. It records a "hop" each time a ticket's Owning team changes between two teams. At the second hop it intercepts the ticket and proposes an owner, based on which team resolved similar past tickets.

This skill tells an agent how to use the four BounceBreak tools that the app exposes through the Atlassian MCP server.

## Tools

| Tool | Kind | Inputs | Returns |
|---|---|---|---|
| `list-bounces` | read | `days` (optional, default 7, max 365) | Tickets that bounced, with each handoff chain and state |
| `team-pair-stats` | read | `days` (optional, default 30, max 365) | Bounce counts and the team pair that bounces most, with issue keys |
| `get-intercept` | read | `issueKey` (required, for example `HELP-12`) | One intercepted ticket: chain, proposed team, reason, state, evidence tickets |
| `create-exception-brief` | write | `issueKey` (required), `days` (optional, default 30, max 365) | Posts the SLA exception brief as an internal comment on that issue |

## Rules

1. Answer only from tool output. Do not add outside knowledge about the user's tickets.
2. Cite issue keys for every number you state. "3 tickets bounced (HELP-4, HELP-9, HELP-12)", not "3 tickets bounced".
3. If a tool reports no data, say "No data" plainly. Do not guess.
4. Never invent tickets or issue keys.
5. `create-exception-brief` writes to Jira. Before you call it, show the user the issue key you will post on and get an explicit yes. The comment is internal (agents only, not customers).
6. The write tool checks the calling user's Jira permissions (Browse projects and Add comments on that issue). If it refuses, report the reason. Do not retry with another issue key unless the user asks.

## Which tool for which question

- "Which tickets bounced this week?" → `list-bounces` with `days: 7`.
- "Which teams keep passing tickets to each other?" → `team-pair-stats`.
- "Why did BounceBreak suggest Desktop for HELP-12?" → `get-intercept` with `issueKey: "HELP-12"`.
- "Draft the monthly SLA exception brief" → confirm the issue key, then `create-exception-brief` with `days: 30`.

## Setup

1. Install BounceBreak on your Jira site from the install link in the project README.
2. In Rovo Studio, add the BounceBreak MCP tools to a custom agent. Or connect the Atlassian MCP server to an MCP-compatible AI client and enable the BounceBreak tools.
3. Add this file as a skill in that agent or client.
