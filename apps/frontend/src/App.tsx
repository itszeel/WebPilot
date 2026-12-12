import { Activity, Bot, FileText, KeyRound, Play, Sparkles } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'

export function App() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-background">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Bot className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold tracking-tight">WebPilot</span>
            <Badge variant="secondary" className="font-mono text-[11px]">
              Control Plane
            </Badge>
          </div>
          <Button size="sm" className="gap-1.5">
            <Play className="h-3.5 w-3.5" />
            New Run
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-6 py-8">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            Deterministic Automation &amp; Self-Healing
          </h1>
          <p className="text-sm text-muted-foreground">
            0-token happy paths with pruned ARIA self-healing, audit diffs, and human takeover.
          </p>
        </div>

        <Separator />

        <div className="grid gap-4 md:grid-cols-3">
          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardDescription>Workflows</CardDescription>
                <Activity className="h-4 w-4 text-muted-foreground" />
              </div>
              <CardTitle className="text-base">Run Timeline</CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              Inspect deterministic steps, AI repair diffs, and WAITING_HUMAN checkpoints.
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardDescription>Documents</CardDescription>
                <FileText className="h-4 w-4 text-muted-foreground" />
              </div>
              <CardTitle className="text-base">Profiles &amp; PDFs</CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              One-time structured extraction cached in SQLite for zero-token autofill reuse.
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardDescription>Security</CardDescription>
                <KeyRound className="h-4 w-4 text-muted-foreground" />
              </div>
              <CardTitle className="text-base">Encrypted Secrets</CardTitle>
            </CardHeader>
            <CardContent className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Fernet-protected portal credentials</span>
              <Badge variant="outline" className="gap-1 font-mono text-[11px]">
                <Sparkles className="h-3 w-3" />
                Ready
              </Badge>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  )
}

export default App
