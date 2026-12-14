import { useCallback, useEffect, useRef, useState } from 'react'
import type { AutofillMapResponse, FormField, MappedField, ProfileDTO } from '@webpilot/shared'
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  FileCheck2,
  FileUp,
  RefreshCw,
  ScanSearch,
  Sparkles,
  Trash2,
} from 'lucide-react'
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

interface StagedFileAttachment {
  name: string
  mime_type: string
  content_base64: string
  size: number
  source: 'profile' | 'upload'
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return window.btoa(binary)
}

function buildDefaultProfileAttachment(profile: ProfileDTO | undefined): StagedFileAttachment | null {
  if (!profile) return null
  const contentText = JSON.stringify(
    {
      profile_name: profile.name,
      source_type: profile.source_type,
      ...profile.structured_data,
    },
    null,
    2
  )
  const bytes = new TextEncoder().encode(contentText)
  const baseName =
    profile.raw_filename && profile.raw_filename.toLowerCase().endsWith('.json')
      ? profile.raw_filename
      : `${profile.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'profile'}.json`
  return {
    name: baseName,
    mime_type: 'application/json',
    content_base64: bytesToBase64(bytes),
    size: bytes.length,
    source: 'profile',
  }
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  return `${(bytes / 1024).toFixed(1)} KB`
}

function getHostKey(url?: string): string {
  if (!url) return ''
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}

