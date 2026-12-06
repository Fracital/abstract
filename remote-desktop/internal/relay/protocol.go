// Package relay pairs authenticated desktop streams behind a loopback-only Wisp proxy.
package relay

import (
	"encoding/binary"
	"fmt"
	"io"
)

const (
	VideoPort   = 6081
	InputPort   = 6082
	TicketSize  = 32
	MaxInput    = 128
	MaxDatagram = 1100
)

type Description struct {
	URL       string `json:"url"`
	WSURL     string `json:"wsUrl"`
	Host      string `json:"host"`
	Port      int    `json:"port"`
	Password  string `json:"password"`
	Ticket    string `json:"ticket"`
	VideoPort int    `json:"videoPort"`
	InputPort int    `json:"inputPort"`
	Hashes    []struct {
		Algorithm string `json:"algorithm"`
		Value     string `json:"value"`
	} `json:"hashes"`
}

// TCP is a byte stream, so each application record has its own length prefix.
// The first record is a ticket; the broker sends {0} when both peers are ready.
func ReadPacket(r io.Reader, limit uint32) ([]byte, error) {
	var header [4]byte
	if _, err := io.ReadFull(r, header[:]); err != nil {
		return nil, err
	}
	size := binary.BigEndian.Uint32(header[:])
	if size == 0 || size > limit {
		return nil, fmt.Errorf("invalid relay record length %d", size)
	}
	data := make([]byte, size)
	_, err := io.ReadFull(r, data)
	return data, err
}

func WritePacket(w io.Writer, data []byte) error {
	frame := make([]byte, 4+len(data))
	binary.BigEndian.PutUint32(frame[:4], uint32(len(data)))
	copy(frame[4:], data)
	for len(frame) > 0 {
		n, err := w.Write(frame)
		if err != nil {
			return err
		}
		if n == 0 {
			return io.ErrShortWrite
		}
		frame = frame[n:]
	}
	return nil
}
