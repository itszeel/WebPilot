import type { AutofillLogDTO } from '@webpilot/shared'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

interface Props {
  logs: AutofillLogDTO[]
}

export function AutofillLogsPage({ logs }: Props) {
  const totalFuzzy = logs.reduce((acc, l) => acc + l.fuzzy_matched_count, 0)
  const totalAi = logs.reduce((acc, l) => acc + l.ai_matched_count, 0)
  const totalTokens = logs.reduce((acc, l) => acc + l.tokens_used, 0)

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">Extension Activity</h1>
        <p className="text-xs text-muted-foreground">
          Token-savings breakdown across Chrome MV3 Side Panel form inspections and injections.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-1">
            <CardDescription className="text-xs">Autofill Runs</CardDescription>
            <CardTitle className="font-mono text-2xl">{logs.length}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardDescription className="text-xs">Matched Locally (0 tok)</CardDescription>
            <CardTitle className="font-mono text-2xl text-emerald-400">{totalFuzzy}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardDescription className="text-xs">AI Fields / Tokens</CardDescription>
            <CardTitle className="font-mono text-2xl text-[#828FFF]">
              {totalAi} <span className="text-sm text-muted-foreground">/ {totalTokens} tok</span>
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Injection History</CardTitle>
        </CardHeader>
        <CardContent>
          {logs.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">
              Open any form in Chrome, click Inspect Active Form in the WebPilot Side Panel, and inject values to see logs here.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Page</TableHead>
                  <TableHead>Fields</TableHead>
                  <TableHead>Fuzzy (0 tok)</TableHead>
                  <TableHead>AI</TableHead>
                  <TableHead>Injected</TableHead>
                  <TableHead>Tokens</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="max-w-[260px] truncate font-mono text-xs">
                      {log.page_title || log.page_url}
                    </TableCell>
                    <TableCell className="font-mono text-xs">{log.total_fields}</TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className="border-emerald-500/40 bg-emerald-500/10 font-mono text-[11px] text-emerald-400"
                      >
                        {log.fuzzy_matched_count}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{log.ai_matched_count}</TableCell>
                    <TableCell className="font-mono text-xs">{log.injected_count}</TableCell>
                    <TableCell className="font-mono text-xs">{log.tokens_used}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
