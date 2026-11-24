package host

import (
	"bytes"
	"image"
	"image/jpeg"

	"github.com/kbinani/screenshot"
)

// grabber captures the primary display and JPEG-encodes it. JPEG keeps the host
// dependency-free (pure Go encode) and decodes fast in the browser via
// createImageBitmap. For true low latency, swap this for a hardware H.264
// encoder feeding a WebRTC video track (see README "Lowest latency").
type grabber struct {
	display int
	quality int
	buf     bytes.Buffer
}

func newGrabber(display, quality int) *grabber {
	if quality <= 0 || quality > 100 {
		quality = 70
	}
	return &grabber{display: display, quality: quality}
}

// frame captures one screenshot and returns JPEG bytes plus its size.
func (g *grabber) frame() ([]byte, image.Rectangle, error) {
	bounds := screenshot.GetDisplayBounds(g.display)
	img, err := screenshot.CaptureRect(bounds)
	if err != nil {
		return nil, bounds, err
	}
	g.buf.Reset()
	if err := jpeg.Encode(&g.buf, img, &jpeg.Options{Quality: g.quality}); err != nil {
		return nil, bounds, err
	}
	// Copy out: the viewer send may outlive the next reset.
	out := make([]byte, g.buf.Len())
	copy(out, g.buf.Bytes())
	return out, bounds, nil
}
