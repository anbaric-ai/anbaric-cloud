import { useEffect, useState } from 'react'

import { Alert } from '@anbaric/design-system/components/Alert'
import { Badge } from '@anbaric/design-system/components/Badge'
import { Button } from '@anbaric/design-system/components/Button'
import { Card } from '@anbaric/design-system/components/Card'
import { EmptyState } from '@anbaric/design-system/components/EmptyState'
import { LineChart } from '@anbaric/design-system/components/LineChart'
import { Section } from '@anbaric/design-system/components/Section'
import { Skeleton } from '@anbaric/design-system/components/Skeleton'
import { Table } from '@anbaric/design-system/components/Table'

interface ModelLabel {
  label: string
  version: string
  labelledAt: string
}

interface ModelSummary {
  model: string
  versions: number
  latest?: string
  labels: ModelLabel[]
}

interface AppModels {
  app: string
  models: ModelSummary[]
  error?: string
}

interface ModelVersion {
  version: string
  dataset: string
  datasetVersion: string
  createdAt: string
  metrics?: {
    final: Record<string, number>
    history: Record<string, Array<{ step: number; value: number }>>
  }
}

interface ModelVersions {
  versions: ModelVersion[]
  labels: ModelLabel[]
}

const DEFAULT_LABEL = 'default'

// The metrics people look for first, in the order they read them.
const FAMILIAR = ['accuracy', 'precision', 'recall', 'f1', 'auc', 'loss', 'mean_reward']

const MAX_METRIC_COLUMNS = 5

const formatMetric = (value: number) => Number(value.toPrecision(3)).toString()

const modelPath = (app: string, model: string) => `/api/v2/ml/${encodeURIComponent(app)}/${encodeURIComponent(model)}`

/* The metrics worth a column: those most versions reported, familiar ones
   first, the held-out ("val_") form of a metric beside its own. */
const metricColumns = (versions: ModelVersion[]): string[] => {
  const counts = new Map<string, number>()
  for (const version of versions) {
    for (const name of Object.keys(version.metrics?.final ?? {})) counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  const rank = (name: string) => {
    const base = name.replace(/^val_/, '')
    const familiar = FAMILIAR.indexOf(base)
    return [familiar < 0 ? FAMILIAR.length : familiar, -(counts.get(name) ?? 0), base, name.startsWith('val_') ? 1 : 0] as const
  }
  return [...counts.keys()]
    .sort((left, right) => {
      const [a, b] = [rank(left), rank(right)]
      return a[0] - b[0] || a[1] - b[1] || a[2].localeCompare(b[2]) || a[3] - b[3]
    })
    .slice(0, MAX_METRIC_COLUMNS)
}

/* One chart per metric, with its held-out form on the same chart: loss and
   val_loss share a scale, loss and accuracy do not. */
const curvesOf = (version: ModelVersion) => {
  const history = version.metrics?.history ?? {}
  const families = new Map<string, string[]>()
  for (const name of Object.keys(history)) {
    if ((history[name]?.length ?? 0) < 2) continue
    const base = name.replace(/^val_/, '')
    families.set(base, [...(families.get(base) ?? []), name].sort((left, right) => left.length - right.length))
  }
  return [...families.entries()].map(([base, names]) => ({
    base,
    series: names.map((name) => ({ label: name, points: history[name].map((point) => ({ x: point.step, y: point.value })) })),
  }))
}

function VersionCurves({ version }: { version: ModelVersion }) {
  const curves = curvesOf(version)

  if (curves.length === 0) {
    return (
      <p style={{ margin: 0, color: 'var(--color-foreground-tint-2)', fontSize: 'var(--text-sm)' }}>
        This version reported no metric more than once, so there is no curve to draw.
      </p>
    )
  }

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(18rem, 1fr))', gap: 'var(--space-lg)' }}>
      {curves.map((curve) => (
        <div key={curve.base}>
          <h4 style={{ margin: '0 0 var(--space-sm)', fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-medium)' }}>{curve.base}</h4>
          <LineChart series={curve.series} aria-label={`${curve.base} of version ${version.version} over its training steps`} />
        </div>
      ))}
    </div>
  )
}

