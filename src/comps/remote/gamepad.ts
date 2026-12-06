export const GAMEPAD_KEYS = ['Enter', 'Tab', 'Space', 'Backspace', 'ShiftLeft', 'ControlLeft'] as const
export type GamepadKey = (typeof GAMEPAD_KEYS)[number]

type Stick = { x: number; y: number }
type Snapshot = {
  move: Stick
  scroll: Stick
  accept: boolean
  rightClick: boolean
  back: boolean
  settings: boolean
  fullscreen: boolean
  navigate: Stick
  keys: Partial<Record<GamepadKey, boolean>>
}

const deadzone = 0.25
const pressed = (pad: Gamepad, index: number) => Boolean(pad.buttons[index]?.pressed)
const axis = (x: number, y: number): Stick => {
  const magnitude = Math.hypot(x, y)
  if (magnitude < deadzone) return { x: 0, y: 0 }
  const scale = Math.min(1, (magnitude - deadzone) / (1 - deadzone)) / magnitude
  return { x: x * scale, y: y * scale }
}

function snapshot(pad: Gamepad, connected: boolean): Snapshot {
  return {
    move: axis(pad.axes[0] ?? 0, pad.axes[1] ?? 0),
    scroll: axis(pad.axes[2] ?? 0, pad.axes[3] ?? 0),
    accept: pressed(pad, 0),
    rightClick: pressed(pad, 2),
    back: pressed(pad, 1),
    settings: pressed(pad, 3),
    fullscreen: pressed(pad, 9),
    navigate: connected ? { x: 0, y: 0 } : axis(
      (pressed(pad, 15) ? 1 : 0) - (pressed(pad, 14) ? 1 : 0) + (pad.axes[0] ?? 0),
      (pressed(pad, 13) ? 1 : 0) - (pressed(pad, 12) ? 1 : 0) + (pad.axes[1] ?? 0),
    ),
    keys: connected ? {
      Enter: pressed(pad, 4),
      Tab: pressed(pad, 5),
      Space: pressed(pad, 6),
      Backspace: pressed(pad, 7),
      ShiftLeft: (pad.buttons[6]?.value ?? 0) > 0.5,
      ControlLeft: (pad.buttons[7]?.value ?? 0) > 0.5,
    } : {},
  }
}

export type GamepadActions = {
  connected: () => boolean
  pointer: (x: number, y: number, scrollX: number, scrollY: number) => void
  click: (right: boolean, down: boolean) => void
  key: (key: GamepadKey, down: boolean) => void
  back: () => void
  fullscreen: () => void
  settings: () => void
  available: (available: boolean) => void
}

// Standard Xbox mapping: left stick moves the remote pointer, right stick
// scrolls, A clicks, X right-clicks. Setup screens use spatial navigation.
export function connectGamepad(root: HTMLElement, actions: GamepadActions): () => void {
  let frame = 0
  let previous: Snapshot | undefined
  let wasAvailable = false
  let pendingEdges: Snapshot | undefined
  let edgeStartedInText = false
  let exitTextEdit = false
  let lastMove = 0
  let lastFrame = performance.now()
  let active = true

  const moveFocus = (direction: Stick) => {
    const elements = [...root.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input, select, summary')]
      .filter((element) => {
        const rect = element.getBoundingClientRect()
        return element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden' && rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth
      })
    if (!elements.length) return
    const current = document.activeElement as HTMLElement | null
    if (!current || !elements.includes(current)) {
      elements[0].focus()
      return
    }
    const from = current.getBoundingClientRect()
    const origin = { x: from.left + from.width / 2, y: from.top + from.height / 2 }
    const length = Math.hypot(direction.x, direction.y) || 1
    const unit = { x: direction.x / length, y: direction.y / length }
    let best: HTMLElement | undefined
    let score = Infinity
    for (const element of elements) {
      if (element === current) continue
      const rect = element.getBoundingClientRect()
      const delta = { x: rect.left + rect.width / 2 - origin.x, y: rect.top + rect.height / 2 - origin.y }
      const forward = delta.x * unit.x + delta.y * unit.y
      if (forward <= 0) continue
      const sideways = Math.abs(delta.x * unit.y - delta.y * unit.x)
      const candidate = forward + sideways * 2
      if (candidate < score) { score = candidate; best = element }
    }
    ;(best ?? elements[0]).focus()
  }

  const tick = (now: number) => {
    if (!active) return
    const elapsed = Math.min((now - lastFrame) / 1000, 0.1)
    lastFrame = now
    const pad = [...(navigator.getGamepads?.() ?? [])].find((candidate) => candidate?.connected)
    if (!pad || document.hidden) {
      if (previous) release(previous, actions)
      previous = undefined
      if (wasAvailable) { wasAvailable = false; actions.available(false) }
      frame = requestAnimationFrame(tick)
      return
    }
    if (!wasAvailable) { wasAvailable = true; actions.available(true) }
    const current = snapshot(pad, actions.connected())
    if (exitTextEdit) {
      ;(document.activeElement as HTMLElement | null)?.blur()
      exitTextEdit = false
    }
    const focused = document.activeElement
    const nativeControl = focused instanceof HTMLInputElement || focused instanceof HTMLSelectElement || focused instanceof HTMLTextAreaElement
    if (current.back && !previous?.back && !pendingEdges?.back) {
      edgeStartedInText = nativeControl
      actions.back()
      if (nativeControl) exitTextEdit = true
    }
    if (actions.connected()) {
      actions.pointer(current.move.x * 1100 * elapsed, current.move.y * 1100 * elapsed, current.scroll.x * 18 * elapsed, current.scroll.y * 18 * elapsed)
      if (!nativeControl) {
        if (current.accept !== previous?.accept) actions.click(false, current.accept)
        if (current.rightClick !== previous?.rightClick) actions.click(true, current.rightClick)
        for (const key of GAMEPAD_KEYS) {
          if (Boolean(current.keys[key]) !== Boolean(previous?.keys[key])) actions.key(key, Boolean(current.keys[key]))
        }
      }
    } else {
      if (!nativeControl && current.accept && !previous?.accept) {
        const target = document.activeElement as HTMLElement | null
        if (target && root.contains(target)) target.click()
        else moveFocus({ x: 1, y: 0 })
      }
      if (!nativeControl && Math.hypot(current.navigate.x, current.navigate.y) > 0.6 && now - lastMove > 250) {
        moveFocus(current.navigate)
        lastMove = now
      }
    }
    if (current.back && !previous?.back && !pendingEdges?.back && !edgeStartedInText) {
      actions.back()
      if (nativeControl) exitTextEdit = true
    }
    if (current.settings && !previous?.settings && !pendingEdges?.settings) actions.settings()
    if (current.fullscreen && !previous?.fullscreen && !pendingEdges?.fullscreen) actions.fullscreen()
    pendingEdges = previous === undefined ? current : undefined
    previous = current
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
  return () => {
    active = false
    cancelAnimationFrame(frame)
    if (exitTextEdit) (document.activeElement as HTMLElement | null)?.blur()
    if (previous) release(previous, actions)
    if (wasAvailable) actions.available(false)
  }
}

function release(previous: Snapshot, actions: GamepadActions) {
  if (previous.accept) actions.click(false, false)
  if (previous.rightClick) actions.click(true, false)
  for (const key of GAMEPAD_KEYS) if (previous.keys[key]) actions.key(key, false)
}
