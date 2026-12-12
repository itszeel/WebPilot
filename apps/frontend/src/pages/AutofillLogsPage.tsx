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
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm">Extension Autofill Audit Logs</CardTitle>
        <CardDescription className="text-xs">
          Tracks 0-token local fuzzy matches vs. key-only LangChain fallback across form injections.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {logs.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">
            No extension autofill injections logged yet.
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
                    <Badge variant="outline" className="font-mono text-[11px]">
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
  )
}
