package host

import "image"

type cursorCapture interface {
	Capture() *image.NRGBA
}
