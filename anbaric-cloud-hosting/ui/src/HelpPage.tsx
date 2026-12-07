import { Section } from '@anbaric/design-system/components/Section'
import { Table } from '@anbaric/design-system/components/Table'

import { AGENTS_GUIDE_URL, DOCS_URL, NPM_PACKAGES, claudeCodePath, claudeDesktopPath, manualPath, otherAgentPath } from './agentSetup'
import { ConnectAnAgent } from './ConnectAnAgent'
import { SetupPaths } from './SetupPaths'
import { useMcpUrl } from './useMcpUrl'

const muted = { margin: 0, fontSize: 'var(--text-sm)', color: 'var(--color-foreground-tint-2)' }

const link = { color: 'inherit' }

/* Help from the account menu: how to connect Claude Code or another coding
   agent to this tenant, how to work from the terminal, and where the docs and
   packages are. */
function HelpPage() {
  const address = useMcpUrl()

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-xl)' }}>
      <ConnectAnAgent />

      <SetupPaths paths={[claudeDesktopPath(address), claudeCodePath(address), otherAgentPath(address), manualPath(address)]} />

      <Section title="Documentation">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-md)' }}>
          <p style={muted}>
            The guides, the API and CLI reference and the patterns are{' '}
            <a href={DOCS_URL} target="_blank" rel="noreferrer" style={link}>
              on GitHub
            </a>
            . Connecting an agent is covered in{' '}
            <a href={AGENTS_GUIDE_URL} target="_blank" rel="noreferrer" style={link}>
              Building with an AI agent
            </a>
            .
          </p>
          <Table
            label="Anbaric packages on npm"
            rows={NPM_PACKAGES}
            rowKey={(each) => each.name}
            columns={[
              {
                id: 'package',
                header: 'Package',
                primary: true,
                mono: true,
                cell: (each) => (
                  <a href={`https://www.npmjs.com/package/${each.name}`} target="_blank" rel="noreferrer" style={link}>
                    {each.name}
                  </a>
                ),
              },
              { id: 'for', header: 'For', muted: true, cell: (each) => each.for },
            ]}
          />
        </div>
      </Section>
    </div>
  )
}

export { HelpPage }
