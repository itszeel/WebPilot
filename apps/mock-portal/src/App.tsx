import { AlertTriangle, Building2, CheckCircle2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function App() {
  return (
    <div className="min-h-screen bg-secondary/50 px-6 py-10 text-foreground">
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Building2 className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight">Vendor Onboarding Portal</h1>
              <p className="text-xs text-muted-foreground">
                Local React fault-injection &amp; autofill sandbox
              </p>
            </div>
          </div>
          <Badge variant="outline" className="gap-1 font-mono text-[11px]">
            <CheckCircle2 className="h-3 w-3 text-emerald-600" />
            Normal Mode
          </Badge>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Step 1: Organization Details</CardTitle>
            <CardDescription>
              Controlled React inputs ready for Playwright automation and extension autofill.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="companyName">Company Name</Label>
                <Input id="companyName" name="companyName" placeholder="Acme Corp" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="contactEmail">Contact Email</Label>
                <Input id="contactEmail" name="contactEmail" type="email" placeholder="ops@acme.io" />
              </div>
            </div>
            <div className="flex items-center justify-between pt-2">
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <AlertTriangle className="h-3.5 w-3.5" />
                Use <code className="rounded bg-muted px-1 py-0.5">?broken=1</code> for fault injection
              </span>
              <Button size="sm">Continue</Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

export default App
