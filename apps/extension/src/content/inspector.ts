import type { FormField } from '@webpilot/shared'

const FIELD_SELECTOR =
  'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="file"]), textarea, select, [role="combobox"], [contenteditable="true"]'

const elementMap = new Map<string, HTMLElement>()

export function getRegisteredElement(fieldId: string): HTMLElement | undefined {
  return elementMap.get(fieldId)
}

function isVisible(el: HTMLElement): boolean {
  const style = window.getComputedStyle(el)
  if (style.display === 'none' || style.visibility === 'hidden') return false
  const rect = el.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}

function walkControls(root: Document | ShadowRoot, out: HTMLElement[]): void {
  root.querySelectorAll<HTMLElement>(FIELD_SELECTOR).forEach((el) => {
    if (isVisible(el)) out.push(el)
  })
  root.querySelectorAll<HTMLElement>('*').forEach((el) => {
    if (el.shadowRoot) {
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
  const elements: HTMLElement[] = []
  walkControls(document, elements)

  return elements.map((el, index) => {
    const fieldId = `wp_field_${index + 1}`
    elementMap.set(fieldId, el)

    const inputEl = el as HTMLInputElement
    const currentValuePresent =
      el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement
        ? Boolean(el.value)
        : Boolean(el.textContent?.trim())

    return {
      field_id: fieldId,
      tag: el.tagName.toLowerCase(),
      input_type: el.getAttribute('role') === 'combobox' ? 'combobox' : inputEl.type || el.tagName.toLowerCase(),
      name: el.getAttribute('name') || '',
      id: el.getAttribute('id') || '',
      label: resolveLabel(el),
      placeholder: el.getAttribute('placeholder') || '',
      aria_label: el.getAttribute('aria-label') || '',
      section_heading: resolveSectionHeading(el),
      current_value_present: currentValuePresent,
      options: resolveOptions(el),
    }
  })
}

export function observeStepChanges(onStepChanged: () => void): () => void {
  let timer: number | undefined
  let lastCount = document.querySelectorAll(FIELD_SELECTOR).length

  const observer = new MutationObserver(() => {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      const nextCount = document.querySelectorAll(FIELD_SELECTOR).length
      if (nextCount !== lastCount) {
        lastCount = nextCount
        onStepChanged()
      }
    }, 350)
  })

  observer.observe(document.body, { childList: true, subtree: true })
  return () => observer.disconnect()
}
