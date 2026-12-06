//go:build linux

package host

import (
	"fmt"
	"image"
	"os"
	"sync"

	syscallshm "github.com/gen2brain/shm"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/shm"
	"github.com/jezek/xgb/xproto"
)

// linuxScreenCapture keeps the X11 connection and shared segment alive between
// frames instead of reopening the display for every screenshot.
type linuxScreenCapture struct {
	mu        sync.Mutex
	conn      *xgb.Conn
	root      xproto.Window
	segment   shm.Seg
	segmentID int
	data      []byte
	size      int
	frame     *image.RGBA
}

func newScreenCapture(display int) screenCapture { return &linuxScreenCapture{} }

func (c *linuxScreenCapture) Capture(bounds image.Rectangle) (*image.RGBA, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if bounds.Empty() || bounds.Dx() > 16384 || bounds.Dy() > 16384 {
		return nil, fmt.Errorf("invalid capture dimensions: %v", bounds)
	}
	if c.conn == nil {
		conn, err := xgb.NewConnDisplay(os.Getenv("DISPLAY"))
		if err != nil {
			return nil, err
		}
		if err := shm.Init(conn); err != nil {
			conn.Close()
			return nil, fmt.Errorf("X11 shared memory is unavailable: %w", err)
		}
		c.conn = conn
		c.root = xproto.Setup(conn).DefaultScreen(conn).Root
	}
	if size := bounds.Dx() * bounds.Dy() * 4; size > c.size {
		c.releaseSegment()
		id, err := createSharedMemory(size)
		if err != nil {
			return nil, err
		}
		segment, err := shm.NewSegId(c.conn)
		if err != nil {
			releaseSharedMemory(id, nil)
			return nil, err
		}
		data, err := attachSharedMemory(id)
		if err != nil {
			releaseSharedMemory(id, nil)
			return nil, err
		}
		if err := shm.AttachChecked(c.conn, segment, uint32(id), false).Check(); err != nil {
			releaseSharedMemory(id, data)
			return nil, err
		}
		c.segment, c.segmentID, c.data, c.size = segment, id, data, size
	}
	cookie := shm.GetImage(c.conn, xproto.Drawable(c.root), int16(bounds.Min.X), int16(bounds.Min.Y), uint16(bounds.Dx()), uint16(bounds.Dy()), 0xffffffff, xproto.ImageFormatZPixmap, c.segment, 0)
	if _, err := cookie.Reply(); err != nil {
		c.conn.Close()
		c.conn = nil
		c.releaseSegment()
		return nil, err
	}
	w, h := bounds.Dx(), bounds.Dy()
	if c.frame == nil || c.frame.Bounds().Dx() != w || c.frame.Bounds().Dy() != h {
		c.frame = image.NewRGBA(image.Rect(0, 0, w, h))
	}
	frame := c.frame
	for y := 0; y < h; y++ {
		source := c.data[y*w*4 : (y+1)*w*4]
		destination := frame.Pix[y*frame.Stride : (y+1)*frame.Stride]
		for x := 0; x < w; x++ {
			off := x * 4
			destination[off] = source[off+2]
			destination[off+1] = source[off+1]
			destination[off+2] = source[off]
			destination[off+3] = 255
		}
	}
	return frame, nil
}

func createSharedMemory(size int) (int, error) {
	return syscallshm.Get(syscallshm.IPC_PRIVATE, size, syscallshm.IPC_CREAT|0600)
}

func attachSharedMemory(id int) ([]byte, error) {
	return syscallshm.At(id, 0, 0)
}

func releaseSharedMemory(id int, data []byte) {
	if data != nil {
		_ = syscallshm.Dt(data)
	}
	_ = syscallshm.Rm(id)
}

func (c *linuxScreenCapture) releaseSegment() {
	if c.conn != nil && c.segment != 0 {
		_ = shm.DetachChecked(c.conn, c.segment).Check()
	}
	if c.segmentID != 0 {
		releaseSharedMemory(c.segmentID, c.data)
	}
	c.segment, c.segmentID, c.data, c.size = 0, 0, nil, 0
}
