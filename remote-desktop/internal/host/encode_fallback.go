//go:build !darwin

package host

import (
	"bytes"
	"image"
	"image/jpeg"
)

func encodeRGBAJPEG(buf *bytes.Buffer, img *image.RGBA, quality int) ([]byte, error) {
	buf.Reset()
	if err := jpeg.Encode(buf, img, &jpeg.Options{Quality: quality}); err != nil {
		return nil, err
	}
	out := make([]byte, buf.Len())
	copy(out, buf.Bytes())
	return out, nil
}
