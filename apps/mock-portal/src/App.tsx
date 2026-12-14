import { useRef, useState, type DragEvent } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  FileCheck2,
  FileUp,
  Pencil,
  ShieldAlert,
  Trash2,
} from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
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
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import { getFaultConfig, readFaultMode, type FaultMode } from './faultInjection'

interface FormState {
  companyName: string
  contactEmail: string
  invoiceDate: string
  vendorTier: string
  prioritySla: string
  taxId: string
  agreeTerms: boolean
  notes: string
  uploadedFilename: string
  uploadedFileSize: number
  uploadedFileType: string
}

const SLA_OPTIONS = ['Standard (48h)', 'Priority (12h)', 'Critical (2h)']

const WIZARD_STEPS: Array<{ id: 1 | 2 | 3 | 4; short: string; title: string }> = [
  { id: 1, short: 'Details', title: 'Step 1 of 4 — Organization & Invoice Details' },
  { id: 2, short: 'Compliance', title: 'Step 2 of 4 — Compliance & Routing Notes' },
  { id: 3, short: 'Documents', title: 'Step 3 of 4 — Supporting Document Upload' },
  { id: 4, short: 'Review', title: 'Step 4 of 4 — Review & Submit' },
]

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function App() {
  const [faultMode, setFaultMode] = useState<FaultMode>(() => readFaultMode())
  const cfg = getFaultConfig(faultMode)

  const [modalOpen, setModalOpen] = useState<boolean>(cfg.showBlockingModal)
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1)
  const [submitted, setSubmitted] = useState(false)
  const [slaOpen, setSlaOpen] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [form, setForm] = useState<FormState>({
    companyName: '',
    contactEmail: '',
    invoiceDate: '',
    vendorTier: 'Standard',
    prioritySla: 'Standard (48h)',
    taxId: '',
    agreeTerms: false,
    notes: '',
    uploadedFilename: '',
    uploadedFileSize: 0,
    uploadedFileType: '',
  })

  const applyUploadedFile = (file: File | null | undefined) => {
    if (!file) {
      setForm((prev) => ({
        ...prev,
        uploadedFilename: '',
        uploadedFileSize: 0,
        uploadedFileType: '',
      }))
      return
    }
    setForm((prev) => ({
      ...prev,
      uploadedFilename: file.name,
      uploadedFileSize: file.size,
      uploadedFileType: file.type || 'application/octet-stream',
    }))
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragActive(false)
    const file = e.dataTransfer.files?.[0]
    if (file) {
      applyUploadedFile(file)
      if (fileInputRef.current && e.dataTransfer.files) {
        fileInputRef.current.files = e.dataTransfer.files
      }
    }
  }

  const switchMode = (nextMode: FaultMode) => {
    const url = new URL(window.location.href)
    if (nextMode === 0) url.searchParams.delete('broken')
    else url.searchParams.set('broken', String(nextMode))
    window.history.replaceState({}, '', url.toString())
    setFaultMode(nextMode)
    setModalOpen(nextMode === 1)
    setStep(1)
    setSubmitted(false)
  }

  return (
    <div className="min-h-screen bg-secondary px-4 py-8 text-foreground sm:px-6 lg:py-10">
      <div className="mx-auto max-w-4xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card px-5 py-4 shadow-2xs">
          <div className="flex items-center gap-3">
            <svg viewBox="0 0 32 32" fill="none" className="h-9 w-9 shrink-0" aria-hidden="true">
              <rect width="32" height="32" rx="8" fill="#171717" />
              <rect x="9" y="9" width="14" height="14" rx="3" stroke="#FFFFFF" strokeWidth="2" />
              <path d="M13 14.5H19M13 18H17" stroke="#0070F3" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-foreground">
                Vendor Onboarding Portal
              </h1>
              <p className="text-xs text-muted-foreground">
                White-surface React sandbox for 0-token Playwright automation, self-healing &amp; MV3 autofill
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              variant="outline"
              className={`gap-1 font-mono text-[11px] ${
                faultMode === 0
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : faultMode === 1
                    ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#0070F3]'
                    : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
            >
              {faultMode === 0 && <CheckCircle2 className="h-3 w-3" aria-hidden="true" />}
              {faultMode === 1 && <AlertTriangle className="h-3 w-3" aria-hidden="true" />}
              {faultMode === 2 && <ShieldAlert className="h-3 w-3" aria-hidden="true" />}
              {faultMode === 0 ? 'Normal' : `?broken=${faultMode}`}
            </Badge>
            <Button
              size="sm"
              variant={faultMode === 0 ? 'default' : 'outline'}
              onClick={() => switchMode(0)}
            >
              Normal
            </Button>
            <Button
              size="sm"
              variant={faultMode === 1 ? 'default' : 'outline'}
              onClick={() => switchMode(1)}
            >
              ?broken=1
            </Button>
            <Button
              size="sm"
              variant={faultMode === 2 ? 'default' : 'outline'}
              onClick={() => switchMode(2)}
            >
              ?broken=2
            </Button>
          </div>
        </header>

        <Dialog open={modalOpen} onOpenChange={setModalOpen}>
          <DialogContent showCloseButton={false} className="w-full max-w-[calc(100vw-2rem)] sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Quarterly Platform Notice</DialogTitle>
              <DialogDescription>
                Unexpected modal injected by ?broken=1 to verify compound self-healing and modal dismissal.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button onClick={() => setModalOpen(false)}>Dismiss Notice</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {faultMode === 2 ? (
          <Alert
            role="status"
            aria-live="polite"
            variant="destructive"
            className="border-red-200 bg-red-50 text-red-800"
          >
            <ShieldAlert className="h-4 w-4 text-red-600" aria-hidden="true" />
            <AlertTitle>Maintenance Window — Form Controls Unavailable</AlertTitle>
            <AlertDescription className="text-red-700">
              Simulated catastrophic breakage (?broken=2) to trigger circuit breaker and WAITING_HUMAN takeover.
            </AlertDescription>
          </Alert>
        ) : submitted ? (
          <Card data-testid="submission-receipt" className="shadow-2xs">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base text-emerald-700">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                Submission Confirmed
              </CardTitle>
              <CardDescription>
                Vendor record submitted for {form.companyName || 'Organization'}.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="grid gap-2 rounded-lg border border-border bg-secondary p-4 font-mono text-xs text-muted-foreground sm:grid-cols-2">
                <div>Company: <span className="text-foreground">{form.companyName}</span></div>
                <div>Email: <span className="text-foreground">{form.contactEmail}</span></div>
                <div>Date: <span className="text-foreground">{form.invoiceDate}</span></div>
                <div>Tier: <span className="text-foreground">{form.vendorTier}</span></div>
                <div>SLA: <span className="text-foreground">{form.prioritySla}</span></div>
                <div>Tax ID: <span className="text-foreground">{form.taxId}</span></div>
                <div>Document: <span className="text-foreground">{form.uploadedFilename || 'None'}</span></div>
                <div>Notes: <span className="text-foreground">{form.notes || '—'}</span></div>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setSubmitted(false)
                  setStep(1)
                }}
              >
                Start Another Submission
              </Button>
            </CardContent>
          </Card>
        ) : (
          <Card className="shadow-2xs">
            <CardHeader className="pb-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base">
                    {WIZARD_STEPS.find((s) => s.id === step)?.title}
                  </CardTitle>
                  <CardDescription>
                    Controlled React inputs for deterministic automation and MV3 autofill.
                  </CardDescription>
                </div>
                <nav aria-label="Onboarding steps" className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums">
                  {WIZARD_STEPS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setStep(item.id)}
                      aria-current={step === item.id ? 'step' : undefined}
                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 transition-colors ${
                        step === item.id
                          ? 'border-[#0070F3] bg-[#EFF6FF] font-medium text-[#0070F3]'
                          : step > item.id
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            : 'border-border bg-secondary text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <span>{item.id}.</span>
                      <span className="hidden sm:inline">{item.short}</span>
                    </button>
                  ))}
                </nav>
              </div>
            </CardHeader>
            <Separator />
            <CardContent className="pt-6">
              {step === 1 && (
                <div className="space-y-5">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor={cfg.companyTestId}>{cfg.companyLabel}</Label>
                      <Input
                        id={cfg.companyTestId}
                        data-testid={cfg.companyTestId}
                        name="company_name"
                        autoComplete="organization"
                        placeholder="Acme Robotics Inc.…"
                        value={form.companyName}
                        onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={cfg.emailTestId}>{cfg.emailLabel}</Label>
                      <Input
                        id={cfg.emailTestId}
                        data-testid={cfg.emailTestId}
                        name="contact_email"
                        type="email"
                        autoComplete="email"
                        spellCheck={false}
                        placeholder="billing@acme.io…"
                        value={form.contactEmail}
                        onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
                      />
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label htmlFor={cfg.dateTestId}>{cfg.dateLabel}</Label>
                      <Input
                        id={cfg.dateTestId}
                        data-testid={cfg.dateTestId}
                        name="invoice_date"
                        type="date"
                        value={form.invoiceDate}
                        onChange={(e) => setForm({ ...form, invoiceDate: e.target.value })}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="vendor-tier-select">Vendor Tier</Label>
                      <select
                        id="vendor-tier-select"
                        name="vendor_tier"
                        value={form.vendorTier}
                        onChange={(e) => setForm({ ...form, vendorTier: e.target.value })}
                        className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <option value="Standard">Standard</option>
                        <option value="Preferred">Preferred</option>
                        <option value="Enterprise">Enterprise</option>
                      </select>
                    </div>

                    <div className="relative space-y-1.5">
                      <Label id="priority-sla-label">Priority SLA</Label>
                      <button
                        type="button"
                        role="combobox"
                        aria-labelledby="priority-sla-label"
                        aria-expanded={slaOpen}
                        onClick={() => setSlaOpen((prev) => !prev)}
                        className="flex h-9 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span>{form.prioritySla}</span>
                      </button>
                      {slaOpen && (
                        <div
                          role="listbox"
                          aria-labelledby="priority-sla-label"
                          className="absolute z-20 mt-1 w-full rounded-md border border-border bg-popover p-1 shadow-md"
                        >
                          {SLA_OPTIONS.map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              role="option"
                              aria-selected={form.prioritySla === opt}
                              onClick={() => {
                                setForm({ ...form, prioritySla: opt })
                                setSlaOpen(false)
                              }}
                              className="flex w-full cursor-pointer items-center rounded px-2 py-1.5 text-left text-xs text-foreground hover:bg-accent"
                            >
                              {opt}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={cfg.taxTestId}>{cfg.taxLabel}</Label>
                    <Input
                      id={cfg.taxTestId}
                      data-testid={cfg.taxTestId}
                      name="tax_id"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="US-94-3829104…"
                      value={form.taxId}
                      onChange={(e) => setForm({ ...form, taxId: e.target.value })}
                    />
                  </div>

                  <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[#171717]"
                      data-testid={cfg.agreeTestId}
                      checked={form.agreeTerms}
                      onChange={(e) => setForm({ ...form, agreeTerms: e.target.checked })}
                    />
                    I confirm vendor onboarding details are accurate.
                  </label>

                  <div className="flex justify-end pt-2">
                    <Button data-testid={cfg.step1NextTestId} onClick={() => setStep(2)}>
                      {cfg.step1NextLabel}
                    </Button>
                  </div>
                </div>
              )}

              {step === 2 && (
                <div className="space-y-5">
                  <div className="space-y-1.5">
                    <Label>Embedded Compliance Notice (iframe)</Label>
                    <iframe
                      title="Compliance Verification Frame"
                      className="h-24 w-full rounded-md border border-border bg-secondary"
                      srcDoc="<html><body style='background:#fafafa;font-family:sans-serif;font-size:12px;padding:12px;color:#52525b'><strong style='color:#171717'>Compliance Frame:</strong> Vendor identity checks active.</body></html>"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="notes-input">Routing &amp; Billing Notes</Label>
                    <Textarea
                      id="notes-input"
                      name="notes"
                      placeholder="Additional routing or billing instructions…"
                      value={form.notes}
                      onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    />
                  </div>

                  <div className="flex justify-between pt-2">
                    <Button variant="outline" onClick={() => setStep(1)}>
                      Back
                    </Button>
                    <Button data-testid={cfg.step2NextTestId} onClick={() => setStep(3)}>
                      {cfg.step2NextLabel}
                    </Button>
                  </div>
                </div>
              )}

              {step === 3 && (
                <div className="space-y-5">
                  <div className="space-y-2">
                    <Label htmlFor="supporting-doc">
                      Supporting Vendor Document (PDF, JSON, CSV, or Image)
                    </Label>
                    <div
                      data-testid="doc-upload-dropzone"
                      onDragOver={(e) => {
                        e.preventDefault()
                        setDragActive(true)
                      }}
                      onDragLeave={() => setDragActive(false)}
                      onDrop={handleDrop}
                      className={`relative flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors ${
                        dragActive
                          ? 'border-[#0070F3] bg-[#EFF6FF]'
                          : form.uploadedFilename
                            ? 'border-emerald-300 bg-emerald-50/50'
                            : 'border-border bg-secondary/60 hover:border-[#0070F3]/60 hover:bg-secondary'
                      }`}
                    >
                      <input
                        ref={fileInputRef}
                        id="supporting-doc"
                        data-testid={cfg.docUploadTestId}
                        name="supporting_document"
                        type="file"
                        accept=".pdf,.json,.csv,.txt,.png,.jpg,.jpeg"
                        aria-label="Supporting Vendor Document"
                        onChange={(e) => applyUploadedFile(e.target.files?.[0])}
                        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                      />
                      <div className="flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card shadow-2xs">
                        {form.uploadedFilename ? (
                          <FileCheck2 className="h-5 w-5 text-emerald-600" aria-hidden="true" />
                        ) : (
                          <FileUp className="h-5 w-5 text-[#0070F3]" aria-hidden="true" />
                        )}
                      </div>
                      <div className="space-y-0.5">
                        <p className="text-sm font-medium text-foreground">
                          {form.uploadedFilename
                            ? 'Document attached — drop or click to replace'
                            : 'Drag & drop your vendor document here, or click to browse'}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Supports W-9, vendor sheet, invoice PDF, JSON, or CSV (or attach directly via WebPilot Extension)
                        </p>
                      </div>
                    </div>

                    {form.uploadedFilename && (
                      <div
                        data-testid="uploaded-doc-preview"
                        className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <FileCheck2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-emerald-950">
                              {form.uploadedFilename}
                            </p>
                            <p className="font-mono text-[11px] text-emerald-800">
                              {formatBytes(form.uploadedFileSize)} · {form.uploadedFileType || 'document'}
                            </p>
                          </div>
                        </div>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          className="shrink-0 text-emerald-900 hover:bg-emerald-100"
                          onClick={() => {
                            applyUploadedFile(null)
                            if (fileInputRef.current) fileInputRef.current.value = ''
                          }}
                        >
                          <Trash2 className="mr-1 h-3 w-3" aria-hidden="true" />
                          Remove
                        </Button>
                      </div>
                    )}
                  </div>

                  <div className="flex justify-between pt-2">
                    <Button variant="outline" onClick={() => setStep(2)}>
                      Back
                    </Button>
                    <Button data-testid={cfg.step3NextTestId} onClick={() => setStep(4)}>
                      {cfg.step3NextLabel}
                    </Button>
                  </div>
                </div>
              )}

              {step === 4 && (
                <div className="space-y-5">
                  <div className="space-y-3">
                    <div className="rounded-lg border border-border bg-secondary p-4 text-xs">
                      <div className="mb-2 flex items-center justify-between">
                        <span className="font-medium text-foreground">Organization &amp; Invoice</span>
                        <button
                          type="button"
                          onClick={() => setStep(1)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0070F3] hover:underline"
                        >
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                          Edit
                        </button>
                      </div>
                      <div className="grid gap-1.5 font-mono text-muted-foreground sm:grid-cols-2">
                        <div>Company: <span className="text-foreground">{form.companyName || '—'}</span></div>
                        <div>Contact Email: <span className="text-foreground">{form.contactEmail || '—'}</span></div>
                        <div>Invoice Date: <span className="text-foreground">{form.invoiceDate || '—'}</span></div>
                        <div>Vendor Tier: <span className="text-foreground">{form.vendorTier}</span></div>
                        <div>Priority SLA: <span className="text-foreground">{form.prioritySla}</span></div>
                        <div>Tax ID: <span className="text-foreground">{form.taxId || '—'}</span></div>
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded-lg border border-border bg-secondary p-4 text-xs">
                        <div className="mb-1.5 flex items-center justify-between">
                          <span className="font-medium text-foreground">Compliance &amp; Notes</span>
                          <button
                            type="button"
                            onClick={() => setStep(2)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0070F3] hover:underline"
                          >
                            <Pencil className="h-3 w-3" aria-hidden="true" />
                            Edit
                          </button>
                        </div>
                        <p className="font-mono text-muted-foreground">
                          <span className="text-foreground">{form.notes || 'No notes provided'}</span>
                        </p>
                      </div>

                      <div className="rounded-lg border border-border bg-secondary p-4 text-xs">
                        <div className="mb-1.5 flex items-center justify-between">
                          <span className="font-medium text-foreground">Supporting Document</span>
                          <button
                            type="button"
                            onClick={() => setStep(3)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0070F3] hover:underline"
                          >
                            <Pencil className="h-3 w-3" aria-hidden="true" />
                            Edit
                          </button>
                        </div>
                        <p className="font-mono text-muted-foreground">
                          <span className="text-foreground">
                            {form.uploadedFilename
                              ? `${form.uploadedFilename} (${formatBytes(form.uploadedFileSize)})`
                              : 'None attached'}
                          </span>
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-between pt-2">
                    <Button variant="outline" onClick={() => setStep(3)}>
                      Back
                    </Button>
                    <Button data-testid={cfg.submitTestId} onClick={() => setSubmitted(true)}>
                      {cfg.submitLabel}
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  )
}

export default App
