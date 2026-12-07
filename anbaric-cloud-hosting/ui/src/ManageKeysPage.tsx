import { useEffect, useState } from 'react'

import { Alert } from '@anbaric/design-system/components/Alert'
import { Button } from '@anbaric/design-system/components/Button'
import { EmptyState } from '@anbaric/design-system/components/EmptyState'
import { Section } from '@anbaric/design-system/components/Section'
import { Skeleton } from '@anbaric/design-system/components/Skeleton'
import { Table } from '@anbaric/design-system/components/Table'

interface CliKey {
  id: string
  clientName: string
  createdAt: string
}

const muted = {
  margin: 0,
  fontSize: 'var(--text-sm)',
  color: 'var(--color-foreground-tint-2)',
}

/* Where this tenant's MCP server answers, for connecting an AI agent: the
   console's own address with /mcp/<tenant>, which is how the edge finds the
   tenant without a cookie. */
function ConnectAnAgent() {
  const [tenant, setTenant] = useState<string | undefined>(undefined)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    void fetch('/api/v2/whoami')
      .then(async (response) => {
        if (response.ok) setTenant(((await response.json()) as { tenant?: string }).tenant ?? 'local')
      })
      .catch(() => {})
  }, [])

  if (!tenant) return null
  const url = `${window.location.origin}/mcp/${tenant}`

  const copy = async () => {
    await navigator.clipboard.writeText(url)
    setCopied(true)
  }

  return (
    <Section title="Connect an AI agent">
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-sm)',
        }}
      >
        <p style={muted}>
          Add this address to Claude, or any agent that takes a remote MCP server. It asks you to sign in, and then acts
          with your permissions here.
        </p>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-sm)',
            flexWrap: 'wrap',
          }}
        >
          <code
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 'var(--text-sm)',
              overflowWrap: 'anywhere',
            }}
          >
            {url}
          </code>
          <Button variant="secondary" onClick={() => void copy()}>
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <p style={muted}>
          Claude desktop or claude.ai: Settings → Connectors → Add custom connector. Claude Code:{' '}
          <code>claude mcp add --transport http anbaric {url}</code>
        </p>
      </div>
    </Section>
  )
}

function ManageKeysPage() {
  const [keys, setKeys] = useState<CliKey[] | undefined>(undefined)
  const [failed, setFailed] = useState(false)

  const refresh = async () => {
    const response = await fetch('/api/v2/keys')
    if (!response.ok) {
      setFailed(true)
      return
    }
    setKeys(await response.json())
  }

  useEffect(() => {
    void refresh()
  }, [])

  const revoke = async (id: string) => {
    await fetch(`/api/v2/keys/${encodeURIComponent(id)}`, { method: 'DELETE' })
    await refresh()
  }

  if (failed) {
    return (
      <Alert variant="danger" title="Could not load your keys">
        The platform rejected the request — try reloading the page.
      </Alert>
    )
  }

  if (!keys) return <Skeleton lines={4} />

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--space-xl)',
      }}
    >
      <ConnectAnAgent />
      <Section title="CLI keys">
        <Table
          label="CLI keys"
          rows={keys}
          rowKey={(key) => key.id}
          empty={
            <EmptyState icon="key" title="No CLI keys yet">
              Run <code>anbaric login</code> in a terminal to authorize one.
            </EmptyState>
          }
          columns={[
            {
              id: 'client',
              header: 'Client',
              primary: true,
              cell: (key) => <strong>{key.clientName}</strong>,
            },
            {
              id: 'id',
              header: 'Key',
              mono: true,
              muted: true,
              cell: (key) => key.id,
            },
            {
              id: 'issued',
              header: 'Issued',
              muted: true,
              cell: (key) => new Date(key.createdAt).toLocaleString(),
            },
            {
              id: 'revoke',
              header: '',
              align: 'right',
              cell: (key) => (
                <Button variant="ghost" onClick={() => void revoke(key.id)}>
                  Revoke
                </Button>
              ),
            },
          ]}
        />
      </Section>
    </div>
  )
}

export { ManageKeysPage }
