import { useState } from 'react'

import { Button } from '@anbaric/design-system/components/Button'
import { Section } from '@anbaric/design-system/components/Section'

import { useMcpUrl } from './useMcpUrl'

const muted = { margin: 0, fontSize: 'var(--text-sm)', color: 'var(--color-foreground-tint-2)' }

/* This tenant's MCP address, ready to copy into an AI agent. */
function ConnectAnAgent() {
  const url = useMcpUrl()
  const [copied, setCopied] = useState(false)

  if (!url) return null

  const copy = async () => {
    await navigator.clipboard.writeText(url)
    setCopied(true)
  }

  return (
    <Section title="Connect an AI agent">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-sm)' }}>
        <p style={muted}>
          Add this address to Claude, or any agent that takes a remote MCP server. It asks you to sign in, and then acts
          with your permissions here.
        </p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-sm)', flexWrap: 'wrap' }}>
          <code style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)', overflowWrap: 'anywhere' }}>{url}</code>
          <Button variant="secondary" onClick={() => void copy()}>
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
      </div>
    </Section>
  )
}

export { ConnectAnAgent }
