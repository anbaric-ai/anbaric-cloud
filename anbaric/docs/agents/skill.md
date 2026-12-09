---
name: anbaric
description: Build and deploy applications on the Anbaric platform. Use when the user wants to build, scaffold, model, or deploy an Anbaric app, a state machine, or a workflow-driven backend (e.g. "build me a CRM using /anbaric", "add an approval workflow", "deploy this to Anbaric"). Produces a Node.js + TypeScript app that models its domain as Anbaric state machines and jobs, runs locally in-memory, then deploys to Anbaric Cloud.
argument-hint: [what to build]
---

Build what the user asked for: **$ARGUMENTS**

Use the **anbaric** MCP server. First call `anbaric_start`, then `anbaric_build_guidance`, and follow them exactly.

If the `anbaric_*` MCP tools aren't available, tell the user to connect their tenant's Anbaric MCP
server first. Its URL is on the console's **Manage keys** page. To add it:

- Claude Code: `claude mcp add --transport http anbaric <url>`
- Claude desktop or claude.ai: Settings → Connectors → Add custom connector, and paste the URL.
