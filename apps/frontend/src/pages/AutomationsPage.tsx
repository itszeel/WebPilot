import { useEffect, useState } from 'react'
import type { LocatorSpec, LocatorStrategy, ProfileDTO, WorkflowDTO, WorkflowRunDTO } from '@webpilot/shared'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Code2,
  Hand,
  Play,
  Plus,
  ShieldAlert,
  Sparkles,
} from 'lucide-react'
import { api, subscribeRunEvents } from '@/api/client'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'

interface Props {
  workflows: WorkflowDTO[]
  runs: WorkflowRunDTO[]
  profiles: ProfileDTO[]
  onRefresh: () => Promise<void>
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

function formatLocator(spec: Record<string, unknown> | LocatorSpec | null | undefined): string {
  if (!spec) return '—'
  const s = spec as LocatorSpec
  return s.role ? `${s.strategy}:${s.role}("${s.value}")` : `${s.strategy}: "${s.value}"`
}

export function AutomationsPage({ workflows, runs, profiles, onRefresh }: Props) {
  const [selectedWfId, setSelectedWfId] = useState<number | null>(null)
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null)
  const [selectedProfileId, setSelectedProfileId] = useState<string | undefined>(undefined)
  const [runDetail, setRunDetail] = useState<WorkflowRunDTO | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [jsonText, setJsonText] = useState('')
  const [overrideStrategy, setOverrideStrategy] = useState<LocatorStrategy>('css')
  const [overrideValue, setOverrideValue] = useState('')
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [editorError, setEditorError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const defaultWf = workflows.find((w) => w.target_url.includes('localhost:5174')) ?? workflows[0]
  const activeWf = workflows.find((w) => w.id === selectedWfId) ?? defaultWf ?? null
  const wfRuns = activeWf ? runs.filter((r) => r.workflow_id === activeWf.id) : []
  const activeRunSummary = wfRuns.find((r) => r.id === selectedRunId) ?? wfRuns[0] ?? null
  const activeRunId = activeRunSummary?.id ?? null

  const effectiveProfileId =
    selectedProfileId === undefined ? String(profiles[0]?.id ?? '') : selectedProfileId

  useEffect(() => {
    if (!activeRunId) {
      setRunDetail(null)
      return
    }
    let cancelled = false
    const loadRun = async () => {
      try {
        const d = await api.getRun(activeRunId)
        if (!cancelled) setRunDetail(d)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load run')
      }
    }
    void loadRun()

    const isTerminal =
      activeRunSummary?.status === 'COMPLETED' ||
      activeRunSummary?.status === 'FAILED' ||
      activeRunSummary?.status === 'ABORTED'
    if (isTerminal) {
      return () => {
        cancelled = true
      }
    }

    const unsubscribe = subscribeRunEvents(activeRunId, () => {
      void loadRun()
      void onRefresh()
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [activeRunId, activeRunSummary?.status, onRefresh])

  const openEditor = (wf?: WorkflowDTO) => {
    setError(null)
    setEditorError(null)
    if (wf) {
      setEditingId(wf.id)
      setJsonText(
        JSON.stringify(
          {
            name: wf.name,
            description: wf.description,
            target_url: wf.target_url,
            session_name: wf.session_name,
            headless: wf.headless,
            schedule_cron: wf.schedule_cron,
            schedule_enabled: wf.schedule_enabled,
            max_step_repairs: wf.max_step_repairs,
            max_run_failures: wf.max_run_failures,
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
    setEditorError(null)
    try {
      const parsed = JSON.parse(jsonText) as unknown
      const saved =
        editingId === null
          ? await api.createWorkflow(parsed)
          : await api.updateWorkflow(editingId, parsed)
      setSelectedWfId(saved.id)
      setEditorOpen(false)
      await onRefresh()
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : 'Invalid workflow JSON')
    }
  }

  const launchRun = async (label: string, targetOverride?: string | null) => {
    if (!activeWf) return
    setBusyAction(label)
    setError(null)
    try {
      const pid = effectiveProfileId ? Number(effectiveProfileId) : null
      const created = await api.triggerRun(activeWf.id, pid, targetOverride)
      setSelectedRunId(created.id)
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start workflow run')
    } finally {
      setBusyAction(null)
    }
  }

  const toggleSchedule = async () => {
    if (!activeWf) return
    setError(null)
    try {
      await api.toggleSchedule(
        activeWf.id,
        !activeWf.schedule_enabled,
        activeWf.schedule_cron || '*/15 * * * *'
      )
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update schedule')
    }
  }

  const handleResume = async (action: 'retry_step' | 'mark_step_complete' | 'abort') => {
    if (!runDetail) return
    setError(null)
    try {
      const override =
        action === 'retry_step' && overrideValue.trim()
          ? { strategy: overrideStrategy, value: overrideValue.trim() }
          : null
      await api.resumeRun(runDetail.id, action, override)
      setOverrideValue('')
      setRunDetail(await api.getRun(runDetail.id))
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resume run')
    }
  }

  const isMockPortal = Boolean(activeWf?.target_url.includes('localhost:5174'))
  const baseMockUrl = activeWf?.target_url.split('?')[0] ?? 'http://localhost:5174'

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Automations</h1>
          <p className="text-xs text-muted-foreground">
            Run deterministic Playwright flows, trigger 1-click fault injection, and watch live self-healing.
          </p>
        </div>
        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => openEditor()}>
          <Plus className="h-3.5 w-3.5" />
          New Workflow
        </Button>
      </div>

      {error && (
        <Alert variant="destructive" className="border-red-500/40 bg-red-500/10">
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[270px_minmax(0,1fr)]">
        <div className="space-y-2">
          {workflows.map((wf) => {
            const active = wf.id === activeWf?.id
            const hasCache = wf.steps.some((s) => s.healed_locator || s.healed_pre_actions?.length)
            return (
              <button
                key={wf.id}
                type="button"
                onClick={() => {
                  setSelectedWfId(wf.id)
                  setSelectedRunId(null)
                }}
                className={`w-full rounded-lg border p-3 text-left transition ${
                  active
                    ? 'border-primary/70 bg-primary/10'
                    : 'border-border bg-card hover:bg-secondary/70'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-medium leading-snug text-foreground">
                    {wf.name}
                  </span>
                  <Badge variant="outline" className="shrink-0 font-mono text-[10px]">
                    {wf.steps.length}
                  </Badge>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {hasCache && (
                    <Badge className="bg-primary/20 text-[10px] text-[#828FFF] hover:bg-primary/20">
                      Healed Cache
                    </Badge>
                  )}
                  {wf.schedule_enabled && (
                    <Badge variant="secondary" className="font-mono text-[10px]">
                      {wf.schedule_cron}
                    </Badge>
                  )}
                </div>
              </button>
            )
          })}
        </div>

        {activeWf ? (
          <div className="min-w-0 space-y-4">
            <Card>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <CardTitle className="text-base">{activeWf.name}</CardTitle>
                    <CardDescription className="text-xs">{activeWf.description}</CardDescription>
                    <div className="font-mono text-[11px] text-muted-foreground">
                      {activeWf.target_url} · session: {activeWf.session_name}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant={activeWf.schedule_enabled ? 'secondary' : 'outline'}
                      className="gap-1.5 text-xs"
                      onClick={() => void toggleSchedule()}
                    >
                      <Clock className="h-3.5 w-3.5" />
                      {activeWf.schedule_enabled ? activeWf.schedule_cron : 'Schedule Off'}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5 text-xs"
                      onClick={() => openEditor(activeWf)}
                    >
                      <Code2 className="h-3.5 w-3.5" />
                      Advanced JSON
                    </Button>
                  </div>
                </div>
              </CardHeader>

              <Separator />

              <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-4">
                <div className="flex items-center gap-2">
                  <Label className="text-xs text-muted-foreground">Data Profile</Label>
                  <select
                    value={effectiveProfileId}
                    onChange={(e) => setSelectedProfileId(e.target.value)}
                    className="h-8 rounded-md border border-input bg-secondary px-2.5 text-xs text-foreground"
                  >
                    <option value="">None</option>
                    {profiles.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isMockPortal ? (
                    <>
                      <Button
                        size="sm"
                        className="gap-1.5"
                        disabled={busyAction !== null}
                        onClick={() => void launchRun('normal', baseMockUrl)}
                      >
                        <Play className="h-3.5 w-3.5" />
                        {busyAction === 'normal' ? 'Running...' : 'Run Normal'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5 border-[#5E6AD2]/50 text-[#828FFF] hover:bg-[#5E6AD2]/15"
                        disabled={busyAction !== null}
                        onClick={() => void launchRun('heal', `${baseMockUrl}/?broken=1`)}
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        {busyAction === 'heal' ? 'Healing...' : 'Test Self-Heal (?broken=1)'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5 border-amber-500/40 text-amber-400 hover:bg-amber-500/10"
                        disabled={busyAction !== null}
                        onClick={() => void launchRun('takeover', `${baseMockUrl}/?broken=2`)}
                      >
                        <ShieldAlert className="h-3.5 w-3.5" />
                        {busyAction === 'takeover' ? 'Starting...' : 'Test Takeover (?broken=2)'}
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      className="gap-1.5"
                      disabled={busyAction !== null}
                      onClick={() => void launchRun('run')}
                    >
                      <Play className="h-3.5 w-3.5" />
                      {busyAction === 'run' ? 'Running...' : 'Run Workflow'}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>

            {wfRuns.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-xs text-muted-foreground">Runs:</span>
                {wfRuns.slice(0, 8).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedRunId(r.id)}
                    className={`rounded-md border px-2.5 py-1 font-mono text-[11px] transition ${
                      r.id === activeRunId
                        ? 'border-primary bg-primary/20 text-[#828FFF]'
                        : 'border-border bg-card text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    #{r.id} · {r.status}
                  </button>
                ))}
              </div>
            )}

            {runDetail ? (
              <div className="space-y-4">
                <Card>
                  <CardHeader className="pb-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <CardTitle className="text-sm">Run #{runDetail.id}</CardTitle>
                        <CardDescription className="font-mono text-[11px]">
                          {runDetail.target_url_override || activeWf.target_url} · Tokens:{' '}
                          {runDetail.tokens_used} · Failures: {runDetail.failure_count}
                        </CardDescription>
                      </div>
                      <Badge
                        variant="outline"
                        className={`font-mono text-[11px] ${
                          runDetail.status === 'COMPLETED'
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                            : runDetail.status === 'WAITING_HUMAN'
                              ? 'border-amber-500/40 bg-amber-500/10 text-amber-400'
                              : runDetail.status === 'FAILED' || runDetail.status === 'ABORTED'
                                ? 'border-red-500/40 bg-red-500/10 text-red-400'
                                : 'border-[#5E6AD2]/50 bg-[#5E6AD2]/15 text-[#828FFF]'
                        }`}
                      >
                        {runDetail.status}
                      </Badge>
                    </div>
                  </CardHeader>

                  {runDetail.status === 'WAITING_HUMAN' && (
                    <CardContent className="space-y-3 border-t border-amber-500/30 bg-amber-500/5 pt-4">
                      <Alert className="border-amber-500/40 bg-amber-500/10">
                        <Hand className="h-4 w-4 text-amber-400" />
                        <AlertTitle className="text-amber-300">Human Takeover Required</AlertTitle>
                        <AlertDescription className="text-xs text-muted-foreground">
                          {runDetail.human_prompt}
                        </AlertDescription>
                      </Alert>

                      <div className="grid gap-3 sm:grid-cols-[130px_1fr]">
                        <div className="space-y-1">
                          <Label className="text-xs">Strategy</Label>
                          <select
                            value={overrideStrategy}
                            onChange={(e) => setOverrideStrategy(e.target.value as LocatorStrategy)}
                            className="h-8 w-full rounded-md border border-input bg-secondary px-2 text-xs"
                          >
                            <option value="css">css</option>
                            <option value="testid">testid</option>
                            <option value="role">role</option>
                            <option value="label">label</option>
                            <option value="text">text</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Manual Locator Override (Optional)</Label>
                          <Input
                            className="h-8 font-mono text-xs"
                            placeholder="#submit-v2 or Continue"
                            value={overrideValue}
                            onChange={(e) => setOverrideValue(e.target.value)}
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" onClick={() => void handleResume('retry_step')}>
                          Retry Step
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => void handleResume('mark_step_complete')}
                        >
                          Mark Done &amp; Continue
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => void handleResume('abort')}
                        >
                          Abort
                        </Button>
                      </div>
                    </CardContent>
                  )}

                  <CardContent className="space-y-2 border-t border-border pt-4">
                    {(runDetail.step_executions ?? []).map((exec) => {
                      const stepMeta = activeWf.steps.find((s) => s.id === exec.step_id)
                      return (
                        <div
                          key={exec.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-secondary/40 px-3 py-2 text-xs"
                        >
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              {exec.status === 'SUCCESS' && (
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                              )}
                              {exec.status === 'HEALED' && (
                                <Sparkles className="h-3.5 w-3.5 text-[#828FFF]" />
                              )}
                              {(exec.status === 'FAILED' || exec.status === 'PAUSED') && (
                                <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                              )}
                              <span className="font-medium">
                                {stepMeta ? `${stepMeta.step_order}. ${stepMeta.name}` : `Step #${exec.step_id}`}
                              </span>
                              <Badge variant="outline" className="font-mono text-[10px]">
                                {exec.status === 'SUCCESS' ? '0 tok' : exec.status}
                              </Badge>
                            </div>
                            {exec.used_locator && (
                              <div className="break-all font-mono text-[11px] text-muted-foreground">
                                {formatLocator(exec.used_locator)}
                              </div>
                            )}
                            {exec.error_message && (
                              <div className="text-[11px] text-red-400">{exec.error_message}</div>
                            )}
                          </div>
                          <div className="flex items-center gap-3 font-mono text-[11px] text-muted-foreground">
                            <span>{exec.duration_ms}ms</span>
                            {exec.screenshot_path && (
                              <a
                                className="text-[#828FFF] underline"
                                href={`/api/workflows/runs/${runDetail.id}/artifacts/${exec.screenshot_path}`}
                                target="_blank"
                                rel="noreferrer"
                              >
                                Screenshot
                              </a>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </CardContent>
                </Card>

                {(runDetail.repair_events ?? []).length > 0 && (
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm">Self-Healing Diffs</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {(runDetail.repair_events ?? []).map((rep) => (
                        <div
                          key={rep.id}
                          className="space-y-2 rounded-md border border-border bg-secondary/40 p-3 text-xs"
                        >
                          <div className="flex items-center justify-between">
                            <Badge className="bg-primary/20 text-[#828FFF] hover:bg-primary/20">
                              {rep.repair_type}
                            </Badge>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              conf {rep.confidence.toFixed(2)} · {rep.tokens_used} tok
                            </span>
                          </div>
                          <p className="text-muted-foreground">{rep.reasoning}</p>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <div className="min-w-0 break-all rounded border border-red-500/30 bg-red-500/10 p-2 font-mono text-[11px] text-red-300">
                              - {formatLocator(rep.old_locator)}
                            </div>
                            <div className="min-w-0 break-all rounded border border-emerald-500/30 bg-emerald-500/10 p-2 font-mono text-[11px] text-emerald-300">
                              + {formatLocator(rep.new_locator)}
                            </div>
                          </div>
                          {rep.dismiss_locator && (
                            <div className="rounded border border-border bg-card p-2 font-mono text-[11px]">
                              Modal pre-action: {formatLocator(rep.dismiss_locator)}
                            </div>
                          )}
                          <details>
                            <summary className="cursor-pointer text-muted-foreground">
                              Pruned ARIA Snapshot
                            </summary>
                            <pre className="mt-2 max-h-44 overflow-auto rounded border border-border bg-background p-2 font-mono text-[11px]">
                              {rep.pruned_aria_snapshot}
                            </pre>
                          </details>
                        </div>
                      ))}
                    </CardContent>
                  </Card>
                )}

                {runDetail.extracted_output != null && (
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm">Extracted Output &amp; Downloads</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2">
                      {Array.isArray(runDetail.extracted_output) &&
                        runDetail.extracted_output
                          .filter(
                            (item): item is { downloaded_file: string } =>
                              typeof item === 'object' &&
                              item !== null &&
                              'downloaded_file' in item &&
                              typeof (item as { downloaded_file: unknown }).downloaded_file ===
                                'string'
                          )
                          .map((item) => (
                            <div
                              key={item.downloaded_file}
                              className="flex items-center justify-between rounded border border-border px-3 py-2 font-mono text-xs"
                            >
                              <span>{item.downloaded_file}</span>
                              <a
                                className="text-[#828FFF] underline"
                                href={`/api/workflows/runs/${runDetail.id}/artifacts/${item.downloaded_file}`}
                                target="_blank"
                                rel="noreferrer"
                              >
                                Download
                              </a>
                            </div>
                          ))}
                      <pre className="max-h-48 overflow-auto rounded border border-border bg-secondary/40 p-3 font-mono text-[11px]">
                        {JSON.stringify(runDetail.extracted_output, null, 2)}
                      </pre>
                    </CardContent>
                  </Card>
                )}
              </div>
            ) : (
              <Card>
                <CardContent className="py-10 text-center text-xs text-muted-foreground">
                  Choose a run mode above to execute this workflow and inspect its live step timeline.
                </CardContent>
              </Card>
            )}
          </div>
        ) : null}
      </div>

      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editingId === null ? 'New Workflow JSON' : 'Advanced Workflow JSON'}</DialogTitle>
            <DialogDescription>
              Edit workflow step definitions, locator chains, and circuit-breaker overrides.
            </DialogDescription>
          </DialogHeader>
          {editorError && (
            <Alert variant="destructive" className="border-red-500/40 bg-red-500/10">
              <AlertDescription className="text-xs">{editorError}</AlertDescription>
            </Alert>
          )}
          <Textarea
            className="h-80 font-mono text-xs"
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditorOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void saveWorkflow()}>Save Workflow</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
