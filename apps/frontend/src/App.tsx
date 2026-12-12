import { useCallback, useEffect, useState } from 'react'
import type {
  AutofillLogDTO,
  ProfileDTO,
  SecretSummaryDTO,
  WorkflowDTO,
  WorkflowRunDTO,
} from '@webpilot/shared'
import { Activity, Database, ExternalLink, Plus, RefreshCw, Workflow } from 'lucide-react'
import { api } from '@/api/client'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { AutofillLogsPage } from '@/pages/AutofillLogsPage'
import { AutomationsPage } from '@/pages/AutomationsPage'
import { DataVaultPage } from '@/pages/DataVaultPage'

type Section = 'automations' | 'vault' | 'logs'

function readSectionFromUrl(): Section {
  const param = new URLSearchParams(window.location.search).get('tab')
  if (param === 'vault' || param === 'logs') return param
  return 'automations'
}

const numFmt = new Intl.NumberFormat()

export function App() {
  const [section, setSection] = useState<Section>(() => readSectionFromUrl())
  const [workflows, setWorkflows] = useState<WorkflowDTO[]>([])
  const [runs, setRuns] = useState<WorkflowRunDTO[]>([])
  const [profiles, setProfiles] = useState<ProfileDTO[]>([])
  const [secrets, setSecrets] = useState<SecretSummaryDTO[]>([])
  const [autofillLogs, setAutofillLogs] = useState<AutofillLogDTO[]>([])
  const [refreshing, setRefreshing] = useState(false)
  const [newWorkflowNonce, setNewWorkflowNonce] = useState(0)
  const [error, setError] = useState<string | null>(null)

  const navigateSection = (next: Section) => {
    setSection(next)
    const url = new URL(window.location.href)
    url.searchParams.set('tab', next)
    window.history.replaceState({}, '', url.toString())
    window.scrollTo({ top: 0 })
  }

  useEffect(() => {
    const onPop = () => setSection(readSectionFromUrl())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const refreshAll = useCallback(async () => {
    setRefreshing(true)
    try {
      setError(null)
      const [wfs, rns, profs, secs, logs] = await Promise.all([
        api.listWorkflows(),
        api.listRuns(),
        api.listProfiles(),
        api.listSecrets(),
        api.listAutofillLogs(),
      ])
      setWorkflows(wfs)
      setRuns(rns)
      setProfiles(profs)
      setSecrets(secs)
      setAutofillLogs(logs)
    } catch (err) {
      setError(
        err instanceof Error
          ? `Backend unreachable (${err.message}). Start FastAPI on port 8000.`
          : 'Failed to connect to backend on port 8000.'
      )
    } finally {
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void refreshAll()
  }, [refreshAll])

  const navItems: Array<{
    id: Section
    label: string
    shortLabel: string
    icon: typeof Workflow
    count: number
  }> = [
    {
      id: 'automations',
      label: 'Automations',
      shortLabel: 'Flows',
      icon: Workflow,
      count: workflows.length,
    },
    {
      id: 'vault',
      label: 'Data & Vault',
      shortLabel: 'Vault',
      icon: Database,
      count: profiles.length + secrets.length,
    },
    {
      id: 'logs',
      label: 'Extension Logs',
      shortLabel: 'Logs',
      icon: Activity,
      count: autofillLogs.length,
    },
  ]

  const triggerNewWorkflow = () => {
    navigateSection('automations')
    setNewWorkflowNonce((n) => n + 1)
  }

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-1.5 focus:text-xs focus:font-medium focus:text-primary-foreground"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2">
            <div className="flex items-center gap-2.5">
              <svg viewBox="0 0 32 32" fill="none" className="h-7 w-7 shrink-0" aria-hidden="true">
                <rect width="32" height="32" rx="8" fill="#171717" />
                <path
                  d="M9.5 10.5L23 15.2L16.8 17.5L14.5 23.5L9.5 10.5Z"
                  stroke="#FFFFFF"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
                <circle cx="21.5" cy="10.5" r="2.2" fill="#0070F3" />
              </svg>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold tracking-tight text-foreground">
                  WebPilot
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                    error
                      ? 'border-red-200 bg-red-50 text-red-700'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${error ? 'bg-red-500' : 'bg-emerald-500'}`}
                  />
                  {error ? 'Offline' : 'Ready'}
                </span>
              </div>
            </div>

            <nav aria-label="Primary navigation" className="flex flex-wrap items-center gap-1">
              {navItems.map((item) => {
                const Icon = item.icon
                const active = section === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-label={item.label}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => navigateSection(item.id)}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[#EFF6FF] text-[#0070F3]'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="sm:hidden">{item.shortLabel}</span>
                    <span className="hidden sm:inline">{item.label}</span>
                    <span className="rounded bg-background/80 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                      {numFmt.format(item.count)}
                    </span>
                  </button>
                )
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <a
              href="http://localhost:5174"
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-[#0070F3] hover:text-[#0070F3]"
            >
              <span>Mock Portal</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
            <Button
              size="icon-sm"
              variant="outline"
              aria-label="Refresh workspace data"
              disabled={refreshing}
              onClick={() => void refreshAll()}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </Button>
            <Button size="sm" className="gap-1.5" onClick={triggerNewWorkflow}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">New Workflow</span>
            </Button>
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
        {error && (
          <Alert
            role="status"
            aria-live="polite"
            variant="destructive"
            className="border-red-200 bg-red-50 text-red-700"
          >
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}

        {section === 'automations' && (
          <AutomationsPage
            workflows={workflows}
            runs={runs}
            profiles={profiles}
            newWorkflowNonce={newWorkflowNonce}
            onRefresh={refreshAll}
          />
        )}

        {section === 'vault' && (
          <DataVaultPage profiles={profiles} secrets={secrets} onRefresh={refreshAll} />
        )}

        {section === 'logs' && <AutofillLogsPage logs={autofillLogs} />}
      </main>
    </div>
  )
}

export default App
