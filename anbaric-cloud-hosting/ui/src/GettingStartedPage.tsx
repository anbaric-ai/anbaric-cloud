import { DOCS_URL, claudeCodePath, claudeDesktopPath, manualPath, otherAgentPath } from './agentSetup'
import { SetupPaths } from './SetupPaths'
import { useMcpUrl } from './useMcpUrl'

const muted = { color: 'var(--color-foreground-tint-2)' }

/* What a tenant with nothing deployed sees in place of its dashboard: the
   ways to get a first app here. Someone who subscribed on the web rather
   than from a deploy has otherwise reached an empty console with no clue
   what comes next. */
function GettingStartedPage() {
  const address = useMcpUrl()

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-lg)' }}>
      <p style={{ margin: 0, maxWidth: '40rem', ...muted }}>
        Nothing is deployed here yet. Pick whichever path fits how you work; each lands an app on this tenant,
        where it is hosted behind sign-in, audited, and given an address of its own.
      </p>

      <SetupPaths paths={[claudeDesktopPath(address), claudeCodePath(address), otherAgentPath(address), manualPath(address)]} />

      <p style={{ margin: 0, fontSize: 'var(--text-sm)', ...muted }}>
        The full CLI reference and SDK docs are{' '}
        <a href={DOCS_URL} target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>
          on GitHub
        </a>
        , and Help in your account menu has this again.
      </p>
    </div>
  )
}

export { GettingStartedPage }
