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

export function App() {
  const [section, setSection] = useState<Section>('automations')
  const [workflows, setWorkflows] = useState<WorkflowDTO[]>([])
  const [runs, setRuns] = useState<WorkflowRunDTO[]>([])
  const [profiles, setProfiles] = useState<ProfileDTO[]>([])
  const [secrets, setSecrets] = useState<SecretSummaryDTO[]>([])
  const [autofillLogs, setAutofillLogs] = useState<AutofillLogDTO[]>([])
  const [error, setError] = useState<string | null>(null)

  const refreshAll = useCallback(async () => {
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
          : 'Failed to connect to backend.'
      )
    }
  }, [])

  useEffect(() => {
    void refreshAll()
  }, [refreshAll])

  const navItems: Array<{ id: Section; label: string; icon: typeof Workflow; count: number }> = [
    { id: 'automations', label: 'Automations', icon: Workflow, count: workflows.length },
    { id: 'vault', label: 'Data & Vault', icon: Database, count: profiles.length + secrets.length },
    { id: 'logs', label: 'Extension Logs', icon: Activity, count: autofillLogs.length },
  ]

  return (
    <div className="min-h-screen bg-background text-foreground md:grid md:grid-cols-[230px_1fr]">
      <aside className="flex flex-col justify-between border-b border-sidebar-border bg-sidebar p-4 md:min-h-screen md:border-r md:border-b-0">
        <div className="space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
                <Bot className="h-4 w-4" />
              </div>
              <div>
                <div className="text-sm font-semibold tracking-tight">WebPilot</div>
                <div className="font-mono text-[10px] text-muted-foreground">Console</div>
              </div>
            </div>
            <Button size="icon-xs" variant="ghost" onClick={() => void refreshAll()}>
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>

          <nav className="grid grid-cols-3 gap-1.5 md:flex md:flex-col">
            {navItems.map((item) => {
              const Icon = item.icon
              const active = section === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`flex items-center justify-between gap-1 rounded-md px-2 py-2 text-xs font-medium transition ${
                    active
                      ? 'bg-primary/15 text-[#828FFF] ring-1 ring-primary/30'
                      : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5 truncate">
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[10px] opacity-75">{item.count}</span>
                </button>
              )
            })}
          </nav>
        </div>

        <div className="mt-4 hidden border-t border-sidebar-border pt-3 md:block">
          <a
            href="http://localhost:5174"
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between rounded-md border border-border bg-card px-2.5 py-2 text-xs text-muted-foreground transition hover:text-foreground"
          >
            <span>Open Mock Portal</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </aside>

      <main className="min-w-0 p-4 sm:p-6 lg:p-8">
        <div className="mx-auto max-w-6xl space-y-5">
          {error && (
            <Alert variant="destructive" className="border-red-500/40 bg-red-500/10">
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
