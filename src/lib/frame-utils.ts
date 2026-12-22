const NO_SCROLLBARS = `
  * { scrollbar-width: none !important; scrollbar-gutter: auto !important; }
  *::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
`
const frameStyles = new WeakMap<Document, CSSStyleSheet>()

/** Injects scrollbar-hiding rules into a same-origin proxied iframe document. */
export function hideScrollbars(frame: HTMLIFrameElement) {
  const page = frame.contentDocument
  const root = page?.documentElement
  if (!page || !root?.style) return

  if (root.style.scrollbarWidth !== 'none' || root.style.getPropertyPriority('scrollbar-width') !== 'important') {
    root.style.setProperty('scrollbar-width', 'none', 'important')
  }
  if (root.style.scrollbarGutter !== 'auto' || root.style.getPropertyPriority('scrollbar-gutter') !== 'important') {
    root.style.setProperty('scrollbar-gutter', 'auto', 'important')
  }

  try {
    const view = page.defaultView
    if (view?.CSSStyleSheet && 'adoptedStyleSheets' in page) {
      let sheet = frameStyles.get(page)
      if (!sheet) {
        sheet = new view.CSSStyleSheet()
        sheet.replaceSync(NO_SCROLLBARS)
        frameStyles.set(page, sheet)
      }
      if (!page.adoptedStyleSheets.includes(sheet)) {
        page.adoptedStyleSheets = [...page.adoptedStyleSheets, sheet]
      }
      return
    }
  } catch {
    // Embedded documents differ in their support for constructed stylesheets.
  }

  if (page.head && !page.getElementById('abstract-hide-scrollbars')) {
    const style = page.createElement('style')
    style.id = 'abstract-hide-scrollbars'
    style.textContent = NO_SCROLLBARS
    page.head.appendChild(style)
  }
}
