import { useCallback, useEffect, useState } from 'react'
import type { AutofillMapResponse, FormField, MappedField, ProfileDTO } from '@webpilot/shared'
import { AlertTriangle, CheckCircle2, RefreshCw, ScanSearch, Sparkles } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

const API_BASE = 'http://127.0.0.1:8000'

interface InspectedFormPayload {
  fields: FormField[]
  modal_blocking?: boolean
  page_url: string
  page_title: string
}

async function queryActiveTab(): Promise<chrome.tabs.Tab> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.id) throw new Error('No active browser tab found.')
  return tab
}

async function inspectTabWithFallback(
  tab: chrome.tabs.Tab,
  action: 'INSPECT_FORM' | 'DISMISS_MODAL_AND_INSPECT' = 'INSPECT_FORM'
): Promise<InspectedFormPayload> {
  if (!tab.id) throw new Error('No active browser tab found.')
  if (tab.url && /^(chrome|edge|about|chrome-extension):/i.test(tab.url)) {
    throw new Error('Open a web form (such as http://localhost:5174) before inspecting.')
  }
  try {
    return (await chrome.tabs.sendMessage(tab.id, {
      action,
    })) as InspectedFormPayload
  } catch {
    if (!chrome.scripting?.executeScript) {
      throw new Error('Reload the target page once after loading the WebPilot extension.')
    }
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js'],
    })
    return (await chrome.tabs.sendMessage(tab.id, {
      action,
    })) as InspectedFormPayload
  }
}

