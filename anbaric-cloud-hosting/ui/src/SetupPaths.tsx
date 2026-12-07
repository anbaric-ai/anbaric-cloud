import { type CSSProperties } from 'react'

import { Section } from '@anbaric/design-system/components/Section'

import { type SetupPath } from './agentSetup'

const muted: CSSProperties = { color: 'var(--color-foreground-tint-2)' }

const grid: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 19rem), 1fr))',
  gap: 'var(--space-lg)',
  alignItems: 'start',
}

const steps: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--space-md)',
  margin: 0,
  padding: 0,
  listStyle: 'none',
  counterReset: 'step',
}

const step: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '1.5rem 1fr',
  gap: 'var(--space-sm)',
  alignItems: 'start',
}

const number: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '1.5rem',
  height: '1.5rem',
  borderRadius: '50%',
  fontFamily: 'var(--font-mono)',
  fontSize: 'var(--text-xs)',
  fontWeight: 'var(--font-weight-medium)' as CSSProperties['fontWeight'],
  color: 'var(--color-foreground-tint-1)',
  border: 'var(--border-hairline)',
  background: 'var(--surface-card)',
}

const stepTitle: CSSProperties = { margin: 0, fontWeight: 'var(--font-weight-medium)' as CSSProperties['fontWeight'], fontSize: 'var(--text-md)', lineHeight: 1.2 }

const command: CSSProperties = {
  margin: 'var(--space-sm) 0 0',
  padding: 'var(--space-sm) var(--space-md)',
  overflowX: 'auto',
  fontFamily: 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)',
  fontSize: 'var(--text-xs)',
  lineHeight: 1.5,
  color: 'var(--color-foreground)',
  background: 'var(--color-background-shade-1)',
  borderRadius: 'var(--radius-element)',
}

/* Ways to get going, side by side, each a numbered list of steps with the
   command to run where there is one. */
function SetupPaths({ paths }: { paths: SetupPath[] }) {
  return (
    <div style={grid}>
      {paths.map((path) => (
        <Section key={path.title} title={path.title}>
          <div>
            <p style={{ margin: '0 0 var(--space-md)', fontSize: 'var(--text-sm)', ...muted }}>{path.lead}</p>
            <ol style={steps}>
              {path.steps.map((each, index) => (
                <li key={each.title} style={step}>
                  <span style={number} aria-hidden="true">{index + 1}</span>
                  <div style={{ minWidth: 0 }}>
                    <h3 style={stepTitle}>{each.title}</h3>
                    <p style={{ margin: 'var(--space-xs) 0 0', fontSize: 'var(--text-sm)', ...muted }}>{each.body}</p>
                    {each.command ? <pre style={command}>{each.command}</pre> : null}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </Section>
      ))}
    </div>
  )
}

export { SetupPaths }
