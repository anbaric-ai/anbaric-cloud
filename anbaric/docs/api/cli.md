# API — CLI reference

The `anbaric` command authorizes your terminal against a platform, deploys apps,
and inspects and drives their jobs. Install it globally:

```bash
npm install -g anbaric-cli
```

After a one-time `anbaric login`, the `app` commands run from anywhere inside a
project — they walk up to the nearest `package.json`.

## Starting an app

| Command | Purpose |
| --- | --- |
| `anbaric init [directory]` | Create a new app from the starter template in `directory` (default: the current one): `package.json`, `tsconfig.json`, `.anbaric/app-config.json`, and a server and state machine in `src/`. The app is named after the directory unless `--name` is given, listens on `--port` (default 3000), and depends on the `anbaric` release matching the CLI. Writes nothing if any of those files already exist, unless `--force`. Then `npm install`, `npm start`, and `anbaric app deploy`. |

## Authentication

| Command | Purpose |
| --- | --- |
| `anbaric login` | Choose a platform and authorize this terminal (browser flow; keypair saved to `~/.anbaric/`). |
| `anbaric logout` | Revoke this terminal's key on the platform and delete the local keypair. |

## Apps

| Command | Purpose |
| --- | --- |
| `anbaric apps` | List deployed apps (name, status, port). |
| `anbaric app configure` | Create or update `.anbaric/app-config.json` (`name`, `internalPort`). |
| `anbaric app deploy` | Deploy the app and wait until it is live (prompts before replacing a running one). A running version is drained first — see below. |
| `anbaric app update` | Deploy, replacing a running app **without** prompting. |
| `anbaric app status [name]` | Show deploy state (`building`, `draining`, `running`, `failed`, `stopped`), liveness, and recent logs. |
| `anbaric app tail [name]` | Stream the app's runtime logs. |
| `anbaric app tear-down [name]` | Stop and remove the app (prompts unless `--yes`). A running app is drained first. |
| `anbaric app settings [name]` | Show the app's instance size, address, git repository, and whether it has zero-downtime deploys and is public, with what each costs. |
| `anbaric app set [name]` | Change them with `--size`, `--subdomain`, `--zero-downtime`, `--public` and `--repository` (a git URL, or `none`). A change that costs more says what it costs a month and prompts unless `--yes`. |

**Instance sizes.** `small` suits most apps and `large` gets faster compute and
twice the memory. `ml` (ML Optimized) and `ml_xl` (ML Optimized XL) are for
apps that run machine learning models: they have the compute, memory and disk
that Python, its libraries and a model's weights need. An app that runs a model
on `small` or `large` will run short of memory. Changing size restarts the app
on the new instance once it has finished what it has in hand.

```bash
anbaric app set --size ml                 # the app you are in, onto ML Optimized
anbaric app set crm --public on --yes     # open crm to the public, without the prompt
anbaric app set crm --repository https://github.com/acme/crm   # where crm's source lives
anbaric app deploy --size ml              # deploy, then move onto ML Optimized
```

**Draining.** Replacing or removing an app never cuts a job off mid-step. The
running version is told to stop taking on new work — messages the platform
offers it are refused and wait for the new version — and given up to **five
minutes** to finish the steps it has in hand; `app deploy`, `app update` and
`app tear-down` show `draining (finishing n steps in flight)` while it does.
Only then is it stopped. A step still running at the deadline is stopped
regardless: once an app has taken a job on, what becomes of it is the app's.

The name is optional, because an `app` command is normally about the app you
are standing in: the CLI walks up from the working directory to the nearest
`package.json` and takes the name from that project's
`.anbaric/app-config.json`, falling back to the package's own `name`. Pass a
name to act on a different app, or to work from outside a project entirely.

```bash
cd ~/work/crm && anbaric app tail       # the app you are in
anbaric app status link-media-brief     # a different app, from anywhere
```

## State machines and jobs

