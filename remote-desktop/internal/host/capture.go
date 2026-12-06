package host

import (
	"bytes"
	"encoding/binary"
	"image"
	"time"
	"unsafe"

	"github.com/kbinani/screenshot"
)

// maxFrameWidth caps the streamed frame width so both capture/encode and
// relay/WebRTC transport stay well below our sub-30ms latency budget.
const maxFrameWidth = 1366

const (
	boundsRefreshInterval = 2 * time.Second
	idleConfirmDelay      = 150 * time.Millisecond
	idleHeartbeatInterval = time.Second
)

type screenCapture interface {
	Capture(image.Rectangle) (*image.RGBA, error)
}

// grabber captures the primary display, downscales into a reused buffer,
// composites the cursor in-place, skips unchanged frames, and JPEG-encodes it
// (using hardware/SIMD ImageIO on macOS and pure Go elsewhere).
type grabber struct {
	display int
	quality int
	buf     bytes.Buffer
	cursor  cursorCapture
	screen  screenCapture

	bounds      image.Rectangle
	boundsAt    time.Time
	scaled      *image.RGBA
	xMap        []int
	xMapSrcW    int
	lastHash    uint64
	lastQuality int
	hasSent     bool
	lastSentAt  time.Time
	confirmSent bool
}

func newGrabber(display, quality int) *grabber {
	if quality <= 0 || quality > 100 {
		quality = 70
	}
	return &grabber{
		display: display,
		quality: quality,
		cursor:  newCursorCapture(),
		screen:  newScreenCapture(display),
	}
}

func (g *grabber) Close() {}

// frame captures one screenshot and returns JPEG bytes plus its display bounds.
// Returns (nil, bounds, nil) when the screen has not changed since the last
// transmitted frame so idle bandwidth and queue latency stay at zero.
func (g *grabber) frame() ([]byte, image.Rectangle, error) {
	now := time.Now()
	if g.bounds.Empty() || now.Sub(g.boundsAt) >= boundsRefreshInterval {
		g.bounds = screenshot.GetDisplayBounds(g.display)
		g.boundsAt = now
	}
	bounds := g.bounds
	captured, err := g.screen.Capture(bounds)
	if err != nil {
		// Force a fresh display bounds lookup on the next tick in case display
		// geometry changed (e.g., monitor sleep or resolution change).
		g.bounds = image.Rectangle{}
		return nil, bounds, err
	}

	target := captured
	srcBounds := captured.Bounds()
	srcW, srcH := srcBounds.Dx(), srcBounds.Dy()
	scaleNum, scaleDen := 1, 1
	if srcW > maxFrameWidth {
		dstW := maxFrameWidth
		dstH := srcH * dstW / srcW
		if dstH < 1 {
			dstH = 1
		}
		target = g.downscale(captured, dstW, dstH)
		scaleNum, scaleDen = dstW, srcW
	}

	var curBounds image.Rectangle
	if cursor := g.cursor.Capture(); cursor != nil {
		curBounds = cursor.Bounds()
		blendCursor(target, cursor, bounds.Min, scaleNum, scaleDen)
	}

	hash := frameFingerprint(target, curBounds)
	if g.hasSent && hash == g.lastHash && g.quality == g.lastQuality {
		elapsed := now.Sub(g.lastSentAt)
		// Send one confirmation frame shortly after motion stops (recovers from
		// any dropped UDP datagram on the final motion frame), then heartbeats.
		if !g.confirmSent && elapsed >= idleConfirmDelay {
			g.confirmSent = true
		} else if elapsed < idleHeartbeatInterval {
			return nil, bounds, nil
		}
	} else {
		g.confirmSent = false
	}

	out, err := encodeRGBAJPEG(&g.buf, target, g.quality)
	if err != nil {
		return nil, bounds, err
	}
	g.lastHash = hash
	g.lastQuality = g.quality
	g.hasSent = true
	g.lastSentAt = now
	return out, bounds, nil
}

