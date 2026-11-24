package host

// Injector is implemented natively per OS (see each *-server folder) so input
// uses the lowest-overhead system call available instead of a heavy portable
// library: SendInput on Windows, CGEventPost on macOS, /dev/uinput on Linux.
type Injector interface {
	// ScreenSize is the primary display size in pixels; normalized input coords
	// are scaled against it.
	ScreenSize() (w, h int)
	// MoveMouse to an absolute pixel position.
	MoveMouse(x, y int)
	// MouseButton: 0=left 1=right 2=middle.
	MouseButton(button int, down bool)
	// Scroll in wheel clicks (positive dy = up).
	Scroll(dx, dy int)
	// Key by a cross-platform code (see keymap.go), pressed or released.
	Key(code uint32, down bool)
}

// apply turns a decoded viewer event into native input calls.
func apply(inj Injector, e inputEvent) {
	w, h := inj.ScreenSize()
	px := int(uint32(e.x) * uint32(w) / 65535)
	py := int(uint32(e.y) * uint32(h) / 65535)
	switch e.kind {
	case evMove:
		inj.MoveMouse(px, py)
	case evButton:
		inj.MoveMouse(px, py)
		inj.MouseButton(int(e.button), e.down)
	case evScroll:
		inj.Scroll(int(e.dx), int(e.dy))
	case evKey:
		inj.Key(e.keycode, e.down)
	}
}
