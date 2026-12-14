import type { FormField } from '@webpilot/shared'

const FIELD_SELECTOR =
  'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]), textarea, select, [role="combobox"], [contenteditable="true"]'

const elementMap = new Map<string, HTMLElement>()

export function getRegisteredElement(fieldId: string): HTMLElement | undefined {
  return elementMap.get(fieldId)
}

function isVisible(el: HTMLElement): boolean {
  if (el.closest('[inert], [aria-hidden="true"]')) return false
  const style = window.getComputedStyle(el)
  if (style.display === 'none' || style.visibility === 'hidden') return false
  if (el.matches(':disabled')) return false
  const rect = el.getBoundingClientRect()
  if (rect.width > 0 && rect.height > 0) return true
  if (el instanceof HTMLInputElement && el.type === 'file') {
    const container = el.closest('[data-testid*="dropzone"], label, div')
    if (container) {
      const cRect = container.getBoundingClientRect()
      return cRect.width > 0 && cRect.height > 0
    }
  }
  return false
}

function isExtensionOverlayHost(el: HTMLElement): boolean {
  const tag = el.tagName.toLowerCase()
  if (tag === 'vite-error-overlay') return true
  if (el.hasAttribute('data-vite-dev-id')) return true
  const style = window.getComputedStyle(el)
  const z = Number.parseInt(style.zIndex || '0', 10)
  return style.position === 'fixed' && !Number.isNaN(z) && z >= 9999 && !el.closest('[role="dialog"]')
}

function walkControls(root: Document | ShadowRoot, out: HTMLElement[]): void {
  root.querySelectorAll<HTMLElement>(FIELD_SELECTOR).forEach((el) => {
    if (isVisible(el)) out.push(el)
  })
  root.querySelectorAll<HTMLElement>('*').forEach((el) => {
    if (el.shadowRoot && !isExtensionOverlayHost(el)) {
      walkControls(el.shadowRoot, out)
    }
  })
}

function resolveLabel(el: HTMLElement): string {
  const labelledBy = el.getAttribute('aria-labelledby')
  if (labelledBy) {
    const labelText = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent?.trim() || '')
      .filter(Boolean)
      .join(' ')
    if (labelText) return labelText
  }

  const id = el.getAttribute('id')
  if (id) {
    const explicit = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(id)}"]`)
    if (explicit?.textContent?.trim()) return explicit.textContent.trim()
  }

  const parentLabel = el.closest('label')
  if (parentLabel?.textContent?.trim()) return parentLabel.textContent.trim()

  const prev = el.previousElementSibling
  if (prev && (prev.tagName === 'LABEL' || prev.tagName === 'SPAN')) {
    return prev.textContent?.trim() || ''
  }
  return ''
}

function resolveSectionHeading(el: HTMLElement): string {
  const card = el.closest('form, section, [role="region"], fieldset')
  const heading = card?.querySelector('h1, h2, h3, h4, legend')
  return heading?.textContent?.trim() || ''
}

function resolveOptions(el: HTMLElement): string[] {
  if (el instanceof HTMLSelectElement) {
    return Array.from(el.options)
      .map((o) => o.textContent?.trim() || o.value)
      .filter(Boolean)
      .slice(0, 30)
  }
  return []
}

export function inspectActiveForm(): FormField[] {
  elementMap.clear()
  const rawElements: HTMLElement[] = []
  walkControls(document, rawElements)

  const out: FormField[] = []
  let index = 0
  for (const el of rawElements) {
    const name = el.getAttribute('name') || ''
    const id = el.getAttribute('id') || ''
    const label = resolveLabel(el)
    const placeholder = el.getAttribute('placeholder') || ''
    const ariaLabel = el.getAttribute('aria-label') || ''
    const testId = el.getAttribute('data-testid') || ''

    // Skip anonymous controls injected without any form/semantic identity
    if (!name && !id && !label && !placeholder && !ariaLabel && !testId) {
      continue
    }

    index += 1
    const fieldId = `wp_field_${index}`
    elementMap.set(fieldId, el)

    const inputEl = el as HTMLInputElement
    const currentValuePresent =
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
        ? Boolean(el.value)
        : Boolean(el.textContent?.trim())

    out.push({
      field_id: fieldId,
      tag: el.tagName.toLowerCase(),
      input_type:
        el.getAttribute('role') === 'combobox'
          ? 'combobox'
          : inputEl.type || el.tagName.toLowerCase(),
      name,
      id,
      label,
      placeholder,
      aria_label: ariaLabel,
      section_heading: resolveSectionHeading(el),
      current_value_present: currentValuePresent,
      options: resolveOptions(el),
    })
  }
  return out
}

export function hasVisibleBlockingModal(): boolean {
  const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"], [aria-modal="true"]')
  return Array.from(dialogs).some((d) => {
    const style = window.getComputedStyle(d)
    const rect = d.getBoundingClientRect()
    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
  })
}

export async function dismissBlockingModal(): Promise<boolean> {
  const dialogs = Array.from(
    document.querySelectorAll<HTMLElement>('[role="dialog"], [aria-modal="true"]')
  )
  for (const dlg of dialogs) {
    const btn = dlg.querySelector<HTMLElement>('button, [role="button"]')
    if (btn) {
      btn.click()
      await new Promise((r) => setTimeout(r, 280))
      return true
    }
  }
  return false
}

function computeFormFingerprint(): string {
  const parts: string[] = [window.location.href]
  const heading = document.querySelector('main h1, main h2, form h1, form h2, h1, h2')
  if (heading?.textContent?.trim()) {
    parts.push(`h:${heading.textContent.trim().slice(0, 80)}`)
  }
  document.querySelectorAll<HTMLElement>(FIELD_SELECTOR).forEach((el) => {
    if (!isVisible(el)) return
    const type = el.getAttribute('type') || el.getAttribute('role') || el.tagName.toLowerCase()
    const key =
      el.getAttribute('data-testid') ||
      el.getAttribute('name') ||
      el.getAttribute('id') ||
      el.getAttribute('aria-label') ||
      ''
    parts.push(`${el.tagName}:${type}:${key}`)
  })
  return parts.join('|')
}

export function observeStepChanges(onStepChanged: () => void): () => void {
  let timer: number | undefined
  let lastFingerprint = computeFormFingerprint()

  const scheduleCheck = () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      const nextFingerprint = computeFormFingerprint()
      if (nextFingerprint !== lastFingerprint) {
        lastFingerprint = nextFingerprint
        onStepChanged()
      }
    }, 250)
  }

  const observer = new MutationObserver(scheduleCheck)
  observer.observe(document.body, { childList: true, subtree: true, attributes: false })
  window.addEventListener('popstate', scheduleCheck)
  window.addEventListener('hashchange', scheduleCheck)
  return () => {
    window.clearTimeout(timer)
    observer.disconnect()
    window.removeEventListener('popstate', scheduleCheck)
    window.removeEventListener('hashchange', scheduleCheck)
  }
}
