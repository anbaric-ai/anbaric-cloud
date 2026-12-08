# Deploying

The same app you run locally deploys to Anbaric Cloud with one command. There's
no build step and no infrastructure to configure — you ship source, the platform
runs it.

## Deploy

From anywhere inside your project:

```bash
anbaric login          # one-time: choose a platform, authorize this terminal
anbaric app deploy     # package the app and wait until it is live
```

`app deploy` uploads your source, the platform installs the app's dependencies
and runs it, and the command returns once the app answers its liveness check.
Then watch it work:

```bash
anbaric apps                    # your deployed apps and their status
anbaric jobs list               # jobs and their states
anbaric jobs watch <job-id>     # follow a job as it progresses
```

## What your app must provide

- **`package.json`** with `"type": "module"` and `main` pointing at your entry
  file (e.g. `src/main.ts`).
- **`.anbaric/app-config.json`** with a `name` and an `internalPort`:

  ```json
  { "name": "crm", "internalPort": 3000 }
  ```

  `name` is lowercase letters, digits, `-` and `_`; `internalPort` is the port
  your app listens on (`process.env.PORT`). `anbaric app configure` creates this
  file, and `app deploy` prompts if it's missing.

## Where the source lives (optional)

If your `package.json` has a `repository`, each deploy records it with the app, as git can clone it:

```json
{ "repository": "https://github.com/acme/crm" }
```

Any form npm accepts works (`github:acme/crm`, `{ "type": "git", "url": "..." }`, an `ssh`
address). It is shown with the app to everyone in the tenant and to their AI agents, so an agent asked
to change the app can start from its code; a URL with a username or token in it is refused. Set or
clear it without a deploy with `anbaric app set --repository <url>` (or `none`).

## What deployment does (and doesn't)

- **No build step.** `npm run build` is never run — your TypeScript is executed
  directly with `tsx`. **Ship source, not `dist/`.**
- **Dependencies are installed for you.** Only your source is uploaded
  (`node_modules` is excluded); the platform runs `npm install` at build time, so
  any npm package you import works when deployed.
- **Wiring is injected.** The platform sets the `ANBARIC_*` variables that point
  the factories at platform-backed persistence, queueing, stores and auditing —
  so your code is identical locally and in the cloud. **Never set these
  yourself.** See [Environment and factories](../api/environment.md).
- **A fixed footprint.** Each app runs in its own container with **0.25 vCPU
  and 1 GB of memory**, shared between your process and the small launcher
  beside it. Node sizes its heap from that limit, so your code gets a heap of
  roughly **510 MB** before it is out of memory. That is plenty for a workflow
  app whose steps call services and move a job on; it is not enough to hold
  thousands of jobs, a whole dataset or a large file in memory at once. See
  [Staying within memory](../patterns/memory.md) for what to do instead and
  how an out-of-memory crash shows up. Every app starts small; one that needs
  more can be switched to a **large** instance (faster compute, 2× the memory,
  $50/£50 a month instead of $20/£20, and not covered by the free allowance)
  on the console's Manage apps page. Deploying never asks about size.
- **A pause on redeploy, unless you pay not to have one.** A redeploy builds the
  new version while the old one keeps running, drains the old one (it finishes
  the steps it has in hand, up to five minutes), then swaps the two. In the
  ordinary case the old version is retired as soon as the new container has
  started, which is before the app inside it is listening, so there is a gap
  of the app's boot time in which it does not answer. **Zero-downtime
  deploys**, switched on per app on the Manage apps page for $10/£10 a month,
  are different all the way through: the old version is not drained for the
  build, it keeps serving and keeps taking steps while the new one builds and
  starts; it is retired only once the new one is answering, and keeps
  answering for a few seconds more while the app's name stops pointing at
  it, finishing the steps it has in hand before it goes. A request in the
  switch-over may reach either version; one that reaches an address on its
  way out is retried on the other.
  Without the setting, jobs pause from the drain until the new version is up.
  The setting takes effect from the next deploy and is off by default. Anbaric
  Cloud only.
- **Public apps**, also switched on per app on the Manage apps page, for
  $100/£100 a month, can be opened by anyone without signing in; see
  [Public apps](public-apps.md).

## Updating and tearing down

```bash
anbaric app update            # redeploy over a running app without prompting
anbaric app status <name>     # deploy state, liveness, recent logs
anbaric app tail <name>       # stream runtime logs
anbaric app tear-down <name>  # stop and remove the app
```

## How work reaches a deployed app

The platform queues each step a job is due and pushes it to the app that owns
the job, at the address the platform itself gave the app when it placed it.
Nothing in the app chooses or announces that address, and nothing is lost if
the platform restarts: the route is the deployment.

An app answers each push with what it **accepted** and what it **rejected**.
It rejects a job for a state machine it no longer has - one removed in an
update, say - and the platform then takes the job off the queue, kills it and
marks its status **Cancelled**, with why on the audit trail, rather than
offering it again for ever.

When a state machine starts it also **registers** itself: its id, the app it
belongs to and its definition. That registration is what the console's
**State machines** page, `anbaric state-machines` and the MCP's
`anbaric_state_machines` show. The platform keeps it, with when the machine
last registered and a **version** that advances each time the machine's
definition changes - the same states, actions and transitions registering
again, after a restart or a redeploy, keep their version. The console shows
the latest version.

## Running your own platform

You don't have to use Anbaric Cloud — `anbaric-hosting` runs the whole platform
(API, dispatcher, build layer and proxy) on infrastructure you operate, backed by
Postgres. Point the CLI at it with `--platform-url` (or `anbaric login` and pick
it). Everything in this guide works the same way.

## Next

- [CLI reference](../api/cli.md) — every command and flag
- [Structuring an application](../patterns/app-structure.md)
