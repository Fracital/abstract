package main

import (
	"log"
	"sync"
	"unsafe"

	"github.com/kbinani/screenshot"
	"golang.org/x/sys/unix"
)

// Linux input injection via /dev/uinput. One virtual device exposes an absolute
// pointer (matches the viewer's normalized coordinates), wheels, and a keyboard.
// Needs write access to /dev/uinput (run as root, or a udev rule + input group).

const (
	uiSetEvBit   = 0x40045564
	uiSetKeyBit  = 0x40045565
	uiSetRelBit  = 0x40045566
	uiSetAbsBit  = 0x40045567
	uiDevCreate  = 0x5501
	uiDevDestroy = 0x5502

	evSyn = 0x00
	evKey = 0x01
	evRel = 0x02
	evAbs = 0x03

	synReport = 0
	absX      = 0x00
	absY      = 0x01
	relWheel  = 0x08
	relHWheel = 0x06

	btnLeft   = 0x110
	btnRight  = 0x111
	btnMiddle = 0x112

	absRange = 65535
)

// linuxKey maps a CanonicalKeys index to a Linux KEY_* code. -1 = unmapped.
var linuxKey = []int{
	// KeyA..KeyZ
	30, 48, 46, 32, 18, 33, 34, 35, 23, 36, 37, 38, 50, 49, 24, 25, 16, 19, 31, 20, 22, 47, 17, 45, 21, 44,
	// Digit0..9  (KEY_0=11, KEY_1..9 = 2..10)
	11, 2, 3, 4, 5, 6, 7, 8, 9, 10,
	// Enter Space Backspace Tab Escape Delete
	28, 57, 14, 15, 1, 111,
	// Arrows Home End PageUp PageDown
	103, 108, 105, 106, 102, 107, 104, 109,
	// ShiftL ShiftR CtrlL CtrlR AltL AltR MetaL MetaR CapsLock
	42, 54, 29, 97, 56, 100, 125, 126, 58,
	// Minus Equal [ ] \ ; ' ` , . /
	12, 13, 26, 27, 43, 39, 40, 41, 51, 52, 53,
	// F1..F12
	59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 87, 88,
}

// Matches struct input_event exactly: timeval(16) + type(2) + code(2) + value(4) = 24 bytes.
type inputEventL struct {
	sec, usec int64
	typ, code uint16
	value     int32
}

type inputID struct{ bustype, vendor, product, version uint16 }
type uinputUserDev struct {
	name         [80]byte
	id           inputID
	ffEffectsMax uint32
	absmax       [64]int32
	absmin       [64]int32
	absfuzz      [64]int32
	absflat      [64]int32
}

type injector struct {
	fd      int
	width   int
	height  int
	errOnce sync.Once
}

func newInjector(display int) *injector {
	bounds := screenshot.GetDisplayBounds(display)
	fd, err := unix.Open("/dev/uinput", unix.O_WRONLY|unix.O_NONBLOCK, 0)
	if err != nil {
		panic("open /dev/uinput (need root or input group): " + err.Error())
	}
	set := func(req uintptr, bit int) {
		if err := unix.IoctlSetInt(fd, uint(req), bit); err != nil {
			panic("configure uinput: " + err.Error())
		}
	}
	set(uiSetEvBit, evKey)
	set(uiSetEvBit, evRel)
	set(uiSetEvBit, evAbs)
	set(uiSetEvBit, evSyn)
	for _, b := range []int{btnLeft, btnRight, btnMiddle} {
		set(uiSetKeyBit, b)
	}
	for _, k := range linuxKey {
		if k >= 0 {
			set(uiSetKeyBit, k)
		}
	}
	set(uiSetRelBit, relWheel)
	set(uiSetRelBit, relHWheel)
	set(uiSetAbsBit, absX)
	set(uiSetAbsBit, absY)

	var dev uinputUserDev
	copy(dev.name[:], "abstract-remote-desktop")
	dev.id = inputID{bustype: 0x03, vendor: 0x1234, product: 0x5678, version: 1}
	dev.absmax[absX] = int32(maxi(bounds.Dx()-1, 1))
	dev.absmax[absY] = int32(maxi(bounds.Dy()-1, 1))
	if _, err := unix.Write(fd, (*[unsafe.Sizeof(dev)]byte)(unsafe.Pointer(&dev))[:]); err != nil {
		panic("write uinput device: " + err.Error())
	}
	if err := unix.IoctlSetInt(fd, uiDevCreate, 0); err != nil {
		panic("create uinput device: " + err.Error())
	}
	return &injector{fd: fd, width: bounds.Dx(), height: bounds.Dy()}
}

func (i *injector) emit(typ, code uint16, value int32) {
	e := inputEventL{typ: typ, code: code, value: value}
	if _, err := unix.Write(i.fd, (*[unsafe.Sizeof(e)]byte)(unsafe.Pointer(&e))[:]); err != nil {
		i.errOnce.Do(func() { log.Printf("input injection: %v", err) })
	}
}
func (i *injector) sync() { i.emit(evSyn, synReport, 0) }

func (i *injector) ScreenSize() (int, int) {
	return i.width, i.height
}
func (i *injector) MoveMouse(x, y int) {
	i.emit(evAbs, absX, int32(x))
	i.emit(evAbs, absY, int32(y))
	i.sync()
}
func (i *injector) MouseButton(button int, down bool) {
	code := uint16(btnLeft)
	switch button {
	case 1:
		code = btnRight
	case 2:
		code = btnMiddle
	}
	v := int32(0)
	if down {
		v = 1
	}
	i.emit(evKey, code, v)
	i.sync()
}
func (i *injector) Scroll(dx, dy int) {
	if dy != 0 {
		i.emit(evRel, relWheel, int32(dy))
	}
	if dx != 0 {
		i.emit(evRel, relHWheel, int32(dx))
	}
	i.sync()
}
func (i *injector) Key(code uint32, down bool) {
	if int(code) >= len(linuxKey) || linuxKey[code] < 0 {
		return
	}
	v := int32(0)
	if down {
		v = 1
	}
	i.emit(evKey, uint16(linuxKey[code]), v)
	i.sync()
}

func maxi(a, b int) int {
	if a > b {
		return a
	}
	return b
}
