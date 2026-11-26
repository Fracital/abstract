package host

import (
	"encoding/binary"
	"fmt"
)

// frameAssembler hands off complete, independently owned frames. Only the newest
// complete frame waits for the sender; capture never mutates a handed-off slice.
type frameAssembler struct {
	chunks     [][]byte
	id         uint32
	completeID uint32
	completed  bool
	count      int
	pending    chan [][]byte
}

func newFrameAssembler() *frameAssembler {
	return &frameAssembler{pending: make(chan [][]byte, 1)}
}

func (a *frameAssembler) add(data []byte) error {
	if len(data) < videoHeaderLen {
		return fmt.Errorf("short video chunk")
	}
	id := binary.BigEndian.Uint32(data[:4])
	total := int(binary.BigEndian.Uint16(data[4:6]))
	index := int(binary.BigEndian.Uint16(data[6:8]))
	if total == 0 || total > 4096 || index >= total {
		return fmt.Errorf("invalid video chunk header")
	}
	if a.completed && id == a.completeID {
		return nil
	}
	if a.chunks == nil || id != a.id {
		a.id = id
		a.chunks = make([][]byte, total)
		a.count = 0
	}
	if total != len(a.chunks) {
		return fmt.Errorf("inconsistent video chunk count")
	}
	if a.chunks[index] != nil {
		return nil
	}
	a.chunks[index] = append([]byte(nil), data...)
	a.count++
	if a.count == total {
		a.completeID = id
		a.completed = true
		frame := a.chunks
		select {
		case <-a.pending:
		default:
		}
		select {
		case a.pending <- frame:
		default:
		}
		a.chunks = nil
	}
	return nil
}

func (a *frameAssembler) drop() {
	select {
	case <-a.pending:
	default:
	}
}