| Command | Purpose |
| --- | --- |
| `anbaric state-machines` | List registered state machines, with the version of each and when it last registered. |
| `anbaric jobs create <sm-id> <start-state> [k=v …]` | Create a job and queue it for processing. |
| `anbaric jobs list [state-machine-id]` | List jobs, newest first, a page at a time (100 by default — `--page 1` for the next). Narrow with `--state`, `--status`, `--app`; `--oldest` flips the order. Filters apply on the platform, across every job, before paging. |
| `anbaric jobs stats` | Job counts per state and the queue size. |
| `anbaric jobs watch <job-id>` | Follow a job's state and property changes live. |
| `anbaric jobs set-state <job-id> <state>` | Move a job to a state and re-queue it. |
| `anbaric jobs update <job-id> <k=v …>` | Update job properties and re-queue. |
| `anbaric jobs kill <job-id>` | Kill a job so it stops progressing. |
| `anbaric jobs kill-old <age>` | Kill jobs not updated within `<age>` (e.g. `24h`, `7d`; units `s`/`m`/`h`/`d`/`w`). Prompts unless `--yes`. |

## Secrets

Scoped to the app you are in (or `--app <name>`). Values go in and never come
out: the platform refuses to read a secret back to a person, so the way to check
one is to set it again.

| Command | Purpose |
| --- | --- |
| `anbaric secrets list` | The names of the app's secrets. |
| `anbaric secrets set <name>` | Set or replace a secret. The value is prompted for without echo, or read whole from stdin (`echo "$KEY" \| anbaric secrets set openai-key`) — never passed on the command line. |
| `anbaric secrets delete <name>` | Remove a secret. |

## Flags

Every command accepts these; they supply the answers a prompt would otherwise
ask for, so the CLI runs unattended in scripts and CI.

| Flag | Applies to | Notes |
| --- | --- | --- |
| `--platform-url <url>` | all | The platform to talk to. Falls back to `ANBARIC_CLOUD_URL`, stored config, then `http://localhost:8787`. |
| `--environment <local\|staging\|production>` | all + `login` | Shorthand for a platform URL (`local` → localhost:8787). |
| `--tenant <tenant>` | all | Target tenant. Falls back to `ANBARIC_TENANT`, then stored config. With `login`, the tenant to sign in to, whichever one your browser was last in. |
| `--name <name>` | `app configure`/`deploy`/`update`, `init` | App name; prompts if omitted (suggested from `package.json`). `init` defaults to the directory name. |
| `--port <port>` | `app configure`/`deploy`/`update`, `init` | Internal port (1–65535); prompts if omitted. `init` defaults to 3000. |
| `--force` | `init` | Overwrite template files that already exist. |
| `--yes` | `app deploy`, `app tear-down`, `app set`, `jobs kill-old` | Skip confirmation. (`app update` implies it.) |
| `--size <small\|large\|ml\|ml_xl>` | `app set`, `app deploy` | The instance size. |
| `--subdomain <label>` | `app set` | The app's address. |
| `--zero-downtime <on\|off>`, `--public <on\|off>` | `app set` | Zero-downtime deploys; opening the app to anyone without signing in. |
| `--state <state>`, `--status <status>`, `--app <app>` | `jobs list` | Only jobs in that state / with that status (`active`, `Awaiting input`, `Failed`, `Stalled`) / belonging to that app. |
| `--page <n>`, `--page-size <n>` | `jobs list` | Which page (from 0) and how many per page (default 100). |
| `--oldest` | `jobs list` | Oldest first instead of newest. |
| `--help`, `-h` | all | Print usage. |

## Configuration and storage

The CLI stores config under `~/.anbaric` (override with `ANBARIC_CONFIG_DIR`):
`config.json` holds the platform URL and tenant; `key.json` (mode `0600`) holds
your authorized keypair. Manage your keys in the browser at
`<platform>/manage-keys`.

The CLI also reads `ANBARIC_CLOUD_URL` and `ANBARIC_TENANT` from the environment
as defaults.

## See also

- [Deploying](../features/deploying.md)
- [Build your first app](../patterns/first-app.md)
