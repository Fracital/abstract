package host

// CanonicalKeys is the shared ordering of keys. The browser client sends the
// INDEX into this slice as the keycode; each OS injector maps the index to its
// native key code. The web client (web/index.html) hard-codes the same list, so
// keep the two in sync. This covers the common set; extend both sides together.
var CanonicalKeys = []string{
	// row: letters
	"KeyA", "KeyB", "KeyC", "KeyD", "KeyE", "KeyF", "KeyG", "KeyH", "KeyI", "KeyJ",
	"KeyK", "KeyL", "KeyM", "KeyN", "KeyO", "KeyP", "KeyQ", "KeyR", "KeyS", "KeyT",
	"KeyU", "KeyV", "KeyW", "KeyX", "KeyY", "KeyZ",
	// digits
	"Digit0", "Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9",
	// whitespace / editing
	"Enter", "Space", "Backspace", "Tab", "Escape", "Delete",
	// arrows / nav
	"ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown",
	// modifiers
	"ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight", "MetaLeft", "MetaRight", "CapsLock",
	// punctuation
	"Minus", "Equal", "BracketLeft", "BracketRight", "Backslash", "Semicolon", "Quote", "Backquote", "Comma", "Period", "Slash",
	// function
	"F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12",
}
