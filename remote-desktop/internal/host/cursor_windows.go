//go:build windows

package host

import (
	"image"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

type cursorInfo struct {
	size, flags, cursor, x, y uint32
}

type iconInfo struct {
	icon     uint32
	xHotspot uint32
	yHotspot uint32
	mask     windows.Handle
	color    windows.Handle
}

type bitmapInfo struct {
	size, width, height, planes, bits, compression, imageSize, xPPM, yPPM, used, important uint32
}

type windowsCursor struct {
	mu sync.Mutex
}

var (
	cursorUser32  = windows.NewLazySystemDLL("user32.dll")
	cursorGdi32   = windows.NewLazySystemDLL("gdi32.dll")
	getCursorInfo = cursorUser32.NewProc("GetCursorInfo")
	getIconInfo   = cursorUser32.NewProc("GetIconInfo")
	getDC         = cursorUser32.NewProc("GetDC")
	releaseDC     = cursorUser32.NewProc("ReleaseDC")
	getDIBits     = cursorGdi32.NewProc("GetDIBits")
	deleteObject  = cursorGdi32.NewProc("DeleteObject")
)

func newCursorCapture() cursorCapture { return &windowsCursor{} }

func (c *windowsCursor) Capture() *image.NRGBA {
	c.mu.Lock()
	defer c.mu.Unlock()
	info := cursorInfo{size: uint32(unsafe.Sizeof(cursorInfo{}))}
	ok, _, _ := getCursorInfo.Call(uintptr(unsafe.Pointer(&info)))
	if ok == 0 || info.flags&1 == 0 || info.cursor == 0 {
		return nil
	}
	var icon iconInfo
	ok, _, _ = getIconInfo.Call(uintptr(info.cursor), uintptr(unsafe.Pointer(&icon)))
	if ok == 0 {
		return nil
	}
	if icon.mask != 0 {
		defer deleteObject.Call(uintptr(icon.mask))
	}
	if icon.color != 0 {
		defer deleteObject.Call(uintptr(icon.color))
	}
	dc, _, _ := getDC.Call(0)
	if dc == 0 {
		return nil
	}
	defer releaseDC.Call(0, dc)
	var header bitmapInfo
	header.size = uint32(unsafe.Sizeof(header))
	ok, _, _ = getDIBits.Call(dc, uintptr(icon.color), 0, 0, 0, uintptr(unsafe.Pointer(&header)), 0)
	if ok == 0 || header.width == 0 || header.height == 0 {
		return nil
	}
	width, height := int(header.width), int(header.height)
	if height < 0 {
		height = -height
	}
	if width > 512 || height > 512 {
		return nil
	}
	header.height = -header.height
	header.planes = 1
	header.bits = 32
	header.compression = 0
	pixels := make([]byte, width*height*4)
	ok, _, _ = getDIBits.Call(dc, uintptr(icon.color), 0, uintptr(uint32(height)), uintptr(unsafe.Pointer(&pixels[0])), uintptr(unsafe.Pointer(&header)), 0)
	if ok == 0 {
		return nil
	}
	img := image.NewNRGBA(image.Rect(int(info.x)-int(icon.xHotspot), int(info.y)-int(icon.yHotspot), int(info.x)-int(icon.xHotspot)+width, int(info.y)-int(icon.yHotspot)+height))
	var maxAlpha byte
	for i := 0; i < width*height; i++ {
		img.Pix[i*4] = pixels[i*4+2]
		img.Pix[i*4+1] = pixels[i*4+1]
		img.Pix[i*4+2] = pixels[i*4]
		img.Pix[i*4+3] = pixels[i*4+3]
		if pixels[i*4+3] > maxAlpha {
			maxAlpha = pixels[i*4+3]
		}
	}
	// Legacy cursors (incl. the default arrow) store no alpha in the color
	// bitmap; they're transparent via the AND mask. Without this they composite
	// fully invisible, so derive opacity from the mask instead.
	if maxAlpha == 0 && icon.mask != 0 {
		if mask := c.maskBits(dc, uintptr(icon.mask), width, height); mask != nil {
			for i := 0; i < width*height; i++ {
				if mask[i] {
					img.Pix[i*4+3] = 0
				} else {
					img.Pix[i*4+3] = 255
				}
			}
		} else {
			for i := 0; i < width*height; i++ {
				img.Pix[i*4+3] = 255
			}
		}
	}
	return img
}

// maskBits reads the 1bpp AND mask; a set bit means that pixel is transparent.
func (c *windowsCursor) maskBits(dc, bitmap uintptr, width, height int) []bool {
	var header struct {
		bitmapInfo
		palette [2]uint32
	}
	header.size = uint32(unsafe.Sizeof(bitmapInfo{}))
	header.width = uint32(width)
	header.height = uint32(-height) // top-down
	header.planes = 1
	header.bits = 1
	stride := ((width + 31) / 32) * 4
	raw := make([]byte, stride*height)
	ok, _, _ := getDIBits.Call(dc, bitmap, 0, uintptr(uint32(height)), uintptr(unsafe.Pointer(&raw[0])), uintptr(unsafe.Pointer(&header)), 0)
	if ok == 0 {
		return nil
	}
	out := make([]bool, width*height)
	for y := 0; y < height; y++ {
		for x := 0; x < width; x++ {
			bit := raw[y*stride+x/8] & (0x80 >> uint(x%8))
			out[y*width+x] = bit != 0
		}
	}
	return out
}
