//go:build darwin

package host

/*
#cgo CFLAGS: -x objective-c
#cgo LDFLAGS: -framework ApplicationServices -framework AppKit
#include <ApplicationServices/ApplicationServices.h>
#include <AppKit/AppKit.h>

static void rdCursor(unsigned char **pixels, int *width, int *height, int *x, int *y) {
	*pixels = NULL;
	@autoreleasepool {
		CGEventRef event = CGEventCreate(NULL);
		if (event == NULL) return;
		CGPoint position = CGEventGetLocation(event);
		CFRelease(event);
		NSCursor *cursor = [NSCursor currentSystemCursor];
		if (cursor == nil) return;
		NSImage *source = [cursor image];
		if (source == nil) return;
		NSPoint hotspot = [cursor hotSpot];
		NSRect rect = NSMakeRect(0, 0, source.size.width, source.size.height);
		CGImageRef image = [source CGImageForProposedRect:&rect context:nil hints:nil];
		if (image == NULL) return;
		size_t w = CGImageGetWidth(image), h = CGImageGetHeight(image);
		unsigned char *data = calloc(w * h, 4);
		if (data == NULL) return;
		static CGColorSpaceRef space = NULL;
		static dispatch_once_t onceToken;
		dispatch_once(&onceToken, ^{
			space = CGColorSpaceCreateDeviceRGB();
		});
		if (space == NULL) {
			free(data);
			return;
		}
		CGContextRef context = CGBitmapContextCreate(data, w, h, 8, w * 4, space, (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
		if (context != NULL) {
			CGContextDrawImage(context, CGRectMake(0, 0, w, h), image);
			*pixels = data;
			*width = (int)w;
			*height = (int)h;
			*x = (int)position.x - (int)hotspot.x;
			*y = (int)position.y - ((int)h - (int)hotspot.y);
		} else {
			free(data);
		}
		CGContextRelease(context);
	}
}
*/
import "C"

import (
	"image"
	"unsafe"
)

type darwinCursor struct{}

func newCursorCapture() cursorCapture { return &darwinCursor{} }

func (c *darwinCursor) Capture() *image.NRGBA {
	var data *C.uchar
	var width, height, x, y C.int
	C.rdCursor(&data, &width, &height, &x, &y)
	if data == nil || width < 1 || height < 1 || width > 512 || height > 512 {
		C.free(unsafe.Pointer(data))
		return nil
	}
	defer C.free(unsafe.Pointer(data))
	img := image.NewNRGBA(image.Rect(int(x), int(y), int(x+width), int(y+height)))
	copy(img.Pix, unsafe.Slice((*byte)(data), int(width*height)*4))
	return img
}
