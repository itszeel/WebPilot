import { injectFormValues, type InjectionPayloadItem } from './injector'
import { inspectActiveForm, observeStepChanges } from './inspector'

declare global {
  interface Window {
    __wpContentInitialized?: boolean
  }
}

if (!window.__wpContentInitialized) {
  window.__wpContentInitialized = true

  observeStepChanges(() => {
    void chrome.runtime.sendMessage({ action: 'STEP_FIELDS_CHANGED' }).catch(() => undefined)
  })

  chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
    if (request?.action === 'INSPECT_FORM') {
      const fields = inspectActiveForm()
      sendResponse({
        fields,
        page_url: window.location.href,
        page_title: document.title,
      })
      return false
    }

    if (request?.action === 'INJECT_VALUES') {
      const items = (request.items ?? []) as InjectionPayloadItem[]
      void injectFormValues(items).then((results) => sendResponse({ results }))
      return true
    }

    return false
  })
}
