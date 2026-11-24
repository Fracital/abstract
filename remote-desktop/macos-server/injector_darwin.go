package main

/*
#cgo LDFLAGS: -framework ApplicationServices
#include <ApplicationServices/ApplicationServices.h>

static void rdMove(double x, double y) {
    CGEventRef e = CGEventCreateMouseEvent(NULL, kCGEventMouseMoved, CGPointMake(x, y), kCGMouseButtonLeft);
    CGEventPost(kCGHIDEventTap, e);
    CFRelease(e);
}
static void rdButton(int button, int down, double x, double y) {
    CGEventType t;
    CGMouseButton b = kCGMouseButtonLeft;
    if (button == 1) { b = kCGMouseButtonRight; t = down ? kCGEventRightMouseDown : kCGEventRightMouseUp; }
    else if (button == 2) { b = kCGMouseButtonCenter; t = down ? kCGEventOtherMouseDown : kCGEventOtherMouseUp; }
    else { t = down ? kCGEventLeftMouseDown : kCGEventLeftMouseUp; }
    CGEventRef e = CGEventCreateMouseEvent(NULL, t, CGPointMake(x, y), b);
    CGEventPost(kCGHIDEventTap, e);
    CFRelease(e);
}
static void rdScroll(int dx, int dy) {
    CGEventRef e = CGEventCreateScrollWheelEvent(NULL, kCGScrollEventUnitLine, 2, (int32_t)dy, (int32_t)dx);
    CGEventPost(kCGHIDEventTap, e);
    CFRelease(e);
}
static void rdKey(int code, int down) {
    CGEventRef e = CGEventCreateKeyboardEvent(NULL, (CGKeyCode)code, down ? true : false);
    CGEventPost(kCGHIDEventTap, e);
    CFRelease(e);
}
*/
import "C"

import "github.com/kbinani/screenshot"

// macVK maps a CanonicalKeys index to a macOS virtual key code (kVK_*).
// -1 = unmapped.
var macVK = []int{
	// KeyA..KeyZ
	0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32, 9, 13, 7, 16, 6,
	// Digit0..Digit9
	29, 18, 19, 20, 21, 23, 22, 26, 28, 25,
	// Enter Space Backspace Tab Escape Delete
	36, 49, 51, 48, 53, 117,
	// ArrowUp Down Left Right Home End PageUp PageDown
	126, 125, 123, 124, 115, 119, 116, 121,
	// ShiftL ShiftR CtrlL CtrlR AltL AltR MetaL MetaR CapsLock
	56, 60, 59, 62, 58, 61, 55, 54, 57,
	// Minus Equal [ ] \ ; ' ` , . /
	27, 24, 33, 30, 42, 41, 39, 50, 43, 47, 44,
	// F1..F12
	122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111,
}

type injector struct {
	display      int
	lastX, lastY float64
}

func newInjector(display int) *injector { return &injector{display: display} }

func (i *injector) ScreenSize() (int, int) {
	b := screenshot.GetDisplayBounds(i.display)
	return b.Dx(), b.Dy()
}
func (i *injector) MoveMouse(x, y int) {
	i.lastX, i.lastY = float64(x), float64(y)
	C.rdMove(C.double(x), C.double(y))
}
func (i *injector) MouseButton(button int, down bool) {
	d := 0
	if down {
		d = 1
	}
	// A CGEvent mouse-button event carries a position, so fire it at the current
	// cursor location (host.apply moved there first).
	C.rdButton(C.int(button), C.int(d), C.double(i.lastX), C.double(i.lastY))
}
func (i *injector) Scroll(dx, dy int) { C.rdScroll(C.int(dx), C.int(dy)) }
func (i *injector) Key(code uint32, down bool) {
	if int(code) >= len(macVK) || macVK[code] < 0 {
		return
	}
	d := 0
	if down {
		d = 1
	}
	C.rdKey(C.int(macVK[code]), C.int(d))
}
