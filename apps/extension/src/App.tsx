import { ScanSearch, Sparkles, Wand2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'

export function App() {
  return (
    <div className="min-h-screen bg-background p-4 text-foreground">
      <div className="mx-auto max-w-md space-y-4">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Wand2 className="h-3.5 w-3.5" />
            </div>
            <span className="text-sm font-semibold tracking-tight">WebPilot Autofill</span>
          </div>
          <Badge variant="secondary" className="font-mono text-[11px]">
            MV3 Side Panel
          </Badge>
        </header>

        <Separator />

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">Page Form Inspector</CardTitle>
            <CardDescription className="text-xs">
              Matches visible inputs locally first, using schema-only Gemini fallback for ambiguous fields.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Button size="sm" className="w-full gap-1.5">
              <ScanSearch className="h-3.5 w-3.5" />
              Inspect Active Form
            </Button>
            <div className="flex items-center justify-between rounded-md border border-border bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
              <span>Token strategy</span>
              <span className="inline-flex items-center gap-1 font-mono text-foreground">
                <Sparkles className="h-3 w-3" />
                Fuzzy-first
              </span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

export default App
