import { useCallback, useEffect, useState } from 'react'
import type {
  AutofillLogDTO,
  ProfileDTO,
  SecretSummaryDTO,
  WorkflowDTO,
  WorkflowRunDTO,
} from '@webpilot/shared'
import { Bot, RefreshCw } from 'lucide-react'
import { api } from '@/api/client'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AutofillLogsPage } from '@/pages/AutofillLogsPage'
import { ProfilesPage } from '@/pages/ProfilesPage'
import { RunTimelinePage } from '@/pages/RunTimelinePage'
import { SecretsPage } from '@/pages/SecretsPage'
import { WorkflowsPage } from '@/pages/WorkflowsPage'

export function App() {
  const [tab, setTab] = useState('workflows')
  const [workflows, setWorkflows] = useState<WorkflowDTO[]>([])
  const [runs, setRuns] = useState<WorkflowRunDTO[]>([])
  const [profiles, setProfiles] = useState<ProfileDTO[]>([])
  const [secrets, setSecrets] = useState<SecretSummaryDTO[]>([])
  const [autofillLogs, setAutofillLogs] = useState<AutofillLogDTO[]>([])
  const [activeRunId, setActiveRunId] = useState<number | null>(null)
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

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-background">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Bot className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold tracking-tight">WebPilot</span>
            <Badge variant="secondary" className="font-mono text-[11px]">
              Control Plane
            </Badge>
          </div>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => void refreshAll()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-6 py-6">
        {error && (
          <Alert variant="destructive">
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}

        <Tabs value={tab} onValueChange={setTab} className="space-y-4">
          <TabsList>
            <TabsTrigger value="workflows">Workflows ({workflows.length})</TabsTrigger>
            <TabsTrigger value="timeline">Run Timeline ({runs.length})</TabsTrigger>
            <TabsTrigger value="profiles">Profiles ({profiles.length})</TabsTrigger>
            <TabsTrigger value="secrets">Secrets ({secrets.length})</TabsTrigger>
            <TabsTrigger value="autofill">Autofill Logs ({autofillLogs.length})</TabsTrigger>
          </TabsList>

          <TabsContent value="workflows">
            <WorkflowsPage
              workflows={workflows}
              profiles={profiles}
              onRefresh={refreshAll}
              onRunStarted={(runId) => {
                setActiveRunId(runId)
                setTab('timeline')
                void refreshAll()
              }}
            />
          </TabsContent>

          <TabsContent value="timeline">
            <RunTimelinePage
              runs={runs}
              activeRunId={activeRunId}
              onSelectRun={setActiveRunId}
              onRefresh={refreshAll}
            />
          </TabsContent>

          <TabsContent value="profiles">
            <ProfilesPage profiles={profiles} onRefresh={refreshAll} />
          </TabsContent>

          <TabsContent value="secrets">
            <SecretsPage secrets={secrets} onRefresh={refreshAll} />
          </TabsContent>

          <TabsContent value="autofill">
            <AutofillLogsPage logs={autofillLogs} />
          </TabsContent>
        </Tabs>
      </main>
    </div>
  )
}

export default App
