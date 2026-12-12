import { useMemo, useState } from 'react'
import { type ColumnDef } from '@tanstack/react-table'
import type { AutofillLogDTO } from '@webpilot/shared'
import { DataTable } from '@/components/DataTable'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface Props {
  logs: AutofillLogDTO[]
}

const numFmt = new Intl.NumberFormat()

export function AutofillLogsPage({ logs }: Props) {
  const [filter, setFilter] = useState('')

  const filteredLogs = useMemo(
    () =>
      logs.filter((l) => {
        const q = filter.trim().toLowerCase()
        if (!q) return true
        return l.page_url.toLowerCase().includes(q) || l.page_title.toLowerCase().includes(q)
      }),
    [logs, filter]
  )

  const totalFuzzy = filteredLogs.reduce((acc, l) => acc + l.fuzzy_matched_count, 0)
  const totalAi = filteredLogs.reduce((acc, l) => acc + l.ai_matched_count, 0)
  const totalTokens = filteredLogs.reduce((acc, l) => acc + l.tokens_used, 0)

  const columns: ColumnDef<AutofillLogDTO, unknown>[] = useMemo(
    () => [
      {
        id: 'page',
        header: 'Target Page',
        cell: ({ row }) => (
          <div className="max-w-[360px]">
            <div className="truncate text-xs font-medium text-foreground">
              {row.original.page_title || 'Untitled Form'}
            </div>
            <div className="truncate font-mono text-[11px] text-muted-foreground">
              {row.original.page_url}
            </div>
          </div>
        ),
      },
      {
        id: 'total_fields',
        header: () => <div className="text-right">Fields</div>,
        cell: ({ row }) => (
          <div className="text-right font-mono text-xs tabular-nums">
            {numFmt.format(row.original.total_fields)}
          </div>
        ),
      },
      {
        id: 'fuzzy',
        header: () => <div className="text-right">Fuzzy (0 tok)</div>,
        cell: ({ row }) => (
          <div className="text-right">
            <Badge
              variant="outline"
              className="border-emerald-200 bg-emerald-50 font-mono text-[11px] tabular-nums text-emerald-700"
            >
              {numFmt.format(row.original.fuzzy_matched_count)}
            </Badge>
          </div>
        ),
      },
      {
        id: 'ai',
        header: () => <div className="text-right">AI Matched</div>,
        cell: ({ row }) => (
          <div className="text-right font-mono text-xs tabular-nums">
            {numFmt.format(row.original.ai_matched_count)}
          </div>
        ),
      },
      {
        id: 'injected',
        header: () => <div className="text-right">Injected</div>,
        cell: ({ row }) => (
          <div className="text-right font-mono text-xs tabular-nums">
            {numFmt.format(row.original.injected_count)}
          </div>
        ),
      },
      {
        id: 'tokens',
        header: () => <div className="text-right">Tokens</div>,
        cell: ({ row }) => (
          <div className="text-right font-mono text-xs tabular-nums">
            {numFmt.format(row.original.tokens_used)}
          </div>
        ),
      },
    ],
    []
  )

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="bg-card shadow-2xs">
          <CardHeader className="px-4 py-3">
            <CardDescription className="text-[11px] font-medium uppercase tracking-wide">
              Autofill Runs
            </CardDescription>
            <CardTitle className="font-mono text-xl tabular-nums">
              {numFmt.format(filteredLogs.length)}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card className="bg-card shadow-2xs">
          <CardHeader className="px-4 py-3">
            <CardDescription className="text-[11px] font-medium uppercase tracking-wide">
              Matched Locally (0 tok)
            </CardDescription>
            <CardTitle className="font-mono text-xl tabular-nums text-emerald-700">
              {numFmt.format(totalFuzzy)}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card className="bg-card shadow-2xs">
          <CardHeader className="px-4 py-3">
            <CardDescription className="text-[11px] font-medium uppercase tracking-wide">
              AI Fields / Tokens
            </CardDescription>
            <CardTitle className="font-mono text-xl tabular-nums text-[#0070F3]">
              {numFmt.format(totalAi)}{' '}
              <span className="text-xs font-normal text-muted-foreground">
                / {numFmt.format(totalTokens)} tok
              </span>
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card className="bg-card shadow-2xs">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
          <div>
            <CardTitle className="text-sm">Extension Injection History</CardTitle>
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
        <CardContent className="p-0">
          <DataTable
            data={filteredLogs}
            columns={columns}
            caption="Chrome Extension form autofill history"
            emptyState={
              <div className="m-5 rounded-lg border border-dashed border-border bg-secondary p-6 text-xs text-muted-foreground">
                <p className="font-medium text-foreground">No autofill injections recorded yet</p>
                <ol className="mt-2 list-inside list-decimal space-y-1">
                  <li>Load the unpacked extension from apps/extension/dist in chrome://extensions.</li>
                  <li>Open http://localhost:5174 and click the WebPilot extension icon.</li>
                  <li>Pick Acme Corp Profile, click Inspect Active Form, then Inject Selected Fields.</li>
                </ol>
              </div>
            }
          />
        </CardContent>
      </Card>
    </div>
  )
}