function ModelCard({ app, summary }: { app: string; summary: ModelSummary }) {
  const [open, setOpen] = useState(false)
  const [detail, setDetail] = useState<ModelVersions | undefined>(undefined)
  const [selected, setSelected] = useState<string | undefined>(undefined)
  const [problem, setProblem] = useState<string | undefined>(undefined)
  const [saving, setSaving] = useState(false)

  const load = async () => {
    const response = await fetch(modelPath(app, summary.model))
    if (!response.ok) {
      setProblem('Could not load this model’s versions — try again in a moment.')
      return
    }
    setDetail(await response.json())
  }

  useEffect(() => {
    if (open && !detail) void load()
  }, [open])

  const setDefault = async (version: string | null) => {
    setSaving(true)
    setProblem(undefined)
    const response = await fetch(modelPath(app, summary.model), {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ defaultVersion: version }),
    })
    setSaving(false)
    if (!response.ok) {
      setProblem('The default could not be changed — try again in a moment.')
      return
    }
    setDetail(await response.json())
  }

  const labels = detail?.labels ?? summary.labels
  const pinned = labels.find((label) => label.label === DEFAULT_LABEL)?.version
  const inUse = pinned ?? detail?.versions.at(-1)?.version ?? summary.latest
  const versions = [...(detail?.versions ?? [])].reverse()
  const columns = metricColumns(versions)
  const chosen = versions.find((version) => version.version === selected)

  return (
    <Card
      title={summary.model}
      subtitle={`${summary.versions} ${summary.versions === 1 ? 'version' : 'versions'} · ${
        pinned ? `default is ${pinned}` : 'uses the latest version'
      }`}
      actions={
        <Button variant="ghost" onClick={() => setOpen(!open)}>
          {open ? 'Hide versions' : 'Show versions'}
        </Button>
      }
    >
      {open && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-lg)' }}>
          {problem && <Alert variant="danger">{problem}</Alert>}
          {!detail ? (
            <Skeleton lines={3} />
          ) : (
            <>
              <Table
                label={`Versions of ${summary.model}`}
                rows={versions}
                rowKey={(version) => version.version}
                onRowClick={(version) => setSelected(version.version === selected ? undefined : version.version)}
                columns={[
                  { id: 'version', header: 'Version', primary: true, mono: true, cell: (version) => version.version },
                  {
                    id: 'trained',
                    header: 'Trained',
                    muted: true,
                    cell: (version) => new Date(version.createdAt).toLocaleString(),
                  },
                  {
                    id: 'dataset',
                    header: 'Dataset',
                    muted: true,
                    hideWhenStacked: true,
                    cell: (version) => `${version.dataset} · ${version.datasetVersion}`,
                  },
                  ...columns.map((name) => ({
                    id: `metric-${name}`,
                    header: name,
                    mono: true,
                    align: 'right' as const,
                    cell: (version: ModelVersion) => {
                      const value = version.metrics?.final[name]
                      return value === undefined ? '—' : formatMetric(value)
                    },
                  })),
                  {
                    id: 'labels',
                    header: 'Labels',
                    cell: (version) => (
                      <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 'var(--space-xs)' }}>
                        {version.version === inUse && <Badge tone="primary">in use</Badge>}
                        {labels
                          .filter((label) => label.version === version.version)
                          .map((label) => (
                            <Badge key={label.label} tone="outline">
                              {label.label}
                            </Badge>
                          ))}
                      </span>
                    ),
                  },
                  {
                    id: 'default',
                    header: '',
                    align: 'right',
                    cell: (version) =>
                      version.version === pinned ? (
                        <Button variant="ghost" disabled={saving} onClick={(event) => (event.stopPropagation(), void setDefault(null))}>
                          Use latest
                        </Button>
                      ) : (
                        <Button variant="secondary" disabled={saving} onClick={(event) => (event.stopPropagation(), void setDefault(version.version))}>
                          Make default
                        </Button>
                      ),
                  },
                ]}
              />
              {chosen ? (
                <Section title="Training curves">
                  <p style={{ margin: '0 0 var(--space-md)', color: 'var(--color-foreground-tint-2)', fontSize: 'var(--text-sm)' }}>
                    Version <code>{chosen.version}</code>, as its training reported them.
                  </p>
                  <VersionCurves version={chosen} />
                </Section>
              ) : (
                versions.length > 0 && (
                  <p style={{ margin: 0, color: 'var(--color-foreground-tint-2)', fontSize: 'var(--text-sm)' }}>
                    Choose a version to see its training curves.
                  </p>
                )
              )}
            </>
          )}
        </div>
      )}
    </Card>
  )
}

/* The machine learning models the tenant's apps have trained through Anbaric
   Extended Services: each model's versions with the metrics their training
   reported, and which version the app's inference uses. Making a version the
   default moves the app onto it within a minute, without a deploy. */
function MachineLearningPage() {
  const [apps, setApps] = useState<AppModels[] | undefined>(undefined)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    void fetch('/api/v2/ml')
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status))
        setApps(await response.json())
      })
      .catch(() => setFailed(true))
  }, [])

  if (failed) {
    return (
      <Alert variant="danger" title="Could not load the models">
        Machine learning is only available on Anbaric Cloud. If this tenant is hosted there, try reloading the page.
      </Alert>
    )
  }

  if (!apps) return <Skeleton lines={4} />

  if (apps.length === 0) {
    return (
      <EmptyState icon="model_training" title="No models yet">
        Apps train models with <code>anbaric-extended-services</code>; each version they train appears here, with the
        metrics its training reported.
      </EmptyState>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-xl)' }}>
      {apps.map((app) => (
        <Section key={app.app} title={app.app}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-md)' }}>
            {app.error && <Alert variant="danger">This app’s models could not be loaded: {app.error}</Alert>}
            {app.models.map((summary) => (
              <ModelCard key={summary.model} app={app.app} summary={summary} />
            ))}
          </div>
        </Section>
      ))}
    </div>
  )
}

export { MachineLearningPage }
