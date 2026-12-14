export type FaultMode = 0 | 1 | 2;

export interface FaultConfig {
  mode: FaultMode;
  showBlockingModal: boolean;
  companyTestId: string;
  companyLabel: string;
  emailTestId: string;
  emailLabel: string;
  dateTestId: string;
  dateLabel: string;
  taxTestId: string;
  taxLabel: string;
  agreeTestId: string;
  docUploadTestId: string;
  step1NextTestId: string;
  step1NextLabel: string;
  step2NextTestId: string;
  step2NextLabel: string;
  step3NextTestId: string;
  step3NextLabel: string;
  submitTestId: string;
  submitLabel: string;
}

export function readFaultMode(): FaultMode {
  const param = new URLSearchParams(window.location.search).get("broken");
  if (param === "1") return 1;
  if (param === "2") return 2;
  return 0;
}

export function getFaultConfig(mode: FaultMode): FaultConfig {
  if (mode === 1) {
    return {
      mode,
      showBlockingModal: true,
      companyTestId: "org-legal-title-v2",
      companyLabel: "Organization Legal Name",
      emailTestId: "billing-inbox-v2",
      emailLabel: "Billing Contact Email",
      dateTestId: "statement-date-v2",
      dateLabel: "Statement Date",
      taxTestId: "ein-tax-code-v2",
      taxLabel: "Federal Tax ID / EIN",
      agreeTestId: "consent-policy-v2",
      docUploadTestId: "supporting-doc-v2",
      step1NextTestId: "wizard-next-v2",
      step1NextLabel: "Proceed to Verification",
      step2NextTestId: "wizard-docs-v2",
      step2NextLabel: "Proceed to Documents",
      step3NextTestId: "wizard-review-v2",
      step3NextLabel: "Continue to Summary",
      submitTestId: "finalize-onboarding-v2",
      submitLabel: "Finalize Onboarding",
    };
  }

  return {
    mode,
    showBlockingModal: false,
    companyTestId: "company-name-input",
    companyLabel: "Company Name",
    emailTestId: "contact-email-input",
    emailLabel: "Contact Email",
    dateTestId: "invoice-date-input",
    dateLabel: "Invoice Date",
    taxTestId: "tax-id-input",
    taxLabel: "Tax ID",
    agreeTestId: "agree-terms-checkbox",
    docUploadTestId: "supporting-doc-input",
    step1NextTestId: "step1-continue-btn",
    step1NextLabel: "Continue to Step 2",
    step2NextTestId: "step2-continue-btn",
    step2NextLabel: "Continue to Document Upload",
    step3NextTestId: "step3-continue-btn",
    step3NextLabel: "Continue to Review",
    submitTestId: "submit-portal-btn",
    submitLabel: "Submit Onboarding",
  };
}