export function SidePanelApp() {
  const [profiles, setProfiles] = useState<ProfileDTO[]>([])
  const [profileId, setProfileId] = useState<string>('')
  const [fields, setFields] = useState<MappedField[]>([])
  const [hasInspected, setHasInspected] = useState(false)
  const [modalBlocking, setModalBlocking] = useState(false)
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
  const [busyAction, setBusyAction] = useState<'inspect' | 'inject' | null>(null)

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
      const preferred =
        list.find(
          (p) =>
            p.structured_data &&
            ('contact_email' in p.structured_data || 'tax_id' in p.structured_data)
        ) ?? list[0]
      if (preferred) setProfileId(String(preferred.id))
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} — Start FastAPI on http://127.0.0.1:8000.`
          : 'Cannot reach WebPilot backend on http://127.0.0.1:8000.'
      )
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

  const inspectAndMap = async (dismissModal = false) => {
    if (!profileId) return
    setBusyAction('inspect')
    setError(null)
    setWarningMsg(null)
    setStatusMsg(null)
    setInjectionResults({})
    setStepChanged(false)

    try {
      if (!hasChrome || !chrome.tabs) {
        throw new Error('Open this Side Panel inside Chrome to inspect the active tab.')
      }
      const tab = await queryActiveTab()
      const inspected = await inspectTabWithFallback(
        tab,
        dismissModal ? 'DISMISS_MODAL_AND_INSPECT' : 'INSPECT_FORM'
      )
      setHasInspected(true)
      setModalBlocking(Boolean(inspected.modal_blocking))
      setPageMeta({ url: inspected.page_url, title: inspected.page_title })

      if (inspected.fields.length === 0) {
        setFields([])
        setSelected({})
        setStats({ fuzzy: 0, ai: 0, tokens: 0 })
        return
      }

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
      setError(err instanceof Error ? err.message : 'Form inspection failed.')
    } finally {
      setBusyAction(null)
    }
  }

  const injectConfirmed = async () => {
    setBusyAction('inject')
    setError(null)
    setStatusMsg(null)
    try {
      if (!hasChrome || !chrome.tabs) {
        throw new Error('Open this Side Panel inside Chrome to inject values.')
      }
      const tab = await queryActiveTab()
      if (!tab.id) throw new Error('No active browser tab found.')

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
          ? `Injected ${okCount} of ${toInject.length} fields (${failCount} failed — see inline errors).`
          : `Injected ${okCount} of ${toInject.length} fields cleanly.`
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
      setError(err instanceof Error ? err.message : 'Injection failed.')
    } finally {
      setBusyAction(null)
    }
  }

  const selectedCount = fields.filter((f) => selected[f.field_id] && f.value !== '').length
  const activeStep = statusMsg ? 3 : hasInspected && fields.length > 0 ? 3 : hasInspected ? 2 : 1

  const toggleAll = (checked: boolean) => {
    const next: Record<string, boolean> = {}
    for (const f of fields) {
      next[f.field_id] = checked && Boolean(f.value)
    }
    setSelected(next)
  }

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="sticky top-0 z-10 border-b border-border bg-secondary px-4 py-3">
        <div className="flex items-center justify-between gap-2">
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
            <div>
              <h1 className="text-sm font-semibold tracking-tight">WebPilot Autofill</h1>
              <p className="font-mono text-[11px] text-muted-foreground">Chrome MV3 Copilot</p>
            </div>
          </div>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Refresh source profiles"
            onClick={() => void loadProfiles()}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>

        <ol
          aria-label="Autofill steps"
          className="mt-3 grid grid-cols-3 gap-1.5 font-mono text-[11px]"
        >
          {[
            { step: 1, label: '1. Profile' },
            { step: 2, label: '2. Inspect' },
            { step: 3, label: '3. Inject' },
          ].map((item) => (
            <li
              key={item.step}
              aria-current={activeStep === item.step ? 'step' : undefined}
              className={`rounded-md border px-2 py-1 text-center transition-colors ${
                activeStep === item.step
                  ? 'border-[#0070F3] bg-[#EFF6FF] font-medium text-[#0070F3]'
                  : activeStep > item.step
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : 'border-border bg-card text-muted-foreground'
              }`}
            >
              {item.label}
            </li>
          ))}
        </ol>
      </header>

      <section className="shrink-0 space-y-2.5 border-b border-border bg-card px-4 py-3">
        <div className="space-y-1">
          <Label htmlFor="ext-profile-select" className="text-xs font-medium">
            Source Profile
          </Label>
          <select
            id="ext-profile-select"
            value={profileId}
            onChange={(e) => selectProfile(e.target.value)}
            className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
          disabled={!profileId || busyAction !== null}
          onClick={() => void inspectAndMap()}
        >
          <ScanSearch className="h-3.5 w-3.5" aria-hidden="true" />
          {busyAction === 'inspect' ? 'Inspecting Form…' : 'Inspect Active Form'}
        </Button>
      </section>

      <main className="flex-1 space-y-2.5 px-4 py-3" aria-live="polite">
        {error && (
          <Alert variant="destructive" className="border-red-200 bg-red-50 text-red-700">
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}

        {warningMsg && (
          <Alert className="border-amber-200 bg-amber-50 text-amber-800">
            <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
            <AlertDescription className="text-xs">{warningMsg}</AlertDescription>
          </Alert>
        )}

        {stepChanged && (
          <Alert className="border-[#BFDBFE] bg-[#EFF6FF] text-[#0761D1]">
            <AlertDescription className="flex items-center justify-between gap-2 text-xs">
              <span>Form step changed on page.</span>
              <Button size="xs" variant="outline" onClick={() => void inspectAndMap()}>
                Re-inspect Step
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {statusMsg && (
          <Alert className="border-emerald-200 bg-emerald-50 text-emerald-800">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            <AlertDescription className="text-xs">{statusMsg}</AlertDescription>
          </Alert>
        )}

        {!hasInspected && (
          <div className="rounded-lg border border-dashed border-border bg-secondary p-4 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">How autofill works</p>
            <ol className="mt-1.5 list-inside list-decimal space-y-1">
              <li>Pick a source profile above (Acme Vendor or Jane Doe).</li>
              <li>Open any form tab and click Inspect Active Form.</li>
              <li>Review the matched fields (0-token local match first) and inject.</li>
            </ol>
          </div>
        )}

        {hasInspected && fields.length === 0 && !error && (
          <div className="space-y-2.5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
            <p className="font-medium">
              {modalBlocking
                ? 'Blocking modal detected on the page'
                : 'No editable form fields found'}
            </p>
            <p className="text-amber-800">
              {modalBlocking
                ? 'A dialog overlay is hiding the form controls (e.g. ?broken=1 notice). Dismiss it automatically and inspect again.'
                : 'Dismiss any popup notice on the page or advance to an active form step, then click Inspect Active Form again.'}
            </p>
            {modalBlocking && (
              <Button
                size="xs"
                variant="outline"
                className="border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
                disabled={busyAction !== null}
                onClick={() => void inspectAndMap(true)}
              >
                Dismiss Modal &amp; Inspect
              </Button>
            )}
          </div>
        )}

        {fields.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium text-foreground tabular-nums">
                  {fields.length} Fields
                </span>
                <button
                  type="button"
                  onClick={() => toggleAll(selectedCount < fields.length)}
                  className="text-[11px] font-medium text-[#0070F3] hover:underline"
                >
                  {selectedCount === fields.length ? 'Clear all' : 'Select matched'}
                </button>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary px-2 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                <Sparkles className="h-3 w-3 text-[#0070F3]" aria-hidden="true" />
                {stats.fuzzy} local · {stats.tokens} tok
              </span>
            </div>

            {fields.map((field) => (
              <div
                key={field.field_id}
                className="space-y-1.5 rounded-lg border border-border bg-card p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <label className="flex min-w-0 cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 accent-[#171717]"
                      checked={Boolean(selected[field.field_id])}
                      onChange={(e) =>
                        setSelected((prev) => ({ ...prev, [field.field_id]: e.target.checked }))
                      }
                    />
                    <span className="truncate">{field.label}</span>
                  </label>
                  <Badge
                    variant="outline"
                    className={`shrink-0 font-mono text-[10px] tabular-nums ${
                      field.method === 'fuzzy'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : field.method === 'ai'
                          ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#0070F3]'
                          : 'border-border bg-secondary text-muted-foreground'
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
                  aria-label={`Value for ${field.label}`}
                  className="h-7 bg-background text-xs"
                  value={field.value}
                  placeholder="Enter or override value…"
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
                  <div className="text-[11px] text-red-600">
                    {injectionResults[field.field_id].error || 'Injection failed'}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </main>

      {fields.length > 0 && (
        <footer className="sticky bottom-0 z-10 border-t border-border bg-secondary px-4 py-3">
          <Button
            size="sm"
            className="w-full"
            disabled={busyAction !== null || selectedCount === 0}
            onClick={() => void injectConfirmed()}
          >
            {busyAction === 'inject'
              ? 'Injecting Values…'
              : `Inject ${selectedCount} Selected Field${selectedCount === 1 ? '' : 's'}`}
          </Button>
        </footer>
      )}
    </div>
  )
}

export default SidePanelApp
