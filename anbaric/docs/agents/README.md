# Building with an AI agent

Every Anbaric tenant has its own MCP server. Connect an AI agent to it and the
agent can build apps for your tenant, deploy them with you, and work with what
is running: apps, state machines, jobs, logs, settings and secrets.

## Your tenant's address

The address is shown on the console's **Manage keys** page:

```
https://cloud.anbaric.ai/mcp/<tenant>
```

## Connecting an agent

- **Claude Code**: `claude mcp add --transport http anbaric https://cloud.anbaric.ai/mcp/<tenant>`
- **The Claude desktop app and claude.ai**: Settings → Connectors → Add custom
  connector, and paste the address.
- **Any other agent that speaks MCP**: add the address as a remote (streamable
  HTTP) MCP server, using OAuth to sign in.

## Signing in

The first time the agent connects, your browser opens on Anbaric. Sign in as
you normally do and approve the agent's access. There is no key to copy and
nothing to paste into the agent.

## What the agent can do

Exactly what you can, nothing more. The agent acts as you, with your role on
the tenant: if you cannot change an app's settings or a secret in the console,
neither can it.

Some changes cost money - an app's instance size, zero-downtime deploys,
making an app public. The agent is told to state the price and ask you before
making them.

The agent also reads the tenant's [skills](../features/skills.md): the guidance
your builders have written about your own services and conventions.

## The /anbaric command in Claude Code

Claude Code can also have an `/anbaric` command - `/anbaric build me a CRM` -
which starts a build with the full Anbaric guidance. Once the server is
connected, the agent offers to install it for you; it is a small file at
`~/.claude/skills/anbaric/SKILL.md`. It is optional: the agent builds just as
well when you ask in your own words.

## The CLI, for work on your machine

The agent writes and runs the app on your machine, so it uses the `anbaric`
command there: `anbaric init` to start a project, and `anbaric login --tenant <tenant>`
(the tenant it is connected to) then `anbaric app deploy` to put it in Anbaric Cloud. It needs Node.js and the CLI
(`npm i -g anbaric-cli`), and installs them if they are missing. See the
[CLI reference](../api/cli.md) and [Deploying](../features/deploying.md).

The guide the agent follows is [Building apps on Anbaric](building.md).
