import { useState } from 'react'
import type { SecretSummaryDTO } from '@webpilot/shared'
import { KeyRound, Trash2 } from 'lucide-react'
import { api } from '@/api/client'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface Props {
  secrets: SecretSummaryDTO[]
  onRefresh: () => Promise<void>
}

export function SecretsPage({ secrets, onRefresh }: Props) {
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)

  const handleSave = async () => {
    if (!name.trim() || !value) return
    setError(null)
    try {
      await api.upsertSecret(name.trim(), value)
      setName('')
      setValue('')
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save secret')
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Encrypted Portal Credentials</CardTitle>
          <CardDescription className="text-xs">
            Stored with Fernet encryption and injected only into Playwright fill steps via{' '}
            <code>{'{{secret:name}}'}</code>. Values are never exposed in logs, APIs, or LLM prompts.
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
              <Label className="text-xs">Secret Alias</Label>
              <Input
                className="font-mono text-xs"
                placeholder="portal_password"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Secret Value</Label>
              <Input
                type="password"
                placeholder="••••••••"
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            </div>
            <div className="flex items-end">
              <Button disabled={!name.trim() || !value} onClick={() => void handleSave()}>
                Save Secret
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Stored Aliases</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {secrets.length === 0 ? (
            <p className="text-xs text-muted-foreground">No encrypted secrets stored yet.</p>
          ) : (
            secrets.map((sec) => (
              <div
                key={sec.id}
                className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2 font-mono">
                  <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>{sec.name}</span>
                  <span className="text-muted-foreground">••••••••</span>
                </div>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  onClick={() => void api.deleteSecret(sec.id).then(onRefresh)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  )
}
