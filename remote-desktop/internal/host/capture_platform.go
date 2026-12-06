//go:build !linux

package host

import (
	"image"

	"github.com/kbinani/screenshot"
)

type platformScreenCapture struct{}

func newScreenCapture(int) screenCapture { return platformScreenCapture{} }

func (platformScreenCapture) Capture(bounds image.Rectangle) (*image.RGBA, error) {
	return screenshot.CaptureRect(bounds)
}
