import { useEffect, useState } from 'react'
import type { ProfileDTO, SecretSummaryDTO } from '@webpilot/shared'
import { FileUp, KeyRound, Plus, Save, Trash2 } from 'lucide-react'
import { api } from '@/api/client'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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

  const [secretName, setSecretName] = useState('')
  const [secretValue, setSecretValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const activeProfile = profiles.find((p) => p.id === selectedId) ?? profiles[0] ?? null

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
      setSelectedId(created.id)
      setNotice(`Imported "${created.name}" (${created.source_type.toUpperCase()}).`)
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed')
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
        throw new Error('Profile JSON must be an object')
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
      setError(err instanceof Error ? err.message : 'Invalid JSON')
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
      setError(err instanceof Error ? err.message : 'Failed to save profile')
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
      setError(err instanceof Error ? err.message : 'Failed to save secret')
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">Data &amp; Vault</h1>
        <p className="text-xs text-muted-foreground">
          Manage structured JSON/CSV/PDF profiles for autofill &amp; workflows, plus encrypted portal credentials.
        </p>
      </div>

      {error && (
        <Alert variant="destructive" className="border-red-500/40 bg-red-500/10">
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}
      {notice && (
        <Alert className="border-emerald-500/40 bg-emerald-500/10">
          <AlertDescription className="text-xs text-emerald-300">{notice}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Import Document (JSON, CSV, or PDF)</CardTitle>
          <CardDescription className="text-xs">
            JSON/CSV parse at 0 tokens; PDFs run a one-time structured extraction cached in SQLite.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <div className="space-y-1">
            <Label className="text-xs">Profile Name (Optional)</Label>
            <Input
              value={uploadName}
              onChange={(e) => setUploadName(e.target.value)}
              placeholder="e.g. Q4 Vendor Invoice"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">File</Label>
            <Input
              type="file"
              accept=".json,.csv,.pdf"
              onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <div className="flex items-end">
            <Button
              disabled={!uploadFile || uploading}
              onClick={() => void handleUpload()}
              className="gap-1.5"
            >
              <FileUp className="h-3.5 w-3.5" />
              {uploading ? 'Importing...' : 'Import'}
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="min-w-0">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {profiles.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedId(p.id)}
                    className={`rounded-md border px-2.5 py-1 text-xs transition ${
                      p.id === activeProfile?.id
                        ? 'border-primary bg-primary/20 text-[#828FFF]'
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
                    onClick={() => void api.deleteProfile(activeProfile.id).then(onRefresh)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              )}
            </div>
          </CardHeader>

          {activeProfile ? (
            <CardContent className="space-y-3 border-t border-border pt-4">
              <div className="flex items-center gap-3">
                <Input
                  className="h-8 text-xs font-medium"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                />
                <Badge variant="outline" className="font-mono text-[10px]">
                  {activeProfile.source_type.toUpperCase()}
                </Badge>
              </div>

              {rawMode ? (
                <Textarea
                  className="h-64 font-mono text-xs"
                  value={rawJson}
                  onChange={(e) => setRawJson(e.target.value)}
                />
              ) : (
                <div className="space-y-2">
                  {rows.map((row, idx) => (
                    <div key={row.id} className="grid grid-cols-[1fr_1.4fr_auto] gap-2">
                      <Input
                        className="h-8 font-mono text-xs"
                        placeholder="field_key"
                        value={row.key}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, key: e.target.value } : item))
                          )
                        }
                      />
                      <Input
                        className="h-8 text-xs"
                        placeholder="value"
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
                        onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}
                  <Button
                    size="xs"
                    variant="outline"
                    className="gap-1"
                    onClick={() => setRows((prev) => [...prev, { id: makeRowId(), key: '', value: '' }])}
                  >
                    <Plus className="h-3 w-3" />
                    Add Field
                  </Button>
                </div>
              )}

              <div className="flex justify-end pt-2">
                <Button size="sm" className="gap-1.5" onClick={() => void handleSaveProfile()}>
                  <Save className="h-3.5 w-3.5" />
                  Save Profile
                </Button>
              </div>
            </CardContent>
          ) : (
            <CardContent className="py-8 text-center text-xs text-muted-foreground">
              Import a JSON, CSV, or PDF document above to get started.
            </CardContent>
          )}
        </Card>

        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">Credential Vault</CardTitle>
            <CardDescription className="text-xs">
              Fernet-encrypted secrets referenced via <code>{'{{secret:name}}'}</code>.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-2">
              <Input
                className="h-8 font-mono text-xs"
                placeholder="alias (e.g. portal_pw)"
                value={secretName}
                onChange={(e) => setSecretName(e.target.value)}
              />
              <Input
                className="h-8 text-xs"
                type="password"
                placeholder="secret value"
                value={secretValue}
                onChange={(e) => setSecretValue(e.target.value)}
              />
              <Button
                size="sm"
                variant="secondary"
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
                  className="flex items-center justify-between rounded border border-border bg-secondary/40 px-2.5 py-1.5 text-xs"
                >
                  <span className="inline-flex items-center gap-1.5 font-mono">
                    <KeyRound className="h-3 w-3 text-[#828FFF]" />
                    {sec.name}
                  </span>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    onClick={() => void api.deleteSecret(sec.id).then(onRefresh)}
                  >
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
