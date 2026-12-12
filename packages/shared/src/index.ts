export type LocatorStrategy = 'role' | 'label' | 'testid' | 'placeholder' | 'text' | 'css';

export interface LocatorSpec {
  strategy: LocatorStrategy;
  value: string;
  role?: string | null;
}

export type StepActionType =
  | 'goto'
  | 'click'
  | 'fill'
  | 'select_option'
  | 'upload_file'
  | 'download_file'
  | 'switch_frame'
  | 'dismiss_modal'
  | 'extract_paginated'
  | 'wait_for'
  | 'assert_text';

export interface WorkflowStepDTO {
  id?: number;
  step_order: number;
  name: string;
  action_type: StepActionType;
  locator_chain: LocatorSpec[];
  healed_pre_actions?: LocatorSpec[] | null;
  healed_locator?: LocatorSpec | null;
  input_template?: string | null;
  mask_in_logs?: boolean;
  timeout_ms?: number | null;
}

export interface WorkflowDTO {
  id: number;
  name: string;
  description: string;
  target_url: string;
  session_name: string;
  headless: boolean | null;
  schedule_cron: string | null;
  schedule_enabled: boolean;
  max_step_repairs: number | null;
  max_run_failures: number | null;
  created_at: string;
  steps: WorkflowStepDTO[];
}

export type RunStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'WAITING_HUMAN'
  | 'COMPLETED'
  | 'FAILED'
  | 'ABORTED';

export interface StepExecutionDTO {
  id: number;
  run_id: number;
  step_id: number;
  step_name?: string;
  step_order?: number;
  status: 'SUCCESS' | 'HEALED' | 'FAILED' | 'PAUSED' | 'SKIPPED';
  duration_ms: number;
  used_locator: LocatorSpec | null;
  error_message: string | null;
  screenshot_path: string | null;
  created_at: string;
}

export interface RepairEventDTO {
  id: number;
  run_id: number;
  step_execution_id: number;
  step_id: number;
  repair_source: 'AI' | 'HUMAN_OVERRIDE';
  repair_type: string;
  old_locator: LocatorSpec | null;
  new_locator: LocatorSpec | null;
  dismiss_locator: LocatorSpec | null;
  pruned_aria_snapshot: string;
  screenshot_path: string | null;
  reasoning: string;
  confidence: number;
  tokens_used: number;
  created_at: string;
}

export interface WorkflowRunDTO {
  id: number;
  workflow_id: number;
  profile_id: number | null;
  trigger_type: 'manual' | 'scheduled';
  status: RunStatus;
  current_step_order: number;
  failure_count: number;
  tokens_used: number;
  started_at: string;
  finished_at: string | null;
  extracted_output: unknown;
  human_prompt: string | null;
  target_url_override?: string | null;
  step_executions?: StepExecutionDTO[];
  repair_events?: RepairEventDTO[];
}

export interface ProfileDTO {
  id: number;
  name: string;
  source_type: 'json' | 'csv' | 'pdf';
  raw_filename: string | null;
  structured_data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface SecretSummaryDTO {
  id: number;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface FormField {
  field_id: string;
  tag: string;
  input_type: string;
  name: string;
  id: string;
  label: string;
  placeholder: string;
  aria_label: string;
  section_heading: string;
  current_value_present: boolean;
  options: string[];
}

export interface MappedField {
  field_id: string;
  label: string;
  source_key: string | null;
  value: string;
  confidence: number;
  method: 'fuzzy' | 'ai' | 'unmapped';
}

export interface AutofillMapResponse {
  profile_id: number;
  mapped_fields: MappedField[];
  fuzzy_matched_count: number;
  ai_matched_count: number;
  tokens_used: number;
  warning?: string | null;
}

export interface AutofillLogDTO {
  id: number;
  profile_id: number | null;
  page_url: string;
  page_title: string;
  total_fields: number;
  fuzzy_matched_count: number;
  ai_matched_count: number;
  injected_count: number;
  tokens_used: number;
  field_mappings: MappedField[];
  created_at: string;
}
