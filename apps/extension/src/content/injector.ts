import { getRegisteredElement } from './inspector'

export interface InjectionPayloadItem {
  field_id: string
  value: string
}

export interface InjectionResultItem {
  field_id: string
  ok: boolean
  error?: string
}

function normalizeDateForInput(raw: string): string {
  const trimmed = raw.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed
  const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed)
  if (slashMatch) {
    const [, m, d, y] = slashMatch
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
  }
  return trimmed
}

function setNativeValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string
): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? window.HTMLSelectElement.prototype
        : window.HTMLInputElement.prototype

  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  if (setter) {
    setter.call(el, value)
  } else {
    el.value = value
  }

  el.dispatchEvent(new Event('focus', { bubbles: true }))
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
  el.dispatchEvent(new Event('blur', { bubbles: true }))
}

function injectCheckboxOrRadio(el: HTMLInputElement, value: string): void {
  const desired = ['true', '1', 'yes', 'on', 'checked'].includes(value.trim().toLowerCase())
  if (el.checked !== desired) {
    el.click()
  }
}

function injectSelect(el: HTMLSelectElement, value: string): boolean {
  const target = value.trim().toLowerCase()
  const match = Array.from(el.options).find(
    (opt) => opt.value.toLowerCase() === target || (opt.textContent?.trim().toLowerCase() ?? '') === target
  )
  if (!match) return false
  setNativeValue(el, match.value)
  return true
}

async function injectAriaCombobox(el: HTMLElement, value: string): Promise<boolean> {
  el.click()
  await new Promise((r) => setTimeout(r, 120))
  const target = value.trim().toLowerCase()
  const options = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
  const match = options.find((opt) => (opt.textContent?.trim().toLowerCase() ?? '').includes(target))
  if (!match) return false
  match.click()
  return true
}

export async function injectFormValues(
  items: InjectionPayloadItem[]
): Promise<InjectionResultItem[]> {
  const results: InjectionResultItem[] = []

  for (const item of items) {
    const el = getRegisteredElement(item.field_id)
    if (!el) {
      results.push({ field_id: item.field_id, ok: false, error: 'Element no longer in DOM' })
      continue
    }

    try {
      if (el.getAttribute('role') === 'combobox') {
        const ok = await injectAriaCombobox(el, item.value)
        results.push(ok ? { field_id: item.field_id, ok: true } : { field_id: item.field_id, ok: false, error: 'No matching combobox option' })
      } else if (el instanceof HTMLSelectElement) {
        const ok = injectSelect(el, item.value)
        results.push(ok ? { field_id: item.field_id, ok: true } : { field_id: item.field_id, ok: false, error: 'No matching select option' })
      } else if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
        injectCheckboxOrRadio(el, item.value)
        results.push({ field_id: item.field_id, ok: true })
      } else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        const val =
          el instanceof HTMLInputElement && el.type === 'date'
            ? normalizeDateForInput(item.value)
            : item.value
        setNativeValue(el, val)
        results.push({ field_id: item.field_id, ok: true })
      } else if (el.isContentEditable) {
        el.focus()
        el.textContent = item.value
        el.dispatchEvent(new InputEvent('input', { bubbles: true, data: item.value }))
        results.push({ field_id: item.field_id, ok: true })
      } else {
        results.push({ field_id: item.field_id, ok: false, error: 'Unsupported element type' })
      }
    } catch (err) {
      results.push({
        field_id: item.field_id,
        ok: false,
        error: err instanceof Error ? err.message : 'Injection failed',
      })
    }
  }

  return results
}
