package host

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/jpeg"
	"testing"
)

func TestFrameAssemblerOwnsCompleteFrames(t *testing.T) {
	a := newFrameAssembler()
	add := func(id uint32, total, index uint16, payload string) {
		t.Helper()
		if err := a.add(encodeChunk(nil, id, total, index, []byte(payload))); err != nil {
			t.Fatal(err)
		}
	}
	add(1, 2, 1, "last")
	add(1, 2, 1, "duplicate")
	select {
	case <-a.pending:
		t.Fatal("duplicate completed an incomplete frame")
	default:
	}
	add(1, 2, 0, "first")
	first := <-a.pending
	add(2, 2, 0, "next-first")
	add(2, 2, 1, "next-last")
	if string(first[0][videoHeaderLen:]) != "first" || string(first[1][videoHeaderLen:]) != "last" {
		t.Fatal("capture mutated an in-flight frame")
	}
	add(3, 1, 0, "newest")
	latest := <-a.pending
	if len(latest) != 1 || binary.BigEndian.Uint32(latest[0][:4]) != 3 {
		t.Fatalf("stale frame queued: %v", latest)
	}
	add(3, 1, 0, "duplicate")
	select {
	case <-a.pending:
		t.Fatal("completed frame queued twice")
	default:
	}
}

func TestFrameAssemblerDiscardsPartialAndInvalidFrames(t *testing.T) {
	a := newFrameAssembler()
	if err := a.add(encodeChunk(nil, 0, 2, 0, []byte("partial"))); err != nil {
		t.Fatal(err)
	}
	if err := a.add(encodeChunk(nil, 0, 3, 1, []byte("inconsistent"))); err == nil {
		t.Fatal("inconsistent chunk count accepted")
	}
	if err := a.add(encodeChunk(nil, 1, 1, 1, nil)); err == nil {
		t.Fatal("out of range chunk accepted")
	}
	if err := a.add(encodeChunk(nil, 2, 1, 0, []byte("complete"))); err != nil {
		t.Fatal(err)
	}
	a.drop()
	select {
	case <-a.pending:
		t.Fatal("stale frame not dropped")
	default:
	}
}

func TestVideoChunkRemainsCompatibleWithViewer(t *testing.T) {
	var jpg bytes.Buffer
	if err := jpeg.Encode(&jpg, image.NewRGBA(image.Rect(0, 0, 2, 2)), nil); err != nil {
		t.Fatal(err)
	}
	packet := encodeChunk(nil, 1, 1, 0, jpg.Bytes())
	if _, err := jpeg.Decode(bytes.NewReader(packet[8:])); err != nil {
		t.Fatalf("viewer cannot decode payload after its eight-byte header: %v", err)
	}
}
