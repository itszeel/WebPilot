import { useState } from 'react'
import type { ProfileDTO, WorkflowDTO } from '@webpilot/shared'
import { Clock, Code2, Play, Plus } from 'lucide-react'
import { api } from '@/api/client'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'

interface Props {
  workflows: WorkflowDTO[]
  profiles: ProfileDTO[]
  onRefresh: () => Promise<void>
  onRunStarted: (runId: number) => void
}

const NEW_WORKFLOW_TEMPLATE = {
  name: 'Custom Portal Workflow',
  description: 'Multi-step Playwright workflow',
  target_url: 'http://localhost:5174',
  session_name: 'custom_session',
  schedule_cron: '*/15 * * * *',
  schedule_enabled: false,
  steps: [
    {
      step_order: 1,
      name: 'Open Portal',
      action_type: 'goto',
      locator_chain: [],
      input_template: 'http://localhost:5174',
    },
  ],
}

export function WorkflowsPage({ workflows, profiles, onRefresh, onRunStarted }: Props) {
  const [selectedProfiles, setSelectedProfiles] = useState<Record<number, string>>({})
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [jsonText, setJsonText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)

  const openEditor = (wf?: WorkflowDTO) => {
    setError(null)
    if (wf) {
      setEditingId(wf.id)
      setJsonText(
        JSON.stringify(
          {
            name: wf.name,
            description: wf.description,
            target_url: wf.target_url,
            session_name: wf.session_name,
            schedule_cron: wf.schedule_cron,
            schedule_enabled: wf.schedule_enabled,
            steps: wf.steps,
          },
          null,
          2
        )
      )
    } else {
      setEditingId(null)
      setJsonText(JSON.stringify(NEW_WORKFLOW_TEMPLATE, null, 2))
    }
    setEditorOpen(true)
  }

  const saveWorkflow = async () => {
    setError(null)
    try {
      const parsed = JSON.parse(jsonText) as unknown
      if (editingId === null) {
        await api.createWorkflow(parsed)
      } else {
        await api.updateWorkflow(editingId, parsed)
      }
      setEditorOpen(false)
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid workflow JSON')
    }
  }

  const toggleSchedule = async (wf: WorkflowDTO) => {
    setError(null)
    try {
      await api.updateWorkflow(wf.id, {
        name: wf.name,
        description: wf.description,
        target_url: wf.target_url,
        session_name: wf.session_name,
        schedule_cron: wf.schedule_cron || '*/15 * * * *',
        schedule_enabled: !wf.schedule_enabled,
        steps: wf.steps,
      })
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle schedule')
    }
  }

  const handleRun = async (wf: WorkflowDTO) => {
    setBusyId(wf.id)
    setError(null)
    try {
      const pidRaw = selectedProfiles[wf.id]
      const pid = pidRaw ? Number(pidRaw) : profiles[0]?.id ?? null
      const run = await api.triggerRun(wf.id, pid)
      onRunStarted(run.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start run')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold tracking-tight">Automation Workflows</h2>
          <p className="text-xs text-muted-foreground">
            Deterministic Playwright step chains with cached self-healing and cron scheduling.
          </p>
        </div>
        <Button size="sm" className="gap-1.5" onClick={() => openEditor()}>
          <Plus className="h-3.5 w-3.5" />
          New Workflow JSON
        </Button>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4">
        {workflows.map((wf) => (
          <Card key={wf.id}>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <CardTitle className="text-sm font-semibold">{wf.name}</CardTitle>
                    <Badge variant="outline" className="font-mono text-[11px]">
                      {wf.steps.length} steps
                    </Badge>
                    {wf.steps.some((s) => s.healed_locator) && (
                      <Badge className="bg-blue-600 text-[11px] text-white">Healed Cache</Badge>
                    )}
                  </div>
                  <CardDescription className="text-xs">{wf.description}</CardDescription>
                  <div className="font-mono text-[11px] text-muted-foreground">
                    Target: {wf.target_url} · Session: {wf.session_name}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant={wf.schedule_enabled ? 'secondary' : 'outline'}
                    className="gap-1 text-xs"
                    onClick={() => toggleSchedule(wf)}
                  >
                    <Clock className="h-3.5 w-3.5" />
                    {wf.schedule_enabled ? `Scheduled (${wf.schedule_cron})` : 'Schedule Off'}
                  </Button>
                  <Button size="sm" variant="outline" className="gap-1" onClick={() => openEditor(wf)}>
                    <Code2 className="h-3.5 w-3.5" />
                    JSON
                  </Button>
                </div>
              </div>
            </CardHeader>

            <CardContent className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">Profile context:</span>
                <select
                  value={selectedProfiles[wf.id] ?? String(profiles[0]?.id ?? '')}
                  onChange={(e) =>
                    setSelectedProfiles((prev) => ({ ...prev, [wf.id]: e.target.value }))
                  }
                  className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                >
                  <option value="">None</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <Button
                size="sm"
                className="gap-1.5"
                disabled={busyId === wf.id}
                onClick={() => handleRun(wf)}
              >
                <Play className="h-3.5 w-3.5" />
                {busyId === wf.id ? 'Launching...' : 'Run Workflow'}
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>

      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editingId === null ? 'Create Workflow' : 'Edit Workflow JSON'}</DialogTitle>
            <DialogDescription>
              Edit workflow metadata, cron schedule, and step locator chains.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            className="h-80 font-mono text-xs"
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditorOpen(false)}>
              Cancel
            </Button>
            <Button onClick={saveWorkflow}>Save Workflow</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
