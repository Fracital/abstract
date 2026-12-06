import assert from 'node:assert/strict'
import test from 'node:test'
import { connectGamepad, type GamepadActions } from './gamepad.ts'

type FakePad = { connected: boolean; buttons: { pressed: boolean; value: number }[]; axes: number[] }
const pad = (): FakePad => ({ connected: true, buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), axes: [0, 0, 0, 0] })

function harness() {
  class Element {
    disabled = false
    hidden = false
    tag: string
    constructor(tag: string) { this.tag = tag }
    focus() { Object.assign(documentStub, { activeElement: this }) }
    blur() { Object.assign(documentStub, { activeElement: documentStub.body }) }
    getClientRects() { return [{}] }
    getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 30 } }
    click() { Object.assign(documentStub, { activeElement: this }) }
    contains(element: Element) { return root === element || input === element || button === element }
  }
  const input = new Element('input')
  const button = new Element('button')
  const root = new Element('div')
  class InputElement extends Element {}
  class SelectElement extends Element {}
  class TextAreaElement extends Element {}
  const documentStub = { hidden: false, activeElement: null as Element | null, body: new Element('body') }
  Object.assign(globalThis, {
    HTMLElement: Element, HTMLInputElement: InputElement, HTMLSelectElement: SelectElement, HTMLTextAreaElement: TextAreaElement,
    document: documentStub,
    window: { innerWidth: 1440, innerHeight: 900 },
    getComputedStyle: (..._args: [Element]) => ({ visibility: 'visible' }),
  })
  Object.setPrototypeOf(input, InputElement.prototype)
  Object.assign(root, { querySelectorAll: () => [input, button] })
  let nextFrame: FrameRequestCallback | undefined
  Object.assign(globalThis, { requestAnimationFrame: (callback: FrameRequestCallback) => { nextFrame = callback; return 1 }, cancelAnimationFrame: (..._args: [number]) => {} })
  const state = pad()
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [state] })
  const clicks: boolean[] = []
  const actions: GamepadActions = { connected: () => false, pointer: () => {}, click: (_right, down) => clicks.push(down), key: () => {}, fullscreen: () => {}, settings: () => {}, available: () => {}, back: () => {} }
  const stop = connectGamepad(root as unknown as HTMLElement, actions)
  const frame = (time: number) => { nextFrame?.(time) }
  return { state, actions, clicks, stop, frame, input }
}

test('B blurs on the next frame after focus is restored by navigation', () => {
  const { state, actions, frame, input, stop } = harness()
  try {
    input.focus()
    let backs = 0
    actions.back = () => { backs++; input.focus() }
    frame(0)
    state.buttons[1].pressed = true
    frame(20)
    assert.equal(backs, 1)
    assert.equal(document.activeElement, input)
    frame(40)
    assert.notEqual(document.activeElement, input)
    state.buttons[1].pressed = false
    frame(60)
    assert.notEqual(document.activeElement, input)
  } finally { stop() }
})

test('controller loss releases a held click', () => {
  const { state, actions, clicks, frame, stop } = harness()
  try {
    ;(document.activeElement as unknown as { blur(): void } | null)?.blur()
    frame(0)
    actions.connected = () => true
    frame(20)
    state.buttons[0].pressed = true
    frame(40)
    state.connected = false
    frame(60)
    assert.deepEqual(clicks, [true, false])
  } finally { stop() }
})
