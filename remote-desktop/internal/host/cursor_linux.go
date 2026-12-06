//go:build linux

package host

/*
#cgo LDFLAGS: -lX11 -lXfixes
#include <stdlib.h>
#include <X11/Xlib.h>
#include <X11/extensions/Xfixes.h>

static XFixesCursorImage *rdCursor(Display *display) {
	return XFixesGetCursorImage(display);
}
*/
import "C"

import (
	"image"
	"sync"
	"unsafe"
)

type linuxCursor struct {
	mu      sync.Mutex
	display *C.Display
}

func newCursorCapture() cursorCapture {
	return &linuxCursor{}
}

func (c *linuxCursor) Capture() *image.NRGBA {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.display == nil {
		c.display = C.XOpenDisplay(nil)
		if c.display == nil {
			return nil
		}
	}
	cursor := C.rdCursor(c.display)
	if cursor == nil {
		return nil
	}
	defer C.XFree(unsafe.Pointer(cursor))
	width, height := int(cursor.width), int(cursor.height)
	if width < 1 || height < 1 || width > 512 || height > 512 {
		return nil
	}
	x := int(cursor.x) - int(cursor.xhot)
	y := int(cursor.y) - int(cursor.yhot)
	img := image.NewNRGBA(image.Rect(x, y, x+width, y+height))
	pixels := unsafe.Slice(cursor.pixels, width*height)
	for i, pixel := range pixels {
		img.Pix[i*4] = uint8(pixel)
		img.Pix[i*4+1] = uint8(pixel >> 8)
		img.Pix[i*4+2] = uint8(pixel >> 16)
		img.Pix[i*4+3] = uint8(pixel >> 24)
	}
	return img
}
