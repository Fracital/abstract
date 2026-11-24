package main

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	user32           = windows.NewLazySystemDLL("user32.dll")
	procSendInput    = user32.NewProc("SendInput")
	procGetSystemMet = user32.NewProc("GetSystemMetrics")
)

const (
	inputMouse    = 0
	inputKeyboard = 1

	moveFlag     = 0x0001
	absoluteFlag = 0x8000
	leftDown     = 0x0002
	leftUp       = 0x0004
	rightDown    = 0x0008
	rightUp      = 0x0010
	middleDown   = 0x0020
	middleUp     = 0x0040
	wheelFlag    = 0x0800
	hwheelFlag   = 0x1000
	keyUpFlag    = 0x0002
	wheelDelta   = 120
	smCXScreen   = 0
	smCYScreen   = 1
)

// INPUT on amd64 is {type uint32; _pad uint32; union[32]byte}. We write the
// mouse or keyboard struct into the union region.
type input struct {
	typ uint32
	_   uint32
	u   [32]byte
}
type mouseInput struct {
	dx, dy      int32
	mouseData   uint32
	dwFlags     uint32
	time        uint32
	dwExtraInfo uintptr
}
type keybdInput struct {
	wVk, wScan  uint16
	dwFlags     uint32
	time        uint32
	dwExtraInfo uintptr
}

func send(in *input) {
	procSendInput.Call(1, uintptr(unsafe.Pointer(in)), unsafe.Sizeof(*in))
}
func metric(i int) int {
	r, _, _ := procGetSystemMet.Call(uintptr(i))
	return int(r)
}

// winVK maps a CanonicalKeys index to a Windows virtual-key code. -1 = unmapped.
var winVK = []int{
	// KeyA..KeyZ = 0x41..0x5A
	0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4A, 0x4B, 0x4C, 0x4D,
	0x4E, 0x4F, 0x50, 0x51, 0x52, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5A,
	// Digit0..9 = 0x30..0x39
	0x30, 0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39,
	// Enter Space Backspace Tab Escape Delete
	0x0D, 0x20, 0x08, 0x09, 0x1B, 0x2E,
	// Arrows Home End PageUp PageDown
	0x26, 0x28, 0x25, 0x27, 0x24, 0x23, 0x21, 0x22,
	// ShiftL ShiftR CtrlL CtrlR AltL AltR MetaL MetaR CapsLock
	0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5, 0x5B, 0x5C, 0x14,
	// Minus Equal [ ] \ ; ' ` , . /
	0xBD, 0xBB, 0xDB, 0xDD, 0xDC, 0xBA, 0xDE, 0xC0, 0xBC, 0xBE, 0xBF,
	// F1..F12 = 0x70..0x7B
	0x70, 0x71, 0x72, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7A, 0x7B,
}

type injector struct{ w, h int }

func newInjector(int) *injector {
	return &injector{w: metric(smCXScreen), h: metric(smCYScreen)}
}
func (i *injector) ScreenSize() (int, int) { return i.w, i.h }

func (i *injector) MoveMouse(x, y int) {
	var in input
	in.typ = inputMouse
	mi := (*mouseInput)(unsafe.Pointer(&in.u[0]))
	mi.dx = int32(x * 65535 / max(i.w-1, 1))
	mi.dy = int32(y * 65535 / max(i.h-1, 1))
	mi.dwFlags = moveFlag | absoluteFlag
	send(&in)
}
func (i *injector) MouseButton(button int, down bool) {
	flags := map[[2]int]uint32{
		{0, 1}: leftDown, {0, 0}: leftUp,
		{1, 1}: rightDown, {1, 0}: rightUp,
		{2, 1}: middleDown, {2, 0}: middleUp,
	}
	d := 0
	if down {
		d = 1
	}
	var in input
	in.typ = inputMouse
	mi := (*mouseInput)(unsafe.Pointer(&in.u[0]))
	mi.dwFlags = flags[[2]int{button, d}]
	send(&in)
}
func (i *injector) Scroll(dx, dy int) {
	if dy != 0 {
		var in input
		in.typ = inputMouse
		mi := (*mouseInput)(unsafe.Pointer(&in.u[0]))
		mi.mouseData = uint32(int32(dy * wheelDelta))
		mi.dwFlags = wheelFlag
		send(&in)
	}
	if dx != 0 {
		var in input
		in.typ = inputMouse
		mi := (*mouseInput)(unsafe.Pointer(&in.u[0]))
		mi.mouseData = uint32(int32(dx * wheelDelta))
		mi.dwFlags = hwheelFlag
		send(&in)
	}
}
func (i *injector) Key(code uint32, down bool) {
	if int(code) >= len(winVK) || winVK[code] < 0 {
		return
	}
	var in input
	in.typ = inputKeyboard
	ki := (*keybdInput)(unsafe.Pointer(&in.u[0]))
	ki.wVk = uint16(winVK[code])
	if !down {
		ki.dwFlags = keyUpFlag
	}
	send(&in)
}
