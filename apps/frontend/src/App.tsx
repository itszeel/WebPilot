import { useCallback, useEffect, useState } from 'react'
import type {
  AutofillLogDTO,
  ProfileDTO,
  SecretSummaryDTO,
  WorkflowDTO,
  WorkflowRunDTO,
} from '@webpilot/shared'
import { Activity, Bot, Database, ExternalLink, RefreshCw, Workflow } from 'lucide-react'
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

export function App() {
  const [section, setSection] = useState<Section>(() => readSectionFromUrl())
  const [workflows, setWorkflows] = useState<WorkflowDTO[]>([])
  const [runs, setRuns] = useState<WorkflowRunDTO[]>([])
  const [profiles, setProfiles] = useState<ProfileDTO[]>([])
  const [secrets, setSecrets] = useState<SecretSummaryDTO[]>([])
  const [autofillLogs, setAutofillLogs] = useState<AutofillLogDTO[]>([])
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const navigateSection = (next: Section) => {
    setSection(next)
    const url = new URL(window.location.href)
    url.searchParams.set('tab', next)
    window.history.replaceState({}, '', url.toString())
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

  const countFmt = new Intl.NumberFormat()

  return (
    <div className="min-h-screen bg-background text-foreground lg:flex lg:h-screen lg:overflow-hidden">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-1.5 focus:text-xs focus:font-medium focus:text-primary-foreground"
      >
        Skip to main content
      </a>

      <aside className="flex w-full shrink-0 flex-col justify-between border-b border-sidebar-border bg-sidebar p-4 lg:h-screen lg:w-60 lg:border-r lg:border-b-0">
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <Bot className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <div className="text-sm font-semibold tracking-tight text-foreground">WebPilot</div>
                <div className="flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${
                      error ? 'bg-red-500' : 'bg-emerald-500'
                    }`}
                  />
                  <span>{error ? 'Offline' : 'Connected'}</span>
                </div>
              </div>
            </div>
            <Button
              size="icon-xs"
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
          </div>

          <nav aria-label="Primary navigation" className="grid grid-cols-3 gap-1.5 lg:flex lg:flex-col">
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
                  className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-xs font-medium transition-colors ${
                    active
                      ? 'border-[#BFDBFE] bg-background text-[#0070F3] shadow-2xs'
                      : 'border-transparent text-muted-foreground hover:bg-sidebar-accent hover:text-foreground'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="lg:hidden">{item.shortLabel}</span>
                    <span className="hidden truncate lg:inline">{item.label}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                    {countFmt.format(item.count)}
                  </span>
                </button>
              )
            })}
          </nav>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-sidebar-border pt-3 lg:flex-col lg:items-stretch">
          <div className="hidden font-mono text-[10px] font-medium tracking-wider text-muted-foreground uppercase lg:block">
            Live Sandboxes
          </div>
          <a
            href="http://localhost:5174"
            target="_blank"
            rel="noreferrer"
            className="flex flex-1 items-center justify-between rounded-md border border-border bg-card px-2.5 py-1.5 text-xs text-foreground transition-colors hover:border-[#0070F3] hover:text-[#0070F3]"
          >
            <span className="truncate">Mock Portal</span>
            <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          </a>
          <a
            href="http://localhost:5174/?broken=1"
            target="_blank"
            rel="noreferrer"
            className="flex flex-1 items-center justify-between rounded-md border border-border bg-card px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:border-[#0070F3] hover:text-[#0070F3]"
          >
            <span className="truncate font-mono text-[11px]">?broken=1 Demo</span>
            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
          </a>
        </div>
      </aside>

      <main
        id="main-content"
        className="flex min-w-0 flex-1 flex-col bg-background p-4 sm:p-6 lg:h-screen lg:overflow-hidden"
      >
        <div className="flex min-h-0 w-full max-w-[1600px] flex-1 flex-col gap-4 self-center">
          {error && (
            <Alert
              role="status"
              aria-live="polite"
              variant="destructive"
              className="shrink-0 border-red-200 bg-red-50 text-red-700"
            >
              <AlertDescription className="text-xs">{error}</AlertDescription>
            </Alert>
          )}

          {section === 'automations' && (
            <AutomationsPage
              workflows={workflows}
              runs={runs}
              profiles={profiles}
              onRefresh={refreshAll}
            />
          )}

          {section === 'vault' && (
            <DataVaultPage profiles={profiles} secrets={secrets} onRefresh={refreshAll} />
          )}

          {section === 'logs' && <AutofillLogsPage logs={autofillLogs} />}
        </div>
      </main>
    </div>
  )
}

export default App
