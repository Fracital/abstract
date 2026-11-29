package host

import (
	"bytes"
	"image"
	"image/draw"
	"image/jpeg"

	"github.com/kbinani/screenshot"
	xdraw "golang.org/x/image/draw"
)

// maxFrameWidth caps the streamed frame width. Full-resolution JPEG frames are
// far too large for the relay (TCP/WebSocket) path, which starves the frame
// rate; downscaling keeps text legible while cutting bytes-per-frame several-fold.
const maxFrameWidth = 1600

type screenCapture interface {
	Capture(image.Rectangle) (*image.RGBA, error)
}

// grabber captures the primary display and JPEG-encodes it. JPEG keeps the host
// dependency-free (pure Go encode) and decodes fast in the browser via
// createImageBitmap. For true low latency, swap this for a hardware H.264
// encoder feeding a WebRTC video track (see README "Lowest latency").
type grabber struct {
	display int
	quality int
	buf     bytes.Buffer
	cursor  cursorCapture
	screen  screenCapture
}

func newGrabber(display, quality int) *grabber {
	if quality <= 0 || quality > 100 {
		quality = 70
	}
	return &grabber{display: display, quality: quality, cursor: newCursorCapture(), screen: newScreenCapture(display)}
}

// frame captures one screenshot and returns JPEG bytes plus its size.
func (g *grabber) frame() ([]byte, image.Rectangle, error) {
	bounds := screenshot.GetDisplayBounds(g.display)
	captured, err := g.screen.Capture(bounds)
	if err != nil {
		return nil, bounds, err
	}
	var frame image.Image = captured
	if cursor := g.cursor.Capture(); cursor != nil {
		composited := image.NewNRGBA(captured.Bounds())
		draw.Draw(composited, composited.Bounds(), captured, captured.Bounds().Min, draw.Src)
		draw.Draw(composited, cursor.Bounds(), cursor, cursor.Bounds().Min, draw.Over)
		frame = composited
	}
	// Downscale wide frames so the relay path can sustain a usable frame rate.
	if w := frame.Bounds().Dx(); w > maxFrameWidth {
		h := frame.Bounds().Dy() * maxFrameWidth / w
		scaled := image.NewRGBA(image.Rect(0, 0, maxFrameWidth, h))
		xdraw.ApproxBiLinear.Scale(scaled, scaled.Bounds(), frame, frame.Bounds(), xdraw.Src, nil)
		frame = scaled
	}
	g.buf.Reset()
	if err := jpeg.Encode(&g.buf, frame, &jpeg.Options{Quality: g.quality}); err != nil {
		return nil, bounds, err
	}
	// Copy out: the viewer send may outlive the next reset.
	out := make([]byte, g.buf.Len())
	copy(out, g.buf.Bytes())
	return out, bounds, nil
}
