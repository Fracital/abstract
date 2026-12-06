package host

import (
	"bytes"
	"image"
	"image/color"
	"image/jpeg"
	"testing"
	"time"
)

func syntheticRGBA(w, h int) *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		row := img.Pix[y*img.Stride:]
		for x := 0; x < w; x++ {
			off := x * 4
			row[off] = uint8((x * 3 + y) & 0xff)
			row[off+1] = uint8((y * 5 + x/2) & 0xff)
			row[off+2] = uint8(((x ^ y) * 7) & 0xff)
			row[off+3] = 255
		}
	}
	return img
}

func TestEncodeAndChunkPipelineProducesValidJPEG(t *testing.T) {
	src := syntheticRGBA(2560, 1440)
	g := &grabber{quality: 70}
	scaled := g.downscale(src, maxFrameWidth, 1440*maxFrameWidth/2560)
	if scaled.Bounds().Dx() != maxFrameWidth {
		t.Fatalf("unexpected scaled width: %d", scaled.Bounds().Dx())
	}
	// Cursor on a secondary monitor at origin (1920, 0)
	cur := image.NewNRGBA(image.Rect(1920+100, 50, 1920+116, 66))
	for y := 0; y < 16; y++ {
		for x := 0; x < 16; x++ {
			cur.SetNRGBA(1920+100+x, 50+y, color.NRGBA{255, 0, 0, 255})
		}
	}
	blendCursor(scaled, cur, image.Pt(1920, 0), maxFrameWidth, 2560)

	jpg, err := encodeRGBAJPEG(&g.buf, scaled, 70)
	if err != nil {
		t.Fatalf("encodeRGBAJPEG failed: %v", err)
	}
	if len(jpg) < 100 || jpg[0] != 0xff || jpg[1] != 0xd8 {
		t.Fatalf("invalid JPEG header: len=%d", len(jpg))
	}
	decoded, err := jpeg.Decode(bytes.NewReader(jpg))
	if err != nil {
		t.Fatalf("encoded JPEG failed to decode: %v", err)
	}
	if decoded.Bounds().Dx() != maxFrameWidth {
		t.Fatalf("decoded width mismatch: %d", decoded.Bounds().Dx())
	}

	chunks := buildFrameChunks(42, wispChunkSize, jpg)
	var reassembled []byte
	for i, c := range chunks {
		if len(c) > wispChunkSize+videoHeaderLen {
			t.Fatalf("chunk %d exceeded max datagram size: %d", i, len(c))
		}
		reassembled = append(reassembled, c[videoHeaderLen:]...)
	}
	if !bytes.Equal(reassembled, jpg) {
		t.Fatal("buildFrameChunks did not round-trip JPEG payload")
	}
}

func TestFingerprintDetectsCursorMove(t *testing.T) {
	img := syntheticRGBA(640, 360)
	h1 := frameFingerprint(img, image.Rect(10, 10, 42, 42))
	h2 := frameFingerprint(img, image.Rect(10, 10, 42, 42))
	h3 := frameFingerprint(img, image.Rect(11, 10, 43, 42))
	if h1 != h2 {
		t.Fatal("identical frame produced different fingerprint")
	}
	if h1 == h3 {
		t.Fatal("1px cursor move did not change fingerprint")
	}
}

type staticScreen struct {
	img *image.RGBA
}

func (s staticScreen) Capture(image.Rectangle) (*image.RGBA, error) { return s.img, nil }

type staticCursor struct {
	cur *image.NRGBA
}

func (s staticCursor) Capture() *image.NRGBA { return s.cur }

func TestGrabberSkipsUnchangedFrames(t *testing.T) {
	img := syntheticRGBA(640, 360)
	g := &grabber{
		quality:  70,
		screen:   staticScreen{img: img},
		cursor:   staticCursor{},
		bounds:   image.Rect(0, 0, 640, 360),
		boundsAt: time.Now(),
	}
	first, _, err := g.frame()
	if err != nil || len(first) == 0 {
		t.Fatalf("first frame must be encoded: err=%v len=%d", err, len(first))
	}
	second, _, err := g.frame()
	if err != nil || len(second) != 0 {
		t.Fatalf("unchanged immediate frame should be skipped: err=%v len=%d", err, len(second))
	}
	g.quality = 80
	third, _, err := g.frame()
	if err != nil || len(third) == 0 {
		t.Fatalf("quality change must emit fresh frame: err=%v len=%d", err, len(third))
	}
}

func BenchmarkPureGoJPEG1366x768(b *testing.B) {
	img := syntheticRGBA(1366, 768)
	var buf bytes.Buffer
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		buf.Reset()
		if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 70}); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkNativeEncode1366x768(b *testing.B) {
	img := syntheticRGBA(1366, 768)
	var buf bytes.Buffer
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if _, err := encodeRGBAJPEG(&buf, img, 70); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkDownscale2560x1440(b *testing.B) {
	src := syntheticRGBA(2560, 1440)
	g := &grabber{quality: 70}
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		_ = g.downscale(src, maxFrameWidth, 1440*maxFrameWidth/2560)
	}
}

func BenchmarkFullScaleCursorEncode2560x1440(b *testing.B) {
	src := syntheticRGBA(2560, 1440)
	cur := image.NewNRGBA(image.Rect(400, 300, 432, 332))
	for i := 3; i < len(cur.Pix); i += 4 {
		cur.Pix[i] = 200
	}
	g := &grabber{quality: 70}
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		scaled := g.downscale(src, maxFrameWidth, 1440*maxFrameWidth/2560)
		blendCursor(scaled, cur, image.Point{}, maxFrameWidth, 2560)
		_ = frameFingerprint(scaled, cur.Bounds())
		if _, err := encodeRGBAJPEG(&g.buf, scaled, 70); err != nil {
			b.Fatal(err)
		}
	}
}
