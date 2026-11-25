package host

import "encoding/binary"

// Wire protocol, kept tiny so it adds no latency of its own.
//
// Video channel (unreliable, unordered): each message is one chunk of a JPEG
// frame. A frame is dropped rather than retransmitted — the next frame replaces
// it, which is what you want for live video.
//
//	[0:4]  frameID  uint32   monotonically increasing
//	[4:6]  chunks   uint16   total chunks in this frame
//	[6:8]  index    uint16   this chunk's index
//	[8:]   payload  JPEG bytes (dimensions are self-describing in the JPEG)
//
// Input channel (reliable, ordered): one event per message, see input.go.

const videoHeaderLen = 8

func encodeChunk(dst []byte, frameID uint32, chunks, index uint16, payload []byte) []byte {
	dst = dst[:0]
	var hdr [videoHeaderLen]byte
	binary.BigEndian.PutUint32(hdr[0:4], frameID)
	binary.BigEndian.PutUint16(hdr[4:6], chunks)
	binary.BigEndian.PutUint16(hdr[6:8], index)
	dst = append(dst, hdr[:]...)
	dst = append(dst, payload...)
	return dst
}

// Input events (from the viewer). Compact fixed layouts, big-endian.
//
//	type 1 move:    [1][x u16][y u16]              x,y normalized 0..65535
//	type 2 button:  [2][button u8][down u8][x u16][y u16]
//	type 3 scroll:  [3][dx i16][dy i16]
//	type 4 key:     [4][down u8][keycode u32]      keycode = browser KeyboardEvent.code hash
//	type 5 control: [5][sub u8][value u32]         sub 1=quality(1..100) 2=fps(1..120)
const (
	evMove    = 1
	evButton  = 2
	evScroll  = 3
	evKey     = 4
	evControl = 5
)

// Control sub-types (viewer tunes the stream live).
const (
	ctrlQuality = 1
	ctrlFPS     = 2
)

// decodeControl parses a type-5 control message from the input channel.
func decodeControl(b []byte) (sub byte, value uint32, ok bool) {
	if len(b) < 6 || b[0] != evControl {
		return 0, 0, false
	}
	return b[1], binary.BigEndian.Uint32(b[2:6]), true
}

type inputEvent struct {
	kind    byte
	x, y    uint16 // normalized 0..65535
	button  byte
	down    bool
	dx, dy  int16
	keycode uint32
}

func decodeInput(b []byte) (inputEvent, bool) {
	if len(b) == 0 {
		return inputEvent{}, false
	}
	e := inputEvent{kind: b[0]}
	switch b[0] {
	case evMove:
		if len(b) < 5 {
			return e, false
		}
		e.x = binary.BigEndian.Uint16(b[1:3])
		e.y = binary.BigEndian.Uint16(b[3:5])
	case evButton:
		if len(b) < 7 {
			return e, false
		}
		e.button = b[1]
		e.down = b[2] != 0
		e.x = binary.BigEndian.Uint16(b[3:5])
		e.y = binary.BigEndian.Uint16(b[5:7])
	case evScroll:
		if len(b) < 5 {
			return e, false
		}
		e.dx = int16(binary.BigEndian.Uint16(b[1:3]))
		e.dy = int16(binary.BigEndian.Uint16(b[3:5]))
	case evKey:
		if len(b) < 6 {
			return e, false
		}
		e.down = b[1] != 0
		e.keycode = binary.BigEndian.Uint32(b[2:6])
	default:
		return e, false
	}
	return e, true
}
