import { useCallback, useEffect, useMemo, useState } from 'react'
import { type ColumnDef } from '@tanstack/react-table'
import type {
  LocatorSpec,
  LocatorStrategy,
  ProfileDTO,
  StepExecutionDTO,
  WorkflowDTO,
  WorkflowRunDTO,
  WorkflowStepDTO,
} from '@webpilot/shared'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Code2,
  ExternalLink,
  Hand,
  Play,
  RotateCcw,
  ShieldAlert,
  SkipForward,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { api, subscribeRunEvents } from '@/api/client'
import { DataTable } from '@/components/DataTable'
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
import { Textarea } from '@/components/ui/textarea'

interface Props {
  workflows: WorkflowDTO[]
  runs: WorkflowRunDTO[]
  profiles: ProfileDTO[]
  newWorkflowNonce?: number
  onRefresh: () => Promise<void>
}

interface PipelineRow {
  stepMeta: WorkflowStepDTO
  exec?: StepExecutionDTO
  activeRunning: boolean
  runId: number | null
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

const numFmt = new Intl.NumberFormat()

function formatLocator(spec: Record<string, unknown> | LocatorSpec | null | undefined): string {
  if (!spec) return '—'
  const s = spec as LocatorSpec
  return s.role ? `${s.strategy}:${s.role}("${s.value}")` : `${s.strategy}: "${s.value}"`
}

function readNumParam(name: string): number | null {
  const raw = new URLSearchParams(window.location.search).get(name)
  if (!raw) return null
  const num = Number(raw)
  return Number.isInteger(num) && num > 0 ? num : null
}

function setUrlSelection(wfId: number | null, runId: number | null): void {
  const url = new URL(window.location.href)
  if (wfId) url.searchParams.set('wf', String(wfId))
  else url.searchParams.delete('wf')
  if (runId) url.searchParams.set('run', String(runId))
  else url.searchParams.delete('run')
  window.history.replaceState({}, '', url.toString())
}

function statusBadgeClass(status: string): string {
  if (status === 'COMPLETED') return 'border-emerald-200 bg-emerald-50 text-emerald-700'
  if (status === 'WAITING_HUMAN') return 'border-amber-200 bg-amber-50 text-amber-800'
  if (status === 'FAILED' || status === 'ABORTED') return 'border-red-200 bg-red-50 text-red-700'
  return 'border-[#BFDBFE] bg-[#EFF6FF] text-[#0070F3]'
}

function hostnameLabel(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

export function AutomationsPage({
  workflows,
  runs,
  profiles,
  newWorkflowNonce = 0,
  onRefresh,
}: Props) {
  const [selectedWfId, setSelectedWfId] = useState<number | null>(() => readNumParam('wf'))
  const [selectedRunId, setSelectedRunId] = useState<number | null>(() => readNumParam('run'))
  const [selectedStepId, setSelectedStepId] = useState<number | null>(null)
  const [selectedProfileId, setSelectedProfileId] = useState<string | undefined>(undefined)
  const [runDetail, setRunDetail] = useState<WorkflowRunDTO | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [jsonText, setJsonText] = useState('')
  const [overrideStrategy, setOverrideStrategy] = useState<LocatorStrategy>('css')
  const [overrideValue, setOverrideValue] = useState('')
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [editorError, setEditorError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const defaultWf = workflows.find((w) => w.target_url.includes('localhost:5174')) ?? workflows[0]
  const activeWf = workflows.find((w) => w.id === selectedWfId) ?? defaultWf ?? null
  const wfRuns = useMemo(
    () => (activeWf ? runs.filter((r) => r.workflow_id === activeWf.id) : []),
    [activeWf, runs]
  )
  const activeRunSummary = wfRuns.find((r) => r.id === selectedRunId) ?? wfRuns[0] ?? null
  const activeRunId = activeRunSummary?.id ?? null

  const recommendedProfile = useMemo(() => {
    if (
      activeWf?.session_name === 'saucedemo' ||
      activeWf?.target_url.includes('saucedemo.com')
    ) {
      const cred = profiles.find(
        (p) => p.structured_data && 'username' in p.structured_data
      )
      if (cred) return cred
    }
    return (
      profiles.find(
        (p) =>
          p.structured_data &&
          ('contact_email' in p.structured_data || 'tax_id' in p.structured_data)
      ) ?? profiles[0]
    )
  }, [activeWf, profiles])

  const effectiveProfileId =
    selectedProfileId !== undefined &&
    (selectedProfileId === '' || profiles.some((p) => String(p.id) === selectedProfileId))
      ? selectedProfileId
      : String(recommendedProfile?.id ?? '')

  const openEditor = useCallback((wf?: WorkflowDTO) => {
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
  }, [])

  useEffect(() => {
    if (newWorkflowNonce > 0) {
      openEditor()
    }
  }, [newWorkflowNonce, openEditor])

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
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load run details.')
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
    const timer = window.setInterval(() => {
      void loadRun()
      void onRefresh()
    }, 1500)

    return () => {
      cancelled = true
      unsubscribe()
      window.clearInterval(timer)
    }
  }, [activeRunId, activeRunSummary?.status, onRefresh])

  const selectWorkflow = (wfId: number) => {
    setSelectedWfId(wfId)
    setSelectedRunId(null)
    setSelectedStepId(null)
    setSelectedProfileId(undefined)
    setNotice(null)
    setUrlSelection(wfId, null)
  }

  const selectRun = (runId: number) => {
    setSelectedRunId(runId)
    setUrlSelection(activeWf?.id ?? null, runId)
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
      setUrlSelection(saved.id, null)
      setEditorOpen(false)
      setNotice(`Saved workflow “${saved.name}”.`)
      await onRefresh()
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : 'Invalid workflow JSON.')
    }
  }

  const deleteActiveWorkflow = async () => {
    if (!activeWf) return
    setError(null)
    setNotice(null)
    try {
      await api.deleteWorkflow(activeWf.id)
      setConfirmDeleteOpen(false)
      setSelectedWfId(null)
      setSelectedRunId(null)
      setUrlSelection(null, null)
      setNotice(`Deleted workflow “${activeWf.name}”.`)
      await onRefresh()
    } catch (err) {
      setConfirmDeleteOpen(false)
      setError(err instanceof Error ? err.message : 'Failed to delete workflow.')
    }
  }

  const resetCache = async () => {
    if (!activeWf) return
    setBusyAction('reset')
    setError(null)
    setNotice(null)
    try {
      await api.resetWorkflowCache(activeWf.id)
      setNotice('Cleared cached self-healed selectors; next run starts from baseline locators.')
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset healed cache.')
    } finally {
      setBusyAction(null)
    }
  }

  const launchRun = async (label: string, targetOverride?: string | null) => {
    if (!activeWf) return
    setBusyAction(label)
    setError(null)
    setNotice(null)
    try {
      const pid = effectiveProfileId ? Number(effectiveProfileId) : null
      const created = await api.triggerRun(activeWf.id, pid, targetOverride)
      setSelectedRunId(created.id)
      setUrlSelection(activeWf.id, created.id)
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start workflow run.')
    } finally {
      setBusyAction(null)
    }
  }

  const toggleSchedule = async () => {
    if (!activeWf) return
    setError(null)
    setNotice(null)
    try {
      await api.toggleSchedule(
        activeWf.id,
        !activeWf.schedule_enabled,
        activeWf.schedule_cron || '*/15 * * * *'
      )
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update schedule.')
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
      setError(err instanceof Error ? err.message : 'Failed to resume run.')
    }
  }

  const isMockPortal = Boolean(activeWf?.target_url.includes('localhost:5174'))
  const baseMockUrl = activeWf?.target_url.split('?')[0].replace(/\/+$/, '') ?? 'http://localhost:5174'
  const activeHasCache = Boolean(
    activeWf?.steps.some((s) => s.healed_locator || s.healed_pre_actions?.length)
  )

  const pipelineRows: PipelineRow[] = useMemo(() => {
    if (!activeWf) return []
    const sortedSteps = [...activeWf.steps].sort((a, b) => a.step_order - b.step_order)
    const execByStepId = new Map((runDetail?.step_executions ?? []).map((e) => [e.step_id, e]))
    return sortedSteps.map((stepMeta) => {
      const exec = stepMeta.id !== undefined ? execByStepId.get(stepMeta.id) : undefined
      const activeRunning = Boolean(
        !exec &&
          runDetail &&
          (runDetail.status === 'RUNNING' || runDetail.status === 'PENDING') &&
          runDetail.current_step_order === stepMeta.step_order
      )
      return {
        stepMeta,
        exec,
        activeRunning,
        runId: runDetail?.id ?? null,
      }
    })
  }, [activeWf, runDetail])

  const pipelineColumns: ColumnDef<PipelineRow, unknown>[] = useMemo(
    () => [
      {
        id: 'order',
        header: '#',
        cell: ({ row }) => (
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {row.original.stepMeta.step_order}
          </span>
        ),
      },
      {
        id: 'step',
        header: 'Step & Active Selector',
        cell: ({ row }) => {
          const { stepMeta, exec } = row.original
          const loc = exec?.used_locator || stepMeta.healed_locator || stepMeta.locator_chain[0]
          return (
            <button
              type="button"
              onClick={() => {
                if (stepMeta.id !== undefined) {
                  const id = stepMeta.id
                  setSelectedStepId((prev) => (prev === id ? null : id))
                }
              }}
              className="w-full min-w-0 space-y-0.5 text-left"
            >
              <div className="text-xs font-medium text-foreground hover:text-[#0070F3]">
                {stepMeta.name}
              </div>
              {loc && (
                <div className="[overflow-wrap:anywhere] font-mono text-[11px] text-muted-foreground">
                  {formatLocator(loc)}
                </div>
              )}
              {exec?.error_message && (
                <div className="text-[11px] text-red-700">{exec.error_message}</div>
              )}
            </button>
          )
        },
      },
      {
        id: 'action',
        header: 'Action',
        cell: ({ row }) => (
          <Badge variant="outline" className="font-mono text-[10px]">
            {row.original.stepMeta.action_type}
          </Badge>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        cell: ({ row }) => {
          const { exec, activeRunning } = row.original
          if (activeRunning) {
            return (
              <Badge
                variant="outline"
                className="gap-1 border-[#BFDBFE] bg-[#EFF6FF] font-mono text-[10px] text-[#0070F3]"
              >
                <Clock className="h-3 w-3" aria-hidden="true" />
                Running…
              </Badge>
            )
          }
          if (!exec) {
            return <span className="font-mono text-[11px] text-muted-foreground">Queued</span>
          }
          if (exec.status === 'SUCCESS') {
            return (
              <Badge
                variant="outline"
                className="gap-1 border-emerald-200 bg-emerald-50 font-mono text-[10px] text-emerald-700"
              >
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                0 tok
              </Badge>
            )
          }
          if (exec.status === 'HEALED') {
            return (
              <Badge
                variant="outline"
                className="gap-1 border-[#BFDBFE] bg-[#EFF6FF] font-mono text-[10px] text-[#0070F3]"
              >
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                HEALED
              </Badge>
            )
          }
          if (exec.status === 'FAILED') {
            return (
              <Badge
                variant="outline"
                className="gap-1 border-red-200 bg-red-50 font-mono text-[10px] text-red-700"
              >
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                FAILED
              </Badge>
            )
          }
          if (exec.status === 'PAUSED') {
            return (
              <Badge
                variant="outline"
                className="gap-1 border-amber-200 bg-amber-50 font-mono text-[10px] text-amber-800"
              >
                <Hand className="h-3 w-3" aria-hidden="true" />
                PAUSED
              </Badge>
            )
          }
          return (
            <Badge variant="outline" className="gap-1 font-mono text-[10px] text-muted-foreground">
              <SkipForward className="h-3 w-3" aria-hidden="true" />
              {exec.status}
            </Badge>
          )
        },
      },
      {
        id: 'latency',
        header: () => <div className="text-right">Duration</div>,
        cell: ({ row }) => {
          const { exec, runId } = row.original
          if (!exec) {
            return <div className="text-right font-mono text-[11px] text-muted-foreground">—</div>
          }
          return (
            <div className="flex items-center justify-end gap-2 font-mono text-[11px] tabular-nums text-muted-foreground">
              <span>{numFmt.format(exec.duration_ms)}ms</span>
              {exec.screenshot_path && runId && (
                <a
                  className="font-medium text-[#0070F3] hover:underline"
                  href={`/api/workflows/runs/${runId}/artifacts/${exec.screenshot_path}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Shot
                </a>
              )}
            </div>
          )
        },
      },
    ],
    []
  )

  const deterministicCount = (runDetail?.step_executions ?? []).filter(
    (s) => s.status === 'SUCCESS'
  ).length
  const totalExecSteps = runDetail?.step_executions?.length ?? activeWf?.steps.length ?? 0

  return (
    <div className="space-y-5">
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
      {notice && (
        <Alert
          role="status"
          aria-live="polite"
          className="border-emerald-200 bg-emerald-50 text-emerald-800"
        >
          <AlertDescription className="text-xs">{notice}</AlertDescription>
        </Alert>
      )}

      {/* 1. Overview KPI Strip */}
      <section aria-label="Workspace metrics" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="bg-card shadow-2xs">
          <CardHeader className="px-4 py-3">
            <CardDescription className="text-[11px] font-medium uppercase tracking-wide">
              Workflows
            </CardDescription>
            <CardTitle className="font-mono text-xl tabular-nums">
              {numFmt.format(workflows.length)}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card className="bg-card shadow-2xs">
          <CardHeader className="px-4 py-3">
            <CardDescription className="text-[11px] font-medium uppercase tracking-wide">
              Selected Run
            </CardDescription>
            <CardTitle className="truncate font-mono text-xl tabular-nums">
              {runDetail ? `#${runDetail.id} · ${runDetail.status}` : 'Ready'}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card className="bg-card shadow-2xs">
          <CardHeader className="px-4 py-3">
            <CardDescription className="text-[11px] font-medium uppercase tracking-wide">
              0-Token Steps
            </CardDescription>
            <CardTitle className="font-mono text-xl tabular-nums text-emerald-700">
              {numFmt.format(deterministicCount)}{' '}
              <span className="text-xs font-normal text-muted-foreground">
                / {numFmt.format(totalExecSteps)}
              </span>
            </CardTitle>
          </CardHeader>
        </Card>
        <Card className="bg-card shadow-2xs">
          <CardHeader className="px-4 py-3">
            <CardDescription className="text-[11px] font-medium uppercase tracking-wide">
              Run Tokens
            </CardDescription>
            <CardTitle className="font-mono text-xl tabular-nums text-[#0070F3]">
              {numFmt.format(runDetail?.tokens_used ?? 0)}
            </CardTitle>
          </CardHeader>
        </Card>
      </section>

      {/* 2. Horizontal Workflow Switcher Strip */}
      <section aria-label="Select workflow" className="grid gap-3 md:grid-cols-3">
        {workflows.map((wf) => {
          const active = wf.id === activeWf?.id
          const hasCache = wf.steps.some((s) => s.healed_locator || s.healed_pre_actions?.length)
          return (
            <button
              key={wf.id}
              type="button"
              aria-pressed={active}
              onClick={() => selectWorkflow(wf.id)}
              className={`flex flex-col justify-between rounded-xl border p-3.5 text-left transition-colors ${
                active
                  ? 'border-[#0070F3] bg-card ring-1 ring-[#0070F3]/25 shadow-2xs'
                  : 'border-border bg-card hover:border-[#D4D4D8]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-semibold leading-snug text-foreground">
                  {wf.name}
                </span>
                <Badge variant="outline" className="shrink-0 font-mono text-[10px] tabular-nums">
                  {numFmt.format(wf.steps.length)} steps
                </Badge>
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                <span className="truncate font-mono text-[11px] text-muted-foreground">
                  {hostnameLabel(wf.target_url)}
                </span>
                <div className="flex items-center gap-1">
                  {hasCache && (
                    <Badge
                      variant="outline"
                      className="border-[#BFDBFE] bg-[#EFF6FF] text-[10px] text-[#0070F3]"
                    >
                      Healed Cache
                    </Badge>
                  )}
                  {wf.schedule_enabled && (
                    <Badge variant="secondary" className="font-mono text-[10px]">
                      {wf.schedule_cron}
                    </Badge>
                  )}
                </div>
              </div>
            </button>
          )
        })}
      </section>

      {activeWf ? (
        <>
          {/* 3. Unified Command & Run Header */}
          <Card className="overflow-hidden bg-card shadow-2xs">
            <CardHeader className="pb-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <CardTitle className="text-base">{activeWf.name}</CardTitle>
                  <CardDescription className="text-xs">{activeWf.description}</CardDescription>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
                    <a
                      href={activeWf.target_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[#0070F3] hover:underline"
                    >
                      <span className="break-all">{activeWf.target_url}</span>
                      <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                    </a>
                    <span aria-hidden="true">·</span>
                    <span>session: {activeWf.session_name}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {activeHasCache && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5 text-xs"
                      disabled={busyAction !== null}
                      onClick={() => void resetCache()}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      {busyAction === 'reset' ? 'Clearing…' : 'Clear Cache'}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant={activeWf.schedule_enabled ? 'secondary' : 'outline'}
                    className="gap-1.5 text-xs"
                    onClick={() => void toggleSchedule()}
                  >
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    {activeWf.schedule_enabled ? activeWf.schedule_cron : 'Schedule Off'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5 text-xs"
                    onClick={() => openEditor(activeWf)}
                  >
                    <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Edit JSON
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="outline"
                    aria-label={`Delete workflow ${activeWf.name}`}
                    className="text-muted-foreground hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                    onClick={() => setConfirmDeleteOpen(true)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            </CardHeader>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-secondary/70 px-6 py-3">
              <div className="flex items-center gap-2">
                <Label htmlFor="automation-profile-select" className="text-xs text-muted-foreground">
                  Data Profile
                </Label>
                <select
                  id="automation-profile-select"
                  value={effectiveProfileId}
                  onChange={(e) => setSelectedProfileId(e.target.value)}
                  className="h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      {busyAction === 'normal' ? 'Running…' : 'Run Normal'}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5 border-[#BFDBFE] bg-[#EFF6FF] text-[#0070F3] hover:bg-[#DBEAFE]"
                      disabled={busyAction !== null}
                      onClick={() => void launchRun('heal', `${baseMockUrl}/?broken=1`)}
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      {busyAction === 'heal' ? 'Healing…' : 'Test Self-Heal (?broken=1)'}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5 border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                      disabled={busyAction !== null}
                      onClick={() => void launchRun('takeover', `${baseMockUrl}/?broken=2`)}
                    >
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      {busyAction === 'takeover' ? 'Starting…' : 'Test Takeover (?broken=2)'}
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    className="gap-1.5"
                    disabled={busyAction !== null}
                    onClick={() => void launchRun('run')}
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    {busyAction === 'run' ? 'Running…' : 'Run Workflow'}
                  </Button>
                )}
              </div>
            </div>
          </Card>

          {/* 4. Organized 7 : 5 Execution Pipeline Table + Side Inspector */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            <Card className="min-w-0 overflow-hidden bg-card shadow-2xs xl:col-span-7">
              <CardHeader className="border-b border-border pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-sm">Execution Pipeline</CardTitle>
                    <CardDescription className="text-xs">
                      {runDetail
                        ? `Run #${runDetail.id} live step status — click any step to inspect selectors.`
                        : 'Click any step row to inspect baseline selectors, or launch a run above.'}
                    </CardDescription>
                  </div>
                  {runDetail && (
                    <Badge
                      variant="outline"
                      className={`font-mono text-[11px] ${statusBadgeClass(runDetail.status)}`}
                    >
                      {runDetail.status}
                    </Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <DataTable
                  data={pipelineRows}
                  columns={pipelineColumns}
                  caption="Workflow execution step pipeline"
                  getRowClassName={(r) =>
                    r.stepMeta.id !== undefined && r.stepMeta.id === selectedStepId
                      ? 'bg-[#EFF6FF]'
                      : r.activeRunning
                        ? 'bg-[#EFF6FF]/60'
                        : r.exec?.status === 'FAILED'
                          ? 'bg-red-50/40'
                          : ''
                  }
                  emptyState={
                    <div className="py-10 text-center text-xs text-muted-foreground">
                      No steps configured on this workflow.
                    </div>
                  }
                />
              </CardContent>
            </Card>

            <section aria-label="Run inspector" className="min-w-0 space-y-4 xl:col-span-5">
              <Card className="bg-card shadow-2xs">
                <CardHeader className="border-b border-border pb-3">
                  <CardTitle className="text-sm">Run Inspector &amp; History</CardTitle>
                  <CardDescription className="text-xs">
                    Inspect step nodes, Human Takeover controls, and AI repair diffs.
                  </CardDescription>
                </CardHeader>

                <CardContent className="space-y-4 pt-4">
                  {selectedStepId !== null &&
                    (() => {
                      const row = pipelineRows.find((r) => r.stepMeta.id === selectedStepId)
                      if (!row) return null
                      const { stepMeta, exec } = row
                      return (
                        <div className="space-y-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]/50 p-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-foreground">
                              Step {stepMeta.step_order}: {stepMeta.name}
                            </span>
                            <button
                              type="button"
                              onClick={() => setSelectedStepId(null)}
                              className="text-[11px] font-medium text-[#0070F3] hover:underline"
                            >
                              Clear
                            </button>
                          </div>
                          <div className="[overflow-wrap:anywhere] rounded border border-border bg-white p-2 font-mono text-[11px] text-muted-foreground">
                            Primary: {formatLocator(stepMeta.locator_chain[0])}
                          </div>
                          {stepMeta.healed_locator && (
                            <div className="[overflow-wrap:anywhere] rounded border border-emerald-200 bg-emerald-50 p-2 font-mono text-[11px] text-emerald-800">
                              Healed: {formatLocator(stepMeta.healed_locator)}
                            </div>
                          )}
                          {stepMeta.healed_pre_actions && stepMeta.healed_pre_actions.length > 0 && (
                            <div className="[overflow-wrap:anywhere] rounded border border-border bg-white p-2 font-mono text-[11px] text-foreground">
                              Pre-action: {formatLocator(stepMeta.healed_pre_actions[0])}
                            </div>
                          )}
                          {exec?.error_message && (
                            <div className="text-[11px] text-red-700">{exec.error_message}</div>
                          )}
                        </div>
                      )
                    })()}
                  {wfRuns.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5" aria-label="Recent runs">
                      {wfRuns.slice(0, 8).map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          aria-pressed={r.id === activeRunId}
                          onClick={() => selectRun(r.id)}
                          className={`rounded-md border px-2.5 py-1 font-mono text-[11px] tabular-nums transition-colors ${
                            r.id === activeRunId
                              ? 'border-[#0070F3] bg-[#EFF6FF] font-medium text-[#0070F3]'
                              : 'border-border bg-secondary text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          #{r.id} · {r.status}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-lg border border-dashed border-border bg-secondary p-4 text-xs text-muted-foreground">
                      No runs recorded yet. Launch <strong>Run Normal</strong> or{' '}
                      <strong>Test Self-Heal (?broken=1)</strong> above to inspect telemetry.
                    </div>
                  )}

                  {runDetail?.status === 'WAITING_HUMAN' && (
                    <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50/70 p-3.5">
                      <Alert className="border-amber-200 bg-white">
                        <Hand className="h-4 w-4 text-amber-600" aria-hidden="true" />
                        <AlertTitle className="text-amber-900">Human Takeover Required</AlertTitle>
                        <AlertDescription className="text-xs text-amber-800">
                          {runDetail.human_prompt}
                        </AlertDescription>
                      </Alert>

                      <div className="grid gap-2.5 sm:grid-cols-[120px_1fr]">
                        <div className="space-y-1">
                          <Label htmlFor="override-strategy-select" className="text-xs">
                            Strategy
                          </Label>
                          <select
                            id="override-strategy-select"
                            value={overrideStrategy}
                            onChange={(e) => setOverrideStrategy(e.target.value as LocatorStrategy)}
                            className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                          >
                            <option value="css">css</option>
                            <option value="testid">testid</option>
                            <option value="role">role</option>
                            <option value="label">label</option>
                            <option value="text">text</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="override-locator-input" className="text-xs">
                            Manual Override (Optional)
                          </Label>
                          <Input
                            id="override-locator-input"
                            autoComplete="off"
                            spellCheck={false}
                            className="h-8 bg-background font-mono text-xs"
                            placeholder="#submit-v2 or Continue…"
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
                          variant="outline"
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
                    </div>
                  )}

                  {runDetail && (runDetail.repair_events ?? []).length > 0 && (
                    <div className="space-y-2.5">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Self-Healing Diffs ({numFmt.format(runDetail.repair_events?.length ?? 0)})
                      </h3>
                      {(runDetail.repair_events ?? []).map((rep) => (
                        <div
                          key={rep.id}
                          className="space-y-2 rounded-lg border border-border bg-secondary/70 p-3 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <Badge
                              variant="outline"
                              className="border-[#BFDBFE] bg-[#EFF6FF] text-[#0070F3]"
                            >
                              {rep.repair_type}
                            </Badge>
                            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                              conf {rep.confidence.toFixed(2)} · {numFmt.format(rep.tokens_used)} tok
                            </span>
                          </div>
                          <p className="text-foreground">{rep.reasoning}</p>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <div className="min-w-0 break-all rounded-md border border-red-200 bg-red-50 p-2 font-mono text-[11px] text-red-800">
                              − {formatLocator(rep.old_locator)}
                            </div>
                            <div className="min-w-0 break-all rounded-md border border-emerald-200 bg-emerald-50 p-2 font-mono text-[11px] text-emerald-800">
                              + {formatLocator(rep.new_locator)}
                            </div>
                          </div>
                          {rep.dismiss_locator && (
                            <div className="break-all rounded-md border border-border bg-card p-2 font-mono text-[11px] text-foreground">
                              Modal pre-action: {formatLocator(rep.dismiss_locator)}
                            </div>
                          )}
                          <details>
                            <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
                              Pruned ARIA Snapshot
                            </summary>
                            <pre className="mt-2 max-h-44 overflow-auto rounded-md border border-border bg-card p-2.5 font-mono text-[11px] text-foreground">
                              {rep.pruned_aria_snapshot}
                            </pre>
                          </details>
                        </div>
                      ))}
                    </div>
                  )}

                  {runDetail?.extracted_output != null && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Extracted Output &amp; Downloads
                      </h3>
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
                              className="flex items-center justify-between rounded-md border border-border bg-secondary px-3 py-2 font-mono text-xs"
                            >
                              <span className="min-w-0 truncate">{item.downloaded_file}</span>
                              <a
                                className="shrink-0 font-medium text-[#0070F3] hover:underline"
                                href={`/api/workflows/runs/${runDetail.id}/artifacts/${item.downloaded_file}`}
                                target="_blank"
                                rel="noreferrer"
                              >
                                Download
                              </a>
                            </div>
                          ))}
                      <pre className="max-h-48 overflow-auto rounded-md border border-border bg-secondary p-3 font-mono text-[11px]">
                        {JSON.stringify(runDetail.extracted_output, null, 2)}
                      </pre>
                    </div>
                  )}

                  {runDetail &&
                    runDetail.status === 'COMPLETED' &&
                    (runDetail.repair_events ?? []).length === 0 &&
                    runDetail.extracted_output == null && (
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-800">
                        Completed deterministically at <strong>0 LLM tokens</strong> with cached/primary locators.
                      </div>
                    )}
                </CardContent>
              </Card>
            </section>
          </div>
        </>
      ) : (
        <Card className="bg-card">
          <CardContent className="py-12 text-center text-xs text-muted-foreground">
            Create your first workflow using <strong>New Workflow</strong> above to get started.
          </CardContent>
        </Card>
      )}

      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent className="flex max-h-[90vh] w-full max-w-[calc(100vw-2rem)] flex-col overflow-hidden sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{editingId === null ? 'New Workflow JSON' : 'Edit Workflow JSON'}</DialogTitle>
            <DialogDescription>
              Edit workflow step definitions, locator chains, and circuit-breaker overrides.
            </DialogDescription>
          </DialogHeader>
          {editorError && (
            <Alert variant="destructive" className="shrink-0 border-red-200 bg-red-50 text-red-700">
              <AlertDescription className="text-xs">{editorError}</AlertDescription>
            </Alert>
          )}
          <div className="flex min-h-0 flex-1 flex-col space-y-1.5 overflow-hidden">
            <Label htmlFor="workflow-json-textarea" className="text-xs">
              Workflow Definition (JSON)
            </Label>
            <Textarea
              id="workflow-json-textarea"
              spellCheck={false}
              className="h-[52vh] min-h-[300px] max-h-[58vh] w-full resize-none overflow-y-auto bg-background p-3 font-mono text-xs leading-relaxed [field-sizing:fixed]"
              value={jsonText}
              onChange={(e) => setJsonText(e.target.value)}
            />
          </div>
          <DialogFooter className="shrink-0">
            <Button variant="outline" onClick={() => setEditorOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void saveWorkflow()}>Save Workflow</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <DialogContent className="w-full max-w-[calc(100vw-2rem)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete Workflow?</DialogTitle>
            <DialogDescription>
              This permanently removes “{activeWf?.name}” and its run history. This action cannot be
              undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDeleteOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => void deleteActiveWorkflow()}>
              Delete Workflow
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