// downscale performs a zero-allocation NearestNeighbor resize from src into
// g.scaled using a precomputed X-index table and 32-bit pixel copies.
func (g *grabber) downscale(src *image.RGBA, dstW, dstH int) *image.RGBA {
	if g.scaled == nil || g.scaled.Bounds().Dx() != dstW || g.scaled.Bounds().Dy() != dstH {
		g.scaled = image.NewRGBA(image.Rect(0, 0, dstW, dstH))
	}
	srcW, srcH := src.Bounds().Dx(), src.Bounds().Dy()
	if len(g.xMap) != dstW || g.xMapSrcW != srcW {
		g.xMap = make([]int, dstW)
		for x := 0; x < dstW; x++ {
			g.xMap[x] = x * srcW / dstW
		}
		g.xMapSrcW = srcW
	}
	dst := g.scaled
	srcPixels := unsafe.Slice((*uint32)(unsafe.Pointer(&src.Pix[0])), len(src.Pix)/4)
	dstPixels := unsafe.Slice((*uint32)(unsafe.Pointer(&dst.Pix[0])), len(dst.Pix)/4)
	srcStride := src.Stride / 4
	dstStride := dst.Stride / 4
	xMap := g.xMap
	for y := 0; y < dstH; y++ {
		sy := (y * srcH) / dstH
		sRow := srcPixels[sy*srcStride : sy*srcStride+srcW]
		dRow := dstPixels[y*dstStride : y*dstStride+dstW]
		for x, sx := range xMap {
			dRow[x] = sRow[sx]
		}
	}
	return dst
}

// blendCursor alpha-blends a small NRGBA cursor directly onto dst in-place,
// avoiding any full-screen copy or allocation.
func blendCursor(dst *image.RGBA, cur *image.NRGBA, displayOrigin image.Point, scaleNum, scaleDen int) {
	cb := cur.Bounds()
	cw, ch := cb.Dx(), cb.Dy()
	if cw <= 0 || ch <= 0 {
		return
	}
	dstW, dstH := dst.Bounds().Dx(), dst.Bounds().Dy()
	ox := (cb.Min.X - displayOrigin.X) * scaleNum / scaleDen
	oy := (cb.Min.Y - displayOrigin.Y) * scaleNum / scaleDen
	dw := max(1, cw*scaleNum/scaleDen)
	dh := max(1, ch*scaleNum/scaleDen)

	x0 := max(0, ox)
	y0 := max(0, oy)
	x1 := min(dstW, ox+dw)
	y1 := min(dstH, oy+dh)
	if x0 >= x1 || y0 >= y1 {
		return
	}
	for y := y0; y < y1; y++ {
		sy := (y - oy) * ch / dh
		sRow := cur.Pix[sy*cur.Stride:]
		dRow := dst.Pix[y*dst.Stride:]
		for x := x0; x < x1; x++ {
			sx := ((x - ox) * cw / dw) * 4
			a := uint32(sRow[sx+3])
			if a == 0 {
				continue
			}
			dx := x * 4
			if a == 255 {
				dRow[dx] = sRow[sx]
				dRow[dx+1] = sRow[sx+1]
				dRow[dx+2] = sRow[sx+2]
				dRow[dx+3] = 255
				continue
			}
			inv := 255 - a
			dRow[dx] = uint8((uint32(sRow[sx])*a + uint32(dRow[dx])*inv + 127) / 255)
			dRow[dx+1] = uint8((uint32(sRow[sx+1])*a + uint32(dRow[dx+1])*inv + 127) / 255)
			dRow[dx+2] = uint8((uint32(sRow[sx+2])*a + uint32(dRow[dx+2])*inv + 127) / 255)
			dRow[dx+3] = 255
		}
	}
}

// frameFingerprint computes a fast strided 64-bit FNV-1a hash across the frame
// (~8k sampled pixels, <0.08ms) plus cursor geometry so static screens skip
// JPEG encode & send while even 1px cursor movements transmit immediately.
func frameFingerprint(img *image.RGBA, cursor image.Rectangle) uint64 {
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	const (
		offset64 = 14695981039346656037
		prime64  = 1099511628211
	)
	var hash uint64 = offset64
	hash ^= uint64(w)<<32 | uint64(h)
	hash *= prime64
	hash ^= uint64(uint32(cursor.Min.X))<<32 | uint64(uint32(cursor.Min.Y))
	hash *= prime64
	hash ^= uint64(uint32(cursor.Max.X))<<32 | uint64(uint32(cursor.Max.Y))
	hash *= prime64

	yStep := max(1, h/96)
	xStep := max(1, w/96)
	pix := img.Pix
	stride := img.Stride
	for y := 0; y < h; y += yStep {
		row := pix[y*stride:]
		for x := 0; x < w; x += xStep {
			off := x * 4
			if off+4 <= len(row) {
				v := uint64(binary.LittleEndian.Uint32(row[off : off+4]))
				hash ^= v
				hash *= prime64
			}
		}
	}
	return hash
}
