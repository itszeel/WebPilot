import { useCallback, useEffect, useState } from 'react'
import type { AutofillMapResponse, FormField, MappedField, ProfileDTO } from '@webpilot/shared'
import { AlertTriangle, CheckCircle2, RefreshCw, ScanSearch, Sparkles, Wand2 } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

const API_BASE = 'http://127.0.0.1:8000'

export function SidePanelApp() {
  const [profiles, setProfiles] = useState<ProfileDTO[]>([])
  const [profileId, setProfileId] = useState<string>('')
  const [fields, setFields] = useState<MappedField[]>([])
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [pageMeta, setPageMeta] = useState({ url: '', title: '' })
  const [stats, setStats] = useState({ fuzzy: 0, ai: 0, tokens: 0 })
  const [stepChanged, setStepChanged] = useState(false)
  const [injectionResults, setInjectionResults] = useState<
    Record<string, { ok: boolean; error?: string }>
  >({})
  const [warningMsg, setWarningMsg] = useState<string | null>(null)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const hasChrome = typeof chrome !== 'undefined'

  const loadProfiles = useCallback(async () => {
    try {
      setError(null)
      const res = await fetch(`${API_BASE}/api/profiles`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const list = (await res.json()) as ProfileDTO[]
      setProfiles(list)

      if (hasChrome && chrome.storage?.local) {
        const stored = await chrome.storage.local.get(['selectedProfileId'])
        const saved = typeof stored.selectedProfileId === 'string' ? stored.selectedProfileId : ''
        if (saved && list.some((p) => String(p.id) === saved)) {
          setProfileId(saved)
          return
        }
      }
      if (list[0]) setProfileId(String(list[0].id))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cannot reach WebPilot backend on port 8000')
    }
  }, [hasChrome])

  useEffect(() => {
    void loadProfiles()
    if (!hasChrome || !chrome.runtime?.onMessage) return
    const listener = (msg: { action?: string }) => {
      if (msg?.action === 'STEP_FIELDS_CHANGED') {
        setStepChanged(true)
      }
    }
    chrome.runtime.onMessage.addListener(listener)
    return () => chrome.runtime.onMessage.removeListener(listener)
  }, [hasChrome, loadProfiles])

  const selectProfile = (nextId: string) => {
    setProfileId(nextId)
    if (hasChrome && chrome.storage?.local) {
      void chrome.storage.local.set({ selectedProfileId: nextId })
    }
  }

  const inspectAndMap = async () => {
    if (!profileId) return
    setBusy(true)
    setError(null)
    setWarningMsg(null)
    setStatusMsg(null)
    setInjectionResults({})
    setStepChanged(false)

    try {
      if (!hasChrome || !chrome.tabs) {
        throw new Error('Open this Side Panel inside Chrome to inspect the active tab.')
      }
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
      if (!tab?.id) throw new Error('No active browser tab found')

      const inspected = (await chrome.tabs.sendMessage(tab.id, { action: 'INSPECT_FORM' })) as {
        fields: FormField[]
        page_url: string
        page_title: string
      }

      setPageMeta({ url: inspected.page_url, title: inspected.page_title })

      const res = await fetch(`${API_BASE}/api/autofill/map`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile_id: Number(profileId),
          page_url: inspected.page_url,
          page_title: inspected.page_title,
          fields: inspected.fields,
        }),
      })
      if (!res.ok) throw new Error(await res.text())

      const mapped = (await res.json()) as AutofillMapResponse
      setFields(mapped.mapped_fields)
      setWarningMsg(mapped.warning ?? null)
      setStats({
        fuzzy: mapped.fuzzy_matched_count,
        ai: mapped.ai_matched_count,
        tokens: mapped.tokens_used,
      })

      const nextSel: Record<string, boolean> = {}
      mapped.mapped_fields.forEach((f) => {
        nextSel[f.field_id] = Boolean(f.value)
      })
      setSelected(nextSel)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Form inspection failed')
    } finally {
      setBusy(false)
    }
  }

  const injectConfirmed = async () => {
    setBusy(true)
    setError(null)
    setStatusMsg(null)
    try {
      if (!hasChrome || !chrome.tabs) {
        throw new Error('Open this Side Panel inside Chrome to inject values.')
      }
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
      if (!tab?.id) throw new Error('No active browser tab found')

      const toInject = fields
        .filter((f) => selected[f.field_id] && f.value !== '')
        .map((f) => ({ field_id: f.field_id, value: f.value }))

      const resp = (await chrome.tabs.sendMessage(tab.id, {
        action: 'INJECT_VALUES',
        items: toInject,
      })) as { results: Array<{ field_id: string; ok: boolean; error?: string }> }

      const byId: Record<string, { ok: boolean; error?: string }> = {}
      resp.results.forEach((r) => {
        byId[r.field_id] = { ok: r.ok, error: r.error }
      })
      setInjectionResults(byId)

      const okCount = resp.results.filter((r) => r.ok).length
      const failCount = resp.results.length - okCount
      setStatusMsg(
        failCount > 0
          ? `Injected ${okCount}/${toInject.length} fields (${failCount} failed — check inline errors).`
          : `Injected ${okCount}/${toInject.length} fields cleanly.`
      )

      await fetch(`${API_BASE}/api/autofill/logs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile_id: Number(profileId),
          page_url: pageMeta.url,
          page_title: pageMeta.title,
          total_fields: fields.length,
          fuzzy_matched_count: stats.fuzzy,
          ai_matched_count: stats.ai,
          injected_count: okCount,
          tokens_used: stats.tokens,
          field_mappings: fields,
        }),
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Injection failed')
    } finally {
      setBusy(false)
    }
  }

  const currentStep = statusMsg ? 3 : fields.length > 0 ? 3 : profileId ? 2 : 1

  return (
    <div className="min-h-screen bg-background p-3.5 text-foreground">
      <div className="mx-auto max-w-md space-y-3.5">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Wand2 className="h-3.5 w-3.5" />
            </div>
            <div>
              <div className="text-sm font-semibold tracking-tight">WebPilot Autofill</div>
              <div className="font-mono text-[10px] text-muted-foreground">MV3 Copilot</div>
            </div>
          </div>
          <Button size="icon-xs" variant="ghost" onClick={() => void loadProfiles()}>
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </header>

        <div className="grid grid-cols-3 gap-1.5 font-mono text-[10px]">
          {[
            { step: 1, label: '1. Profile' },
            { step: 2, label: '2. Inspect' },
            { step: 3, label: '3. Fill' },
          ].map((item) => (
            <div
              key={item.step}
              className={`rounded-md border px-2 py-1 text-center ${
                currentStep === item.step
                  ? 'border-primary/60 bg-primary/15 text-[#828FFF]'
                  : currentStep > item.step
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                    : 'border-border bg-card text-muted-foreground'
              }`}
            >
              {item.label}
            </div>
          ))}
        </div>

        {error && (
          <Alert variant="destructive" className="border-red-500/40 bg-red-500/10">
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}

        {warningMsg && (
          <Alert className="border-amber-500/40 bg-amber-500/10">
            <AlertTriangle className="h-4 w-4 text-amber-400" />
            <AlertDescription className="text-xs text-amber-200">{warningMsg}</AlertDescription>
          </Alert>
        )}

        {stepChanged && (
          <Alert className="border-primary/40 bg-primary/10">
            <AlertDescription className="flex items-center justify-between gap-2 text-xs">
              <span>New step fields detected</span>
              <Button size="xs" variant="outline" onClick={() => void inspectAndMap()}>
                Re-inspect
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {statusMsg && (
          <Alert className="border-emerald-500/40 bg-emerald-500/10">
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            <AlertDescription className="text-xs text-emerald-200">{statusMsg}</AlertDescription>
          </Alert>
        )}

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">1. Pick Source Profile</CardTitle>
            <CardDescription className="text-xs">
              Matches locally at 0 tokens first; schema-only Gemini fallback for ambiguous fields.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">Active Profile</Label>
              <select
                value={profileId}
                onChange={(e) => selectProfile(e.target.value)}
                className="h-8 w-full rounded-md border border-input bg-secondary px-2 text-xs text-foreground"
              >
                {profiles.length === 0 ? (
                  <option value="">No profiles loaded</option>
                ) : (
                  profiles.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.name} ({p.source_type})
                    </option>
                  ))
                )}
              </select>
            </div>
            <Button
              size="sm"
              className="w-full gap-1.5"
              disabled={!profileId || busy}
              onClick={() => void inspectAndMap()}
            >
              <ScanSearch className="h-3.5 w-3.5" />
              {busy ? 'Inspecting...' : '2. Inspect Active Form'}
            </Button>
          </CardContent>
        </Card>

        {fields.length > 0 && (
          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm">3. Review &amp; Inject</CardTitle>
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                  <Sparkles className="h-3 w-3 text-[#828FFF]" />
                  {stats.tokens} tok
                </span>
              </div>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {fields.map((field) => (
                <div
                  key={field.field_id}
                  className="space-y-1.5 rounded-md border border-border bg-secondary/40 p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex min-w-0 items-center gap-2 text-xs font-medium">
                      <input
                        type="checkbox"
                        checked={Boolean(selected[field.field_id])}
                        onChange={(e) =>
                          setSelected((prev) => ({ ...prev, [field.field_id]: e.target.checked }))
                        }
                      />
                      <span className="truncate">{field.label}</span>
                    </label>
                    <Badge
                      variant="outline"
                      className={`shrink-0 font-mono text-[10px] ${
                        field.method === 'fuzzy'
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                          : field.method === 'ai'
                            ? 'border-primary/50 bg-primary/15 text-[#828FFF]'
                            : 'text-muted-foreground'
                      }`}
                    >
                      {field.method === 'fuzzy'
                        ? '0 tok'
                        : field.method === 'ai'
                          ? `AI ${field.confidence}`
                          : 'Manual'}
                    </Badge>
                  </div>
                  <Input
                    className="h-7 text-xs"
                    value={field.value}
                    placeholder="Enter or override value..."
                    onChange={(e) => {
                      const val = e.target.value
                      setFields((prev) =>
                        prev.map((item) =>
                          item.field_id === field.field_id ? { ...item, value: val } : item
                        )
                      )
                      setSelected((prev) => ({ ...prev, [field.field_id]: Boolean(val) }))
                    }}
                  />
                  {injectionResults[field.field_id] && !injectionResults[field.field_id].ok && (
                    <div className="text-[11px] text-red-400">
                      {injectionResults[field.field_id].error || 'Injection failed'}
                    </div>
                  )}
                </div>
              ))}

              <Button
                size="sm"
                className="w-full"
                disabled={busy}
                onClick={() => void injectConfirmed()}
              >
                Inject Selected Fields
              </Button>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  )
}
