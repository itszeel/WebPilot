import { useState } from 'react'
import type { ProfileDTO } from '@webpilot/shared'
import { FileUp, Pencil, Trash2 } from 'lucide-react'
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
  onRefresh: () => Promise<void>
}

export function ProfilesPage({ profiles, onRefresh }: Props) {
  const [name, setName] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editingProfile, setEditingProfile] = useState<ProfileDTO | null>(null)
  const [editName, setEditName] = useState('')
  const [editJson, setEditJson] = useState('')

  const openEdit = (profile: ProfileDTO) => {
    setError(null)
    setEditingProfile(profile)
    setEditName(profile.name)
    setEditJson(JSON.stringify(profile.structured_data, null, 2))
  }

  const saveEdit = async () => {
    if (!editingProfile) return
    setError(null)
    try {
      const parsed = JSON.parse(editJson) as Record<string, unknown>
      await api.updateProfile(editingProfile.id, editName.trim() || editingProfile.name, parsed)
      setEditingProfile(null)
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid JSON profile fields')
    }
  }

  const handleUpload = async () => {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      await api.uploadProfile(file, name.trim() || undefined)
      setName('')
      setFile(null)
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Upload Source Document (JSON, CSV, or PDF)</CardTitle>
          <CardDescription className="text-xs">
            JSON/CSV parse at 0 LLM tokens; PDFs run a one-time structured extraction cached for reuse.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
            <div className="space-y-1">
              <Label className="text-xs">Profile Name (Optional)</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Q4 Vendor Invoice"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Document File</Label>
              <Input
                type="file"
                accept=".json,.csv,.pdf"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </div>
            <div className="flex items-end">
              <Button disabled={!file || busy} onClick={() => void handleUpload()} className="gap-1.5">
                <FileUp className="h-3.5 w-3.5" />
                {busy ? 'Parsing...' : 'Upload'}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        {profiles.map((p) => (
          <Card key={p.id}>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CardTitle className="text-sm">{p.name}</CardTitle>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {p.source_type.toUpperCase()}
                  </Badge>
                </div>
                <div className="flex items-center gap-1">
                  <Button size="icon-xs" variant="ghost" onClick={() => openEdit(p)}>
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    onClick={() => void api.deleteProfile(p.id).then(onRefresh)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
              <CardDescription className="font-mono text-[11px]">
                Profile #{p.id} · {p.raw_filename ?? 'manual'}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <pre className="max-h-48 overflow-auto rounded-md border border-border bg-secondary/40 p-2.5 font-mono text-[11px]">
                {JSON.stringify(p.structured_data, null, 2)}
              </pre>
            </CardContent>
          </Card>
        ))}
      </div>

      <Dialog open={editingProfile !== null} onOpenChange={(open) => !open && setEditingProfile(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit Profile Fields</DialogTitle>
            <DialogDescription>
              Update extracted key-value fields reused by workflows and extension autofill.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">Profile Name</Label>
              <Input value={editName} onChange={(e) => setEditName(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Structured Fields (JSON)</Label>
              <Textarea
                className="h-60 font-mono text-xs"
                value={editJson}
                onChange={(e) => setEditJson(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingProfile(null)}>
              Cancel
            </Button>
            <Button onClick={() => void saveEdit()}>Save Changes</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
