/* How to connect an AI agent to this tenant and work with Anbaric, written
   once for the pages that show it. The commands are as the tools spell them. */

type SetupStep = { title: string; body: string; command?: string }

type SetupPath = { title: string; lead: string; steps: SetupStep[] }

const ADDRESS_PLACEHOLDER = 'https://cloud.anbaric.ai/mcp/<your tenant>'

const DOCS_URL = 'https://github.com/anbaric-ai/anbaric-cloud/tree/main/anbaric/docs'

const AGENTS_GUIDE_URL = 'https://github.com/anbaric-ai/anbaric-cloud/blob/main/anbaric/docs/agents/README.md'

const NPM_PACKAGES = [
  { name: 'anbaric', for: 'The SDK: state machines, jobs and actors' },
  { name: 'anbaric-cli', for: 'The CLI: scaffold, sign in and deploy' },
  { name: 'anbaric-extended-services', for: 'Web pages, LLM completions and machine learning for apps in Anbaric Cloud' },
]

const tenantOf = (address: string) => address.split('/').pop() || '<your tenant>'

const claudeDesktopPath = (address = ADDRESS_PLACEHOLDER): SetupPath => ({
  title: 'Claude desktop or claude.ai',
  lead: 'Connect once and Claude can use Anbaric in chats and in the desktop app’s Code tab.',
  steps: [
    {
      title: 'Add a custom connector',
      body: 'Go to Settings → Connectors → Add custom connector, name it Anbaric and paste this address as its URL.',
      command: address,
    },
    {
      title: 'Sign in',
      body: 'Click Connect. Your browser asks you to sign in and allow it; it then acts with your permissions here.',
    },
    {
      title: 'Start building',
      body: 'In the Code tab, ask for an app. Claude reads Anbaric’s guidance from the server, builds it, runs it locally and offers to deploy it.',
      command: 'Build me a CRM on Anbaric',
    },
  ],
})

const claudeCodePath = (address = ADDRESS_PLACEHOLDER): SetupPath => ({
  title: 'Claude Code in a terminal',
  lead: 'Let Claude build and deploy apps for you from the terminal.',
  steps: [
    {
      title: 'Add your Anbaric server',
      body: 'Run this once in a terminal.',
      command: `claude mcp add --transport http --scope user anbaric ${address}`,
    },
    {
      title: 'Sign in',
      body: 'Start Claude Code, run /mcp, choose anbaric and Authenticate. Your browser asks you to sign in and allow it; it then acts with your permissions here.',
      command: '/mcp',
    },
    {
      title: 'Start building',
      body: 'Ask for an app. Claude reads Anbaric’s guidance from the server, builds it, runs it locally and offers to deploy it. It also offers to add /anbaric as a shortcut.',
      command: 'Build me a CRM on Anbaric',
    },
  ],
})

const otherAgentPath = (address = ADDRESS_PLACEHOLDER): SetupPath => ({
  title: 'Another coding agent',
  lead: 'Cursor, Codex, VS Code or any agent that takes a remote MCP server.',
  steps: [
    {
      title: 'Add a remote MCP server',
      body: 'In your agent’s MCP settings, add a remote (HTTP) server at this address. It signs in with OAuth, so no key is needed.',
      command: address,
    },
    {
      title: 'Sign in',
      body: 'When the agent connects, your browser asks you to sign in and allow it.',
    },
    {
      title: 'Check it',
      body: 'Ask your agent to run the anbaric_whoami tool. It should answer with you and this tenant. Then ask it to build something.',
    },
  ],
})

const manualPath = (address = ADDRESS_PLACEHOLDER): SetupPath => ({
  title: 'Manual setup',
  lead: 'Write the app yourself and deploy it from the terminal.',
  steps: [
    {
      title: 'Install the CLI',
      body: 'It needs Node.js LTS. Then sign in to this tenant once on this machine.',
      command: `npm install -g anbaric-cli\nanbaric login --tenant ${tenantOf(address)}`,
    },
    {
      title: 'Start a project',
      body: 'Scaffold a small working app: a state machine, a page and a run script.',
      command: 'anbaric init my-app\ncd my-app\nnpm install\nnpm start',
    },
    {
      title: 'Deploy',
      body: 'From the project folder. The platform builds and serves it at an address of its own.',
      command: 'anbaric app deploy',
    },
  ],
})

export { AGENTS_GUIDE_URL, claudeCodePath, claudeDesktopPath, DOCS_URL, manualPath, NPM_PACKAGES, otherAgentPath }
export type { SetupPath, SetupStep }
