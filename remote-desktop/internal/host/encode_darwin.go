//go:build darwin

package host

/*
#cgo LDFLAGS: -framework CoreGraphics -framework CoreFoundation -framework ImageIO
#include <CoreGraphics/CoreGraphics.h>
#include <CoreFoundation/CoreFoundation.h>
#include <ImageIO/ImageIO.h>
#include <stdlib.h>

static int rdEncodeJPEG(const unsigned char *rgba, int width, int height, int stride, float quality, unsigned char **outBuf, size_t *outLen) {
	*outBuf = NULL;
	*outLen = 0;

	static CGColorSpaceRef rgbSpace = NULL;
	static dispatch_once_t onceToken;
	dispatch_once(&onceToken, ^{
		rgbSpace = CGColorSpaceCreateDeviceRGB();
	});
	if (rgbSpace == NULL) return -1;

	CGDataProviderRef provider = CGDataProviderCreateWithData(NULL, rgba, (size_t)stride * (size_t)height, NULL);
	if (provider == NULL) return -1;

	CGImageRef image = CGImageCreate(
		(size_t)width,
		(size_t)height,
		8,
		32,
		(size_t)stride,
		rgbSpace,
		(CGBitmapInfo)kCGImageAlphaNoneSkipLast | kCGBitmapByteOrderDefault,
		provider,
		NULL,
		false,
		kCGRenderingIntentDefault
	);
	CGDataProviderRelease(provider);
	if (image == NULL) return -1;

	CFMutableDataRef data = CFDataCreateMutable(kCFAllocatorDefault, 0);
	if (data == NULL) {
		CGImageRelease(image);
		return -1;
	}

	CFStringRef jpegUTI = CFSTR("public.jpeg");
	CGImageDestinationRef dest = CGImageDestinationCreateWithData(data, jpegUTI, 1, NULL);
	if (dest == NULL) {
		CFRelease(data);
		CGImageRelease(image);
		return -1;
	}

	CFNumberRef qNum = CFNumberCreate(kCFAllocatorDefault, kCFNumberFloatType, &quality);
	const void *keys[1] = { kCGImageDestinationLossyCompressionQuality };
	const void *vals[1] = { qNum };
	CFDictionaryRef opts = CFDictionaryCreate(
		kCFAllocatorDefault,
		keys,
		vals,
		1,
		&kCFTypeDictionaryKeyCallBacks,
		&kCFTypeDictionaryValueCallBacks
	);
	CGImageDestinationAddImage(dest, image, opts);
	bool ok = CGImageDestinationFinalize(dest);

	CFRelease(opts);
	CFRelease(qNum);
	CFRelease(dest);
	CGImageRelease(image);

	if (!ok) {
		CFRelease(data);
		return -1;
	}

	CFIndex len = CFDataGetLength(data);
	if (len <= 0) {
		CFRelease(data);
		return -1;
	}
	unsigned char *copyBuf = (unsigned char *)malloc((size_t)len);
	if (copyBuf == NULL) {
		CFRelease(data);
		return -1;
	}
	CFDataGetBytes(data, CFRangeMake(0, len), copyBuf);
	CFRelease(data);

	*outBuf = copyBuf;
	*outLen = (size_t)len;
	return 0;
}
*/
import "C"

import (
	"bytes"
	"image"
	"image/jpeg"
	"unsafe"
)

// encodeRGBAJPEG uses Apple's native ImageIO hardware/SIMD JPEG encoder on macOS
// (typically 4-8x faster than pure-Go image/jpeg) with a pure-Go fallback.
func encodeRGBAJPEG(buf *bytes.Buffer, img *image.RGBA, quality int) ([]byte, error) {
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	if w > 0 && h > 0 && len(img.Pix) >= h*img.Stride {
		q := float32(quality) / 100.0
		if q < 0.05 {
			q = 0.05
		} else if q > 1.0 {
			q = 1.0
		}
		var outPtr *C.uchar
		var outLen C.size_t
		rc := C.rdEncodeJPEG((*C.uchar)(unsafe.Pointer(&img.Pix[0])), C.int(w), C.int(h), C.int(img.Stride), C.float(q), &outPtr, &outLen)
		if rc == 0 && outPtr != nil && outLen > 0 {
			defer C.free(unsafe.Pointer(outPtr))
			out := make([]byte, int(outLen))
			copy(out, unsafe.Slice((*byte)(unsafe.Pointer(outPtr)), int(outLen)))
			return out, nil
		}
		if outPtr != nil {
			C.free(unsafe.Pointer(outPtr))
		}
	}
	buf.Reset()
	if err := jpeg.Encode(buf, img, &jpeg.Options{Quality: quality}); err != nil {
		return nil, err
	}
	out := make([]byte, buf.Len())
	copy(out, buf.Bytes())
	return out, nil
}
