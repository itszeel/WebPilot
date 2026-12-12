import type {
  AutofillLogDTO,
  LocatorSpec,
  ProfileDTO,
  SecretSummaryDTO,
  WorkflowDTO,
  WorkflowRunDTO,
} from '@webpilot/shared'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `HTTP ${res.status}`)
  }
  if (res.status === 204) {
    return undefined as T
  }
  return (await res.json()) as T
}

export const api = {
  listWorkflows: () => request<WorkflowDTO[]>('/api/workflows'),
  createWorkflow: (body: unknown) =>
    request<WorkflowDTO>('/api/workflows', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  updateWorkflow: (id: number, body: unknown) =>
    request<WorkflowDTO>(`/api/workflows/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  toggleSchedule: (id: number, scheduleEnabled: boolean, scheduleCron?: string | null) =>
    request<WorkflowDTO>(`/api/workflows/${id}/schedule`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schedule_enabled: scheduleEnabled,
        schedule_cron: scheduleCron ?? null,
      }),
    }),
  deleteWorkflow: (id: number) => request<void>(`/api/workflows/${id}`, { method: 'DELETE' }),
  resetWorkflowCache: (id: number) =>
    request<WorkflowDTO>(`/api/workflows/${id}/reset-cache`, { method: 'POST' }),
  triggerRun: (
    workflowId: number,
    profileId: number | null,
    targetUrlOverride?: string | null
  ) =>
    request<WorkflowRunDTO>(`/api/workflows/${workflowId}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profile_id: profileId,
        target_url_override: targetUrlOverride ?? null,
      }),
    }),
  listRuns: () => request<WorkflowRunDTO[]>('/api/workflows/runs'),
  getRun: (runId: number) => request<WorkflowRunDTO>(`/api/workflows/runs/${runId}`),
  resumeRun: (
    runId: number,
    action: 'retry_step' | 'mark_step_complete' | 'abort',
    overrideLocator?: LocatorSpec | null
  ) =>
    request<{ run_id: number; resumed: boolean }>(`/api/workflows/runs/${runId}/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, override_locator: overrideLocator ?? null }),
    }),
  listProfiles: () => request<ProfileDTO[]>('/api/profiles'),
  uploadProfile: (file: File, name?: string) => {
    const form = new FormData()
    form.append('file', file)
    if (name) form.append('name', name)
    return request<ProfileDTO>('/api/profiles/upload', { method: 'POST', body: form })
  },
  updateProfile: (id: number, name: string, structuredData: Record<string, unknown>) =>
    request<ProfileDTO>(`/api/profiles/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, structured_data: structuredData }),
    }),
  deleteProfile: (id: number) => request<void>(`/api/profiles/${id}`, { method: 'DELETE' }),
  listSecrets: () => request<SecretSummaryDTO[]>('/api/secrets'),
  upsertSecret: (name: string, value: string) =>
    request<SecretSummaryDTO>('/api/secrets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, value }),
    }),
  deleteSecret: (id: number) => request<void>(`/api/secrets/${id}`, { method: 'DELETE' }),
  listAutofillLogs: () => request<AutofillLogDTO[]>('/api/autofill/logs'),
}

export function subscribeRunEvents(
  runId: number,
  onEvent: (data: Record<string, unknown>) => void
): () => void {
  const source = new EventSource(`/api/workflows/runs/${runId}/events`)
  source.onmessage = (evt) => {
    try {
      onEvent(JSON.parse(evt.data) as Record<string, unknown>)
    } catch {
      // Ignore malformed SSE payload
    }
  }
  return () => source.close()
}