function pickDefaultProfileForHost(list: ProfileDTO[], host: string): ProfileDTO | undefined {
  if (list.length === 0) return undefined
  if (host.includes('saucedemo.com')) {
    const credProfile = list.find(
      (p) =>
        p.structured_data &&
        ('username' in p.structured_data || 'password' in p.structured_data)
    )
    if (credProfile) return credProfile
  }
  return (
    list.find(
      (p) =>
        p.structured_data &&
        ('contact_email' in p.structured_data || 'tax_id' in p.structured_data)
    ) ?? list[0]
  )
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
  const [fieldTypes, setFieldTypes] = useState<Record<string, string>>({})
  const [revealedPasswords, setRevealedPasswords] = useState<Record<string, boolean>>({})
  const [fileAttachments, setFileAttachments] = useState<Record<string, StagedFileAttachment>>({})
  const [hasInspected, setHasInspected] = useState(false)
  const [modalBlocking, setModalBlocking] = useState(false)
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [pageMeta, setPageMeta] = useState({ url: '', title: '' })
  const [stats, setStats] = useState({ fuzzy: 0, ai: 0, tokens: 0 })
  const [stepChanged, setStepChanged] = useState(false)
  const [syncNotice, setSyncNotice] = useState<string | null>(null)
  const [injectionResults, setInjectionResults] = useState<
    Record<string, { ok: boolean; error?: string }>
  >({})
  const [warningMsg, setWarningMsg] = useState<string | null>(null)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState<'inspect' | 'inject' | null>(null)

  const hasChrome = typeof chrome !== 'undefined'
  const hasInspectedRef = useRef(hasInspected)
  const profileIdRef = useRef(profileId)
  const busyRef = useRef(busyAction)
  const pageUrlRef = useRef(pageMeta.url)
  const inspectRef = useRef<
    (
      dismissModal?: boolean,
      options?: { autoSynced?: boolean; overrideProfileId?: string }
    ) => Promise<void>
  >(async () => {})

  const loadProfiles = useCallback(async () => {
    try {
      setError(null)
      const res = await fetch(`${API_BASE}/api/profiles`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const list = (await res.json()) as ProfileDTO[]
      setProfiles(list)

      let activeHost = ''
      if (hasChrome && chrome.tabs) {
        try {
          const tab = await queryActiveTab()
          activeHost = getHostKey(tab.url)
        } catch {
          activeHost = ''
        }
      }

      if (hasChrome && chrome.storage?.local) {
        const stored = await chrome.storage.local.get(['selectedProfileByHost', 'selectedProfileId'])
        const byHost =
          stored.selectedProfileByHost && typeof stored.selectedProfileByHost === 'object'
            ? (stored.selectedProfileByHost as Record<string, string>)
            : {}
        const hostSaved = activeHost ? byHost[activeHost] : ''
        if (hostSaved && list.some((p) => String(p.id) === hostSaved)) {
          setProfileId(hostSaved)
          return
        }
        if (!activeHost) {
          const saved = typeof stored.selectedProfileId === 'string' ? stored.selectedProfileId : ''
          if (saved && list.some((p) => String(p.id) === saved)) {
            setProfileId(saved)
            return
          }
        }
      }
      const preferred = pickDefaultProfileForHost(list, activeHost)
      if (preferred) setProfileId(String(preferred.id))
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} — Start FastAPI on http://127.0.0.1:8000.`
          : 'Cannot reach WebPilot backend on http://127.0.0.1:8000.'
      )
    }
  }, [hasChrome])

  const inspectAndMap = useCallback(
    async (
      dismissModal = false,
      options?: { autoSynced?: boolean; overrideProfileId?: string }
    ) => {
      const activeProfileId = options?.overrideProfileId ?? profileIdRef.current
      if (!activeProfileId) return
      setBusyAction('inspect')
      setError(null)
      setWarningMsg(null)
      setStatusMsg(null)
      setSyncNotice(options?.autoSynced ? 'Synced new form step automatically.' : null)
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

        const typesById: Record<string, string> = {}
        for (const f of inspected.fields) {
          typesById[f.field_id] = f.input_type
        }
        setFieldTypes(typesById)

        if (inspected.fields.length === 0) {
          setFields([])
          setSelected({})
          setFileAttachments({})
          setStats({ fuzzy: 0, ai: 0, tokens: 0 })
          return
        }

        const res = await fetch(`${API_BASE}/api/autofill/map`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            profile_id: Number(activeProfileId),
            page_url: inspected.page_url,
            page_title: inspected.page_title,
            fields: inspected.fields,
          }),
        })
        if (!res.ok) throw new Error(await res.text())

        const mapped = (await res.json()) as AutofillMapResponse
        const activeProfile = profiles.find((p) => String(p.id) === activeProfileId)
        const defaultDoc = buildDefaultProfileAttachment(activeProfile)

        const nextAttachments: Record<string, StagedFileAttachment> = {}
        const hydratedFields = mapped.mapped_fields.map((f) => {
          if (typesById[f.field_id] === 'file' && defaultDoc) {
            nextAttachments[f.field_id] = defaultDoc
            return { ...f, value: defaultDoc.name }
          }
          return f
        })

        setFileAttachments(nextAttachments)
        setFields(hydratedFields)
        setWarningMsg(mapped.warning ?? null)
        setStats({
          fuzzy: mapped.fuzzy_matched_count,
          ai: mapped.ai_matched_count,
          tokens: mapped.tokens_used,
        })

        const nextSel: Record<string, boolean> = {}
        hydratedFields.forEach((f) => {
          nextSel[f.field_id] =
            typesById[f.field_id] === 'file'
              ? Boolean(nextAttachments[f.field_id])
              : Boolean(f.value)
        })
        setSelected(nextSel)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Form inspection failed.')
      } finally {
        setBusyAction(null)
      }
    },
    [hasChrome, profiles]
  )

  const profilesRef = useRef(profiles)

  useEffect(() => {
    hasInspectedRef.current = hasInspected
    profileIdRef.current = profileId
    busyRef.current = busyAction
    pageUrlRef.current = pageMeta.url
    profilesRef.current = profiles
    inspectRef.current = inspectAndMap
  }, [hasInspected, profileId, busyAction, pageMeta.url, profiles, inspectAndMap])

  useEffect(() => {
    void loadProfiles()
  }, [loadProfiles])

  useEffect(() => {
    if (!hasChrome) return
    const onMessage = (msg: { action?: string }) => {
      if (msg?.action === 'STEP_FIELDS_CHANGED') {
        if (hasInspectedRef.current && busyRef.current === null && profileIdRef.current) {
          void inspectRef.current(false, { autoSynced: true })
        } else {
          setStepChanged(true)
        }
      }
    }
    chrome.runtime?.onMessage?.addListener(onMessage)

    const handleTabChange = async () => {
      if (!hasInspectedRef.current || busyRef.current !== null) return
      try {
        const tab = await queryActiveTab()
        if (!tab.url || !/^https?:/i.test(tab.url)) {
          setHasInspected(false)
          setFields([])
          setSelected({})
          setFileAttachments({})
          setStatusMsg(null)
          setSyncNotice(null)
          setStepChanged(false)
          return
        }
        if (tab.url !== pageUrlRef.current) {
          const prevHost = getHostKey(pageUrlRef.current)
          const nextHost = getHostKey(tab.url)
          let nextProfileId = profileIdRef.current
          if (nextHost && nextHost !== prevHost && profilesRef.current.length > 0) {
            const stored = await chrome.storage?.local?.get(['selectedProfileByHost'])
            const byHost =
              stored?.selectedProfileByHost && typeof stored.selectedProfileByHost === 'object'
                ? (stored.selectedProfileByHost as Record<string, string>)
                : {}
            const savedForHost = byHost[nextHost]
            const resolved =
              savedForHost && profilesRef.current.some((p) => String(p.id) === savedForHost)
                ? savedForHost
                : String(pickDefaultProfileForHost(profilesRef.current, nextHost)?.id ?? '')
            if (resolved) {
              nextProfileId = resolved
              setProfileId(resolved)
            }
          }
          if (nextProfileId) {
            void inspectRef.current(false, {
              autoSynced: true,
              overrideProfileId: nextProfileId,
            })
          }
        }
      } catch {
        // Ignore transient tab-query errors while switching windows
      }
    }

    const onActivated = () => {
      void handleTabChange()
    }
    const onUpdated = (
      _tabId: number,
      changeInfo: { status?: string; url?: string },
      tab: chrome.tabs.Tab
    ) => {
      if (tab.active && (changeInfo.status === 'complete' || changeInfo.url)) {
        void handleTabChange()
      }
    }

    chrome.tabs?.onActivated?.addListener(onActivated)
    chrome.tabs?.onUpdated?.addListener(onUpdated)

    return () => {
      chrome.runtime?.onMessage?.removeListener(onMessage)
      chrome.tabs?.onActivated?.removeListener(onActivated)
      chrome.tabs?.onUpdated?.removeListener(onUpdated)
    }
  }, [hasChrome])

  const selectProfile = (nextId: string) => {
    setProfileId(nextId)
    if (hasChrome && chrome.storage?.local) {
      void (async () => {
        const stored = await chrome.storage.local.get(['selectedProfileByHost'])
        const byHost =
          stored.selectedProfileByHost && typeof stored.selectedProfileByHost === 'object'
            ? (stored.selectedProfileByHost as Record<string, string>)
            : {}
        let host = getHostKey(pageUrlRef.current)
        if (!host && chrome.tabs) {
          try {
            const tab = await queryActiveTab()
            host = getHostKey(tab.url)
          } catch {
            host = ''
          }
        }
        if (host) byHost[host] = nextId
        await chrome.storage.local.set({
          selectedProfileId: nextId,
          selectedProfileByHost: byHost,
        })
      })()
    }
    if (hasInspected && busyAction === null && nextId) {
      void inspectAndMap(false, { overrideProfileId: nextId })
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
        .filter((f) => {
          if (!selected[f.field_id]) return false
          if (fieldTypes[f.field_id] === 'file') {
            return Boolean(fileAttachments[f.field_id])
          }
          return f.value !== ''
        })
        .map((f) => {
          if (fieldTypes[f.field_id] === 'file') {
            const att = fileAttachments[f.field_id]
            return {
              field_id: f.field_id,
              value: att.name,
              file: {
                name: att.name,
                mime_type: att.mime_type,
                content_base64: att.content_base64,
              },
            }
          }
          return { field_id: f.field_id, value: f.value }
        })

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

      const sanitizedMappings = fields.map((f) =>
        fieldTypes[f.field_id] === 'password' && f.value
          ? { ...f, value: '***' }
          : f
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
          field_mappings: sanitizedMappings,
        }),
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Injection failed.')
    } finally {
      setBusyAction(null)
    }
  }

  const selectedCount = fields.filter((f) => {
    if (!selected[f.field_id]) return false
    if (fieldTypes[f.field_id] === 'file') return Boolean(fileAttachments[f.field_id])
    return f.value !== ''
  }).length
  const activeStep = statusMsg ? 3 : hasInspected && fields.length > 0 ? 3 : hasInspected ? 2 : 1

  const toggleAll = (checked: boolean) => {
    const next: Record<string, boolean> = {}
    for (const f of fields) {
      const hasVal =
        fieldTypes[f.field_id] === 'file' ? Boolean(fileAttachments[f.field_id]) : Boolean(f.value)
      next[f.field_id] = checked && hasVal
    }
    setSelected(next)
  }

  const handleLocalFilePick = async (fieldId: string, file: File | undefined) => {
    if (!file) return
    const buffer = await file.arrayBuffer()
    const bytes = new Uint8Array(buffer)
    const attachment: StagedFileAttachment = {
      name: file.name,
      mime_type: file.type || 'application/octet-stream',
      content_base64: bytesToBase64(bytes),
      size: file.size,
      source: 'upload',
    }
    setFileAttachments((prev) => ({ ...prev, [fieldId]: attachment }))
    setFields((prev) =>
      prev.map((item) => (item.field_id === fieldId ? { ...item, value: file.name } : item))
    )
    setSelected((prev) => ({ ...prev, [fieldId]: true }))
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

        {syncNotice && !statusMsg && (
          <Alert className="border-[#BFDBFE] bg-[#EFF6FF] text-[#0761D1]">
            <AlertDescription className="text-xs">{syncNotice}</AlertDescription>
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
              <li>Review matched fields, step through the wizard (auto-syncs), and inject.</li>
            </ol>
          </div>
        )}

        {hasInspected && fields.length === 0 && !error && (
          <div
            className={`space-y-2.5 rounded-lg border p-4 text-xs ${
              modalBlocking
                ? 'border-amber-200 bg-amber-50 text-amber-900'
                : 'border-border bg-secondary text-muted-foreground'
            }`}
          >
            <p className="font-medium text-foreground">
              {modalBlocking
                ? 'Blocking modal detected on the page'
                : 'No editable fields on this step'}
            </p>
            <p>
              {modalBlocking
                ? 'A dialog overlay is hiding the form controls (e.g. ?broken=1 notice). Dismiss it automatically and inspect again.'
                : 'You may be on a Review & Submit or confirmation view. Navigating to a form step will sync fields automatically.'}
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
                  {fields.length} Field{fields.length === 1 ? '' : 's'}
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
                {stats.fuzzy} local
                {stats.ai > 0 ? (stats.tokens === 0 ? ` · ${stats.ai} cached` : ` · ${stats.ai} AI`) : ''}
                {' · '}
                {stats.tokens} tok
              </span>
            </div>

            {fields.map((field) => {
              const isFile = fieldTypes[field.field_id] === 'file'
              const attachment = fileAttachments[field.field_id]
              return (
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
                        isFile
                          ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#0070F3]'
                          : field.method === 'fuzzy'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : field.method === 'ai'
                              ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#0070F3]'
                              : 'border-border bg-secondary text-muted-foreground'
                      }`}
                    >
                      {isFile
                        ? attachment?.source === 'upload'
                          ? 'Custom file'
                          : 'Profile doc'
                        : field.method === 'fuzzy'
                          ? '0 tok'
                          : field.method === 'ai'
                            ? stats.tokens === 0
                              ? 'Cached 0 tok'
                              : `AI ${field.confidence}`
                            : 'Manual'}
                    </Badge>
                  </div>

                  {isFile ? (
                    <div className="space-y-1.5 rounded-md border border-dashed border-border bg-secondary/70 p-2 text-xs">
                      {attachment ? (
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <FileCheck2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                            <span className="truncate font-medium text-foreground">
                              {attachment.name}
                            </span>
                            <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                              ({formatBytes(attachment.size)})
                            </span>
                          </div>
                          <button
                            type="button"
                            aria-label={`Remove ${attachment.name}`}
                            onClick={() => {
                              setFileAttachments((prev) => {
                                const copy = { ...prev }
                                delete copy[field.field_id]
                                return copy
                              })
                              setSelected((prev) => ({ ...prev, [field.field_id]: false }))
                            }}
                            className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      ) : (
                        <p className="text-[11px] text-muted-foreground">
                          No document staged yet.
                        </p>
                      )}
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-border bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:bg-accent">
                        <FileUp className="h-3 w-3" aria-hidden="true" />
                        <span>{attachment ? 'Replace with local file…' : 'Choose local file…'}</span>
                        <input
                          type="file"
                          className="sr-only"
                          onChange={(e) => void handleLocalFilePick(field.field_id, e.target.files?.[0])}
                        />
                      </label>
                    </div>
                  ) : (
                    <div className="relative flex items-center">
                      <Input
                        type={
                          fieldTypes[field.field_id] === 'password' &&
                          !revealedPasswords[field.field_id]
                            ? 'password'
                            : 'text'
                        }
                        aria-label={`Value for ${field.label}`}
                        className={`h-7 bg-background text-xs ${
                          fieldTypes[field.field_id] === 'password' ? 'pr-8' : ''
                        }`}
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
                      {fieldTypes[field.field_id] === 'password' && (
                        <button
                          type="button"
                          aria-label={
                            revealedPasswords[field.field_id] ? 'Hide password' : 'Show password'
                          }
                          onClick={() =>
                            setRevealedPasswords((prev) => ({
                              ...prev,
                              [field.field_id]: !prev[field.field_id],
                            }))
                          }
                          className="absolute right-2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                        >
                          {revealedPasswords[field.field_id] ? (
                            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                      )}
                    </div>
                  )}
                  {injectionResults[field.field_id] && !injectionResults[field.field_id].ok && (
                    <div className="text-[11px] text-red-600">
                      {injectionResults[field.field_id].error || 'Injection failed'}
                    </div>
                  )}
                </div>
              )
            })}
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
