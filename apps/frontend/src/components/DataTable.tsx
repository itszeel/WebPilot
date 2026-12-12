import type { ReactNode } from 'react'
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

interface DataTableProps<TData> {
  data: TData[]
  columns: ColumnDef<TData, unknown>[]
  caption: string
  getRowClassName?: (row: TData) => string
  emptyState?: ReactNode
}

export function DataTable<TData>({
  data,
  columns,
  caption,
  getRowClassName,
  emptyState,
}: DataTableProps<TData>) {
  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
  })

  if (data.length === 0 && emptyState) {
    return <>{emptyState}</>
  }

  return (
    <Table>
      <caption className="sr-only">{caption}</caption>
      <TableHeader>
        {table.getHeaderGroups().map((headerGroup) => (
          <TableRow key={headerGroup.id} className="bg-secondary/60 hover:bg-secondary/60">
            {headerGroup.headers.map((header) => (
              <TableHead
                key={header.id}
                className="h-9 text-[11px] font-medium tracking-wide text-muted-foreground uppercase"
              >
                {header.isPlaceholder
                  ? null
                  : flexRender(header.column.columnDef.header, header.getContext())}
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.map((row) => (
          <TableRow key={row.id} className={getRowClassName ? getRowClassName(row.original) : ''}>
            {row.getVisibleCells().map((cell) => (
              <TableCell key={cell.id} className="py-2.5 align-middle whitespace-normal">
                {flexRender(cell.column.columnDef.cell, cell.getContext())}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
