import { useEffect, useRef, useState } from 'react'
import type { ProfileDTO, SecretSummaryDTO } from '@webpilot/shared'
import { FileUp, KeyRound, Plus, Save, Trash2 } from 'lucide-react'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

interface Props {
  profiles: ProfileDTO[]
  secrets: SecretSummaryDTO[]
  onRefresh: () => Promise<void>
}

interface KvRow {
  id: string
  key: string
  value: string
}

type DeleteConfirmTarget =
  | { kind: 'profile'; id: number; label: string }
  | { kind: 'secret'; id: number; label: string }
  | null

function makeRowId(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`
}

export function DataVaultPage({ profiles, secrets, onRefresh }: Props) {
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [rows, setRows] = useState<KvRow[]>([])
  const [editName, setEditName] = useState('')
  const [rawMode, setRawMode] = useState(false)
  const [rawJson, setRawJson] = useState('')

  const [uploadName, setUploadName] = useState('')
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const [secretName, setSecretName] = useState('')
  const [secretValue, setSecretValue] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<DeleteConfirmTarget>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const preferredProfile =
    profiles.find(
      (p) =>
        p.structured_data &&
        ('contact_email' in p.structured_data || 'tax_id' in p.structured_data)
    ) ?? profiles[0]
  const activeProfile = profiles.find((p) => p.id === selectedId) ?? preferredProfile ?? null

  useEffect(() => {
    if (!activeProfile) {
      setRows([])
      setEditName('')
      setRawJson('')
      return
    }
    setEditName(activeProfile.name)
    const entries = Object.entries(activeProfile.structured_data || {}).map(([k, v]) => ({
      id: makeRowId(),
      key: k,
      value: typeof v === 'string' ? v : JSON.stringify(v),
    }))
    setRows(entries)
    setRawJson(JSON.stringify(activeProfile.structured_data || {}, null, 2))
  }, [activeProfile])

  const handleUpload = async () => {
    if (!uploadFile) return
    setUploading(true)
    setError(null)
    setNotice(null)
    try {
      const created = await api.uploadProfile(uploadFile, uploadName.trim() || undefined)
      setUploadName('')
      setUploadFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      setSelectedId(created.id)
      setNotice(`Imported “${created.name}” (${created.source_type.toUpperCase()}).`)
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.')
    } finally {
      setUploading(false)
    }
  }

  const toggleRawMode = () => {
    setError(null)
    if (!rawMode) {
      const obj: Record<string, unknown> = {}
      for (const r of rows) {
        const cleanKey = r.key.trim()
        if (cleanKey) obj[cleanKey] = r.value
      }
      setRawJson(JSON.stringify(obj, null, 2))
      setRawMode(true)
      return
    }
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error('Profile JSON must be a JSON object.')
      }
      setRows(
        Object.entries(parsed).map(([k, v]) => ({
          id: makeRowId(),
          key: k,
          value: typeof v === 'string' ? v : JSON.stringify(v),
        }))
      )
      setRawMode(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid JSON syntax.')
    }
  }

  const handleSaveProfile = async () => {
    if (!activeProfile) return
    setError(null)
    setNotice(null)
    try {
      let dataObj: Record<string, unknown>
      if (rawMode) {
        dataObj = JSON.parse(rawJson) as Record<string, unknown>
      } else {
        dataObj = {}
        for (const r of rows) {
          const cleanKey = r.key.trim()
          if (cleanKey) dataObj[cleanKey] = r.value
        }
      }
      await api.updateProfile(activeProfile.id, editName.trim() || activeProfile.name, dataObj)
      setNotice('Profile saved.')
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save profile.')
    }
  }

  const handleSaveSecret = async () => {
    if (!secretName.trim() || !secretValue) return
    setError(null)
    setNotice(null)
    try {
      await api.upsertSecret(secretName.trim(), secretValue)
      setSecretName('')
      setSecretValue('')
      setNotice('Secret encrypted and stored.')
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save secret.')
    }
  }

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return
    setError(null)
    setNotice(null)
    try {
      if (confirmDelete.kind === 'profile') {
        await api.deleteProfile(confirmDelete.id)
        if (selectedId === confirmDelete.id) setSelectedId(null)
        setNotice(`Deleted profile “${confirmDelete.label}”.`)
      } else {
        await api.deleteSecret(confirmDelete.id)
        setNotice(`Deleted secret “${confirmDelete.label}”.`)
      }
      setConfirmDelete(null)
      await onRefresh()
    } catch (err) {
      setConfirmDelete(null)
      setError(err instanceof Error ? err.message : 'Delete failed.')
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold tracking-tight text-foreground">Data &amp; Vault</h1>
        <p className="text-xs text-muted-foreground">
          Manage structured JSON, CSV, or PDF profiles for autofill &amp; workflows, plus encrypted portal secrets.
        </p>
      </div>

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

      <Card className="bg-card shadow-2xs">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Import Document (JSON, CSV, or PDF)</CardTitle>
          <CardDescription className="text-xs">
            JSON and CSV parse locally at 0 tokens; PDFs run a one-time structured extraction cached in SQLite.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <div className="space-y-1">
            <Label htmlFor="upload-profile-name" className="text-xs">
              Profile Name (Optional)
            </Label>
            <Input
              id="upload-profile-name"
              autoComplete="off"
              value={uploadName}
              onChange={(e) => setUploadName(e.target.value)}
              placeholder="Q4 Vendor Invoice…"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="upload-profile-file" className="text-xs">
              Source File
            </Label>
            <Input
              ref={fileInputRef}
              id="upload-profile-file"
              type="file"
              accept=".json,.csv,.pdf"
              onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <div className="flex items-end">
            <Button
              disabled={!uploadFile || uploading}
              onClick={() => void handleUpload()}
              className="w-full gap-1.5 sm:w-auto"
            >
              <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
              {uploading ? 'Importing…' : 'Import'}
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-12">
        <Card className="min-w-0 bg-card shadow-2xs xl:col-span-7">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {profiles.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={p.id === activeProfile?.id}
                    onClick={() => setSelectedId(p.id)}
                    className={`rounded-md border px-2.5 py-1 text-xs transition-colors ${
                      p.id === activeProfile?.id
                        ? 'border-[#0070F3] bg-[#EFF6FF] font-medium text-[#0070F3]'
                        : 'border-border bg-secondary text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
              {activeProfile && (
                <div className="flex items-center gap-2">
                  <Button size="xs" variant="outline" onClick={toggleRawMode}>
                    {rawMode ? 'Table View' : 'Raw JSON'}
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={`Delete profile ${activeProfile.name}`}
                    onClick={() =>
                      setConfirmDelete({
                        kind: 'profile',
                        id: activeProfile.id,
                        label: activeProfile.name,
                      })
                    }
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              )}
            </div>
          </CardHeader>

          {activeProfile ? (
            <CardContent className="space-y-3 border-t border-border pt-4">
              <div className="flex items-center gap-3">
                <Label htmlFor="edit-profile-name" className="sr-only">
                  Profile Name
                </Label>
                <Input
                  id="edit-profile-name"
                  className="h-8 text-xs font-medium"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                />
                <Badge variant="outline" className="shrink-0 font-mono text-[10px]">
                  {activeProfile.source_type.toUpperCase()}
                </Badge>
              </div>

              {rawMode ? (
                <div className="space-y-1">
                  <Label htmlFor="profile-raw-json" className="sr-only">
                    Raw Profile JSON
                  </Label>
                  <Textarea
                    id="profile-raw-json"
                    spellCheck={false}
                    className="h-72 font-mono text-xs"
                    value={rawJson}
                    onChange={(e) => setRawJson(e.target.value)}
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="grid grid-cols-[1fr_1.4fr_28px] gap-2 px-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    <span>Field Key</span>
                    <span>Value</span>
                    <span className="sr-only">Remove</span>
                  </div>
                  {rows.map((row, idx) => (
                    <div key={row.id} className="grid grid-cols-[1fr_1.4fr_auto] gap-2">
                      <Input
                        aria-label={`Field key row ${idx + 1}`}
                        autoComplete="off"
                        spellCheck={false}
                        className="h-8 font-mono text-xs"
                        placeholder="field_key…"
                        value={row.key}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, key: e.target.value } : item))
                          )
                        }
                      />
                      <Input
                        aria-label={`Field value row ${idx + 1}`}
                        autoComplete="off"
                        className="h-8 text-xs"
                        placeholder="value…"
                        value={row.value}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, value: e.target.value } : item
                            )
                          )
                        }
                      />
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={`Remove field row ${row.key || idx + 1}`}
                        onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  ))}
                  <Button
                    size="xs"
                    variant="outline"
                    className="gap-1"
                    onClick={() => setRows((prev) => [...prev, { id: makeRowId(), key: '', value: '' }])}
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    Add Field
                  </Button>
                </div>
              )}

              <div className="flex justify-end pt-2">
                <Button size="sm" className="gap-1.5" onClick={() => void handleSaveProfile()}>
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  Save Profile
                </Button>
              </div>
            </CardContent>
          ) : (
            <CardContent className="py-10 text-center text-xs text-muted-foreground">
              Import a JSON, CSV, or PDF document above to create your first source profile.
            </CardContent>
          )}
        </Card>

        <Card className="h-fit bg-card shadow-2xs xl:col-span-5">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">Credential Vault</CardTitle>
            <CardDescription className="text-xs">
              Fernet-encrypted secrets referenced via <code>{'{{secret:name}}'}</code>.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-2">
              <div className="space-y-1">
                <Label htmlFor="secret-name-input" className="text-xs">
                  Secret Alias
                </Label>
                <Input
                  id="secret-name-input"
                  autoComplete="off"
                  spellCheck={false}
                  className="h-8 font-mono text-xs"
                  placeholder="portal_pw…"
                  value={secretName}
                  onChange={(e) => setSecretName(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="secret-value-input" className="text-xs">
                  Secret Value
                </Label>
                <Input
                  id="secret-value-input"
                  autoComplete="new-password"
                  className="h-8 text-xs"
                  type="password"
                  placeholder="••••••••"
                  value={secretValue}
                  onChange={(e) => setSecretValue(e.target.value)}
                />
              </div>
              <Button
                size="sm"
                variant="outline"
                className="w-full"
                disabled={!secretName.trim() || !secretValue}
                onClick={() => void handleSaveSecret()}
              >
                Encrypt &amp; Save
              </Button>
            </div>

            <div className="space-y-1.5 pt-2">
              {secrets.map((sec) => (
                <div
                  key={sec.id}
                  className="flex items-center justify-between rounded-md border border-border bg-secondary px-2.5 py-1.5 text-xs"
                >
                  <span className="inline-flex items-center gap-1.5 font-mono text-foreground">
                    <KeyRound className="h-3 w-3 text-[#0070F3]" aria-hidden="true" />
                    {sec.name}
                  </span>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={`Delete secret ${sec.name}`}
                    onClick={() =>
                      setConfirmDelete({ kind: 'secret', id: sec.id, label: sec.name })
                    }
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      <Dialog open={confirmDelete !== null} onOpenChange={(open) => !open && setConfirmDelete(null)}>
        <DialogContent className="w-full max-w-[calc(100vw-2rem)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              Delete {confirmDelete?.kind === 'secret' ? 'Secret' : 'Profile'}?
            </DialogTitle>
            <DialogDescription>
              This permanently removes “{confirmDelete?.label}”. Any workflows referencing it may
              fail until updated.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => void handleConfirmDelete()}>
              Confirm Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
