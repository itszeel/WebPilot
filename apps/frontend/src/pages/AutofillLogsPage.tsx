import { useState } from 'react'
import type { AutofillLogDTO } from '@webpilot/shared'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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

const numFmt = new Intl.NumberFormat()

export function AutofillLogsPage({ logs }: Props) {
  const [filter, setFilter] = useState('')

  const filteredLogs = logs.filter((l) => {
    const q = filter.trim().toLowerCase()
    if (!q) return true
    return l.page_url.toLowerCase().includes(q) || l.page_title.toLowerCase().includes(q)
  })

  const totalFuzzy = filteredLogs.reduce((acc, l) => acc + l.fuzzy_matched_count, 0)
  const totalAi = filteredLogs.reduce((acc, l) => acc + l.ai_matched_count, 0)
  const totalTokens = filteredLogs.reduce((acc, l) => acc + l.tokens_used, 0)

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 lg:overflow-y-auto lg:pr-1">
      <div className="shrink-0 border-b border-border pb-3">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Extension Activity</h1>
        <p className="text-xs text-muted-foreground">
          Token-savings breakdown across Chrome MV3 Side Panel form inspections and injections.
        </p>
      </div>

      <div className="grid shrink-0 gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-3">
            <CardDescription className="text-xs">Autofill Runs</CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums">
              {numFmt.format(filteredLogs.length)}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-3">
            <CardDescription className="text-xs">Matched Locally (0 tok)</CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums text-emerald-700">
              {numFmt.format(totalFuzzy)}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-3">
            <CardDescription className="text-xs">AI Fields / Tokens</CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums text-[#0070F3]">
              {numFmt.format(totalAi)}{' '}
              <span className="text-sm font-normal text-muted-foreground">
                / {numFmt.format(totalTokens)} tok
              </span>
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card className="flex min-h-0 flex-1 flex-col">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 pb-3">
          <div>
            <CardTitle className="text-sm">Injection History</CardTitle>
            <CardDescription className="text-xs">
              Shows page URL, 0-token local matches vs. LLM key-only matches, and injected count.
            </CardDescription>
          </div>
          <div className="w-full sm:w-64">
            <Label htmlFor="log-filter-input" className="sr-only">
              Filter extension logs by URL or title
            </Label>
            <Input
              id="log-filter-input"
              autoComplete="off"
              className="h-8 text-xs"
              placeholder="Filter by page URL or title…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
        </CardHeader>
        <CardContent className="min-h-0 flex-1 overflow-auto">
          {filteredLogs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-secondary p-6 text-xs text-muted-foreground">
              <p className="font-medium text-foreground">No autofill injections recorded yet</p>
              <ol className="mt-2 list-inside list-decimal space-y-1">
                <li>Load the unpacked extension from apps/extension/dist in chrome://extensions.</li>
                <li>Open http://localhost:5174 and click the WebPilot extension icon.</li>
                <li>Pick Acme Corp Profile, click Inspect Active Form, then Inject Selected Fields.</li>
              </ol>
            </div>
          ) : (
            <Table>
              <caption className="sr-only">Chrome Extension form autofill history</caption>
              <TableHeader>
                <TableRow>
                  <TableHead>Page</TableHead>
                  <TableHead className="text-right">Fields</TableHead>
                  <TableHead className="text-right">Fuzzy (0 tok)</TableHead>
                  <TableHead className="text-right">AI</TableHead>
                  <TableHead className="text-right">Injected</TableHead>
                  <TableHead className="text-right">Tokens</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredLogs.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="max-w-[320px]">
                      <div className="truncate text-xs font-medium text-foreground">
                        {log.page_title || 'Untitled Form'}
                      </div>
                      <div className="truncate font-mono text-[11px] text-muted-foreground">
                        {log.page_url}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {numFmt.format(log.total_fields)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Badge
                        variant="outline"
                        className="border-emerald-200 bg-emerald-50 font-mono text-[11px] tabular-nums text-emerald-700"
                      >
                        {numFmt.format(log.fuzzy_matched_count)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {numFmt.format(log.ai_matched_count)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {numFmt.format(log.injected_count)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {numFmt.format(log.tokens_used)}
                    </TableCell>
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
