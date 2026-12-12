import { useEffect, useState } from 'react'
import type { LocatorStrategy, WorkflowRunDTO } from '@webpilot/shared'
import { AlertTriangle, CheckCircle2, Hand, RefreshCw, Sparkles } from 'lucide-react'
import { api, subscribeRunEvents } from '@/api/client'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'

interface Props {
  runs: WorkflowRunDTO[]
  activeRunId: number | null
  onSelectRun: (runId: number) => void
  onRefresh: () => Promise<void>
}

export function RunTimelinePage({ runs, activeRunId, onSelectRun, onRefresh }: Props) {
  const [detail, setDetail] = useState<WorkflowRunDTO | null>(null)
  const [overrideStrategy, setOverrideStrategy] = useState<LocatorStrategy>('css')
  const [overrideValue, setOverrideValue] = useState('')
  const [error, setError] = useState<string | null>(null)

  const selectedId = activeRunId ?? runs[0]?.id ?? null

  useEffect(() => {
    if (!selectedId) {
      setDetail(null)
      return
    }
    let cancelled = false
    const load = async () => {
      try {
        const d = await api.getRun(selectedId)
        if (!cancelled) setDetail(d)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load run')
      }
    }
    void load()

    const unsubscribe = subscribeRunEvents(selectedId, () => {
      void load()
      void onRefresh()
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [selectedId, onRefresh])

  const handleResume = async (action: 'retry_step' | 'mark_step_complete' | 'abort') => {
    if (!detail) return
    setError(null)
    try {
      const override =
        action === 'retry_step' && overrideValue.trim()
          ? { strategy: overrideStrategy, value: overrideValue.trim() }
          : null
      await api.resumeRun(detail.id, action, override)
      setOverrideValue('')
      const updated = await api.getRun(detail.id)
      setDetail(updated)
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resume run')
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
      <Card className="h-fit">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm">Recent Runs</CardTitle>
            <Button size="icon-xs" variant="ghost" onClick={() => void onRefresh()}>
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-1.5">
          {runs.length === 0 ? (
            <p className="text-xs text-muted-foreground">No workflow runs yet.</p>
          ) : (
            runs.map((run) => (
              <button
                key={run.id}
                type="button"
                onClick={() => onSelectRun(run.id)}
                className={`flex w-full items-center justify-between rounded-md border px-2.5 py-2 text-left text-xs transition ${
                  run.id === selectedId
                    ? 'border-primary bg-secondary font-medium'
                    : 'border-border hover:bg-secondary/60'
                }`}
              >
                <span className="font-mono">Run #{run.id}</span>
                <Badge variant="outline" className="font-mono text-[10px]">
                  {run.status}
                </Badge>
              </button>
            ))
          )}
        </CardContent>
      </Card>

      {detail ? (
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base">Run #{detail.id} Timeline</CardTitle>
                  <CardDescription className="font-mono text-xs">
                    Trigger: {detail.trigger_type} · Tokens: {detail.tokens_used} · Failures:{' '}
                    {detail.failure_count}
                  </CardDescription>
                </div>
                <Badge
                  className={
                    detail.status === 'COMPLETED'
                      ? 'bg-emerald-600 text-white'
                      : detail.status === 'WAITING_HUMAN'
                        ? 'bg-amber-500 text-white'
                        : 'bg-primary text-primary-foreground'
                  }
                >
                  {detail.status}
                </Badge>
              </div>
            </CardHeader>

            {error && (
              <CardContent className="pt-0">
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              </CardContent>
            )}

            {detail.status === 'WAITING_HUMAN' && (
              <CardContent className="space-y-3 border-t border-border bg-amber-50/50 pt-4">
                <Alert>
                  <Hand className="h-4 w-4" />
                  <AlertTitle>Human Takeover Required</AlertTitle>
                  <AlertDescription className="text-xs">{detail.human_prompt}</AlertDescription>
                </Alert>

                <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
                  <div className="space-y-1">
                    <Label className="text-xs">Override Strategy</Label>
                    <select
                      value={overrideStrategy}
                      onChange={(e) => setOverrideStrategy(e.target.value as LocatorStrategy)}
                      className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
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
                    Mark Step Complete &amp; Continue
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => void handleResume('abort')}
                  >
                    Abort Run
                  </Button>
                </div>
              </CardContent>
            )}
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Step Executions</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {(detail.step_executions ?? []).map((step) => (
                <div
                  key={step.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      {step.status === 'SUCCESS' && (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      )}
                      {step.status === 'HEALED' && <Sparkles className="h-3.5 w-3.5 text-blue-600" />}
                      {(step.status === 'FAILED' || step.status === 'PAUSED') && (
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                      )}
                      <span className="font-medium">Step #{step.step_id}</span>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {step.status === 'SUCCESS' ? 'Deterministic 0 tokens' : step.status}
                      </Badge>
                    </div>
                    {step.used_locator && (
                      <div className="font-mono text-[11px] text-muted-foreground">
                        {JSON.stringify(step.used_locator)}
                      </div>
                    )}
                    {step.error_message && (
                      <div className="text-destructive">{step.error_message}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
                    <span>{step.duration_ms}ms</span>
                    {step.screenshot_path && (
                      <a
                        className="underline"
                        href={`/api/workflows/runs/${detail.id}/artifacts/${step.screenshot_path}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Screenshot
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          {detail.extracted_output != null && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">Extracted Output &amp; Downloads</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {Array.isArray(detail.extracted_output) &&
                  detail.extracted_output
                    .filter(
                      (item): item is { downloaded_file: string } =>
                        typeof item === 'object' &&
                        item !== null &&
                        'downloaded_file' in item &&
                        typeof (item as { downloaded_file: unknown }).downloaded_file === 'string'
                    )
                    .map((item) => (
                      <div
                        key={item.downloaded_file}
                        className="flex items-center justify-between rounded-md border border-border px-3 py-2 font-mono text-xs"
                      >
                        <span>{item.downloaded_file}</span>
                        <a
                          className="underline"
                          href={`/api/workflows/runs/${detail.id}/artifacts/${item.downloaded_file}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Download
                        </a>
                      </div>
                    ))}
                <pre className="max-h-56 overflow-auto rounded-md border border-border bg-secondary/40 p-3 font-mono text-[11px]">
                  {JSON.stringify(detail.extracted_output, null, 2)}
                </pre>
              </CardContent>
            </Card>
          )}

          {(detail.repair_events ?? []).length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">AI Self-Healing &amp; Override Diffs</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {(detail.repair_events ?? []).map((rep) => (
                  <div key={rep.id} className="space-y-2 rounded-md border border-border p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <Badge className="bg-blue-600 text-white">{rep.repair_type}</Badge>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        Confidence {rep.confidence.toFixed(2)} · {rep.tokens_used} tokens
                      </span>
                    </div>
                    <p className="text-muted-foreground">{rep.reasoning}</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="rounded bg-red-50 p-2 font-mono text-[11px]">
                        - Old: {JSON.stringify(rep.old_locator)}
                      </div>
                      <div className="rounded bg-emerald-50 p-2 font-mono text-[11px]">
                        + New: {JSON.stringify(rep.new_locator)}
                      </div>
                    </div>
                    {rep.dismiss_locator && (
                      <div className="rounded bg-secondary p-2 font-mono text-[11px]">
                        Pre-action modal dismiss: {JSON.stringify(rep.dismiss_locator)}
                      </div>
                    )}
                    <Separator />
                    <details>
                      <summary className="cursor-pointer font-medium">Pruned ARIA Snapshot</summary>
                      <pre className="mt-2 max-h-48 overflow-auto rounded bg-secondary p-2 font-mono text-[11px]">
                        {rep.pruned_aria_snapshot}
                      </pre>
                    </details>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      ) : (
        <Card>
          <CardContent className="py-10 text-center text-xs text-muted-foreground">
            Launch a workflow from the Workflows tab to inspect its execution timeline.
          </CardContent>
        </Card>
      )}
    </div>
  )
}
