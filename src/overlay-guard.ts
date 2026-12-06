// Third-party ad scripts (rev.iq) and some anti-adblock shims drop a full-viewport
// node on <body> that swallows clicks until their popup finishes rendering. That is
// why the page felt dead until a hard refresh + waiting for the ad to appear. This
// guard lets clicks through any INVISIBLE full-screen overlay that is not part of our
// app (#root), while leaving a visible popup (one with actual content) fully clickable.

const APP_ROOT_ID = 'root'
const COVER_FRACTION = 0.6 // must cover ≥60% of the viewport to count as a page cover
const WATCH_MS = 20_000 // ad scripts inject late; watch for a while, then stop

function viewportArea() {
  return Math.max(1, window.innerWidth * window.innerHeight)
}

// An overlay is a click-trap when it covers the viewport, floats above content, and
// is effectively invisible — transparent/near-zero-opacity and holding no real pixels.
function isInvisibleCover(el: HTMLElement): boolean {
  if (el.id === APP_ROOT_ID || el.closest(`#${APP_ROOT_ID}`)) return false
  const tag = el.tagName
  if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'TEMPLATE') return false
  const style = getComputedStyle(el)
  if (style.position !== 'fixed' && style.position !== 'absolute') return false
  if (style.pointerEvents === 'none') return false
  const rect = el.getBoundingClientRect()
  const covers = (rect.width * rect.height) / viewportArea() >= COVER_FRACTION
  if (!covers) return false
  // Visible content means it is a real popup the user wants — leave it alone.
  const opacity = Number(style.opacity)
  const transparentBg = style.backgroundColor === 'rgba(0, 0, 0, 0)' || style.backgroundColor === 'transparent'
  const empty = el.childElementCount === 0 && !el.textContent?.trim()
  return opacity <= 0.02 || (transparentBg && empty)
}

function tame() {
  for (const el of Array.from(document.body.children)) {
    if (el instanceof HTMLElement && isInvisibleCover(el)) {
      el.style.setProperty('pointer-events', 'none', 'important')
    }
  }
}

export function guardAgainstOverlayTraps() {
  if (typeof document === 'undefined') return
  const run = () => {
    try {
      tame()
    } catch {}
  }
  run()
  const observer = new MutationObserver(run)
  try {
    observer.observe(document.body, { childList: true, attributes: true, attributeFilter: ['style', 'class'], subtree: false })
  } catch {}
  window.setTimeout(() => observer.disconnect(), WATCH_MS)
}
