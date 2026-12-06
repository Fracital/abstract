package relay

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"testing"
	"time"
)

type testPeer struct {
	tcp    net.Conn
	udp    *net.UDPConn
	ticket []byte
}

func connectPeer(t *testing.T, b *Broker, ticket string) testPeer {
	t.Helper()
	vp, ip := b.Ports()
	raw, err := base64.RawURLEncoding.DecodeString(ticket)
	if err != nil {
		t.Fatal(err)
	}
	tcp, err := net.Dial("tcp4", fmt.Sprintf("127.0.0.1:%d", ip))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { tcp.Close() })
	if err := WritePacket(tcp, raw); err != nil {
		t.Fatal(err)
	}
	udp, err := net.DialUDP("udp4", nil, &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: vp})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { udp.Close() })
	udp.SetDeadline(time.Now().Add(3 * time.Second))
	if _, err := udp.Write(raw); err != nil {
		t.Fatal(err)
	}
	var ack [16]byte
	if n, err := udp.Read(ack[:]); err != nil || n != 1 || ack[0] != 0 {
		t.Fatalf("registration: %d %v", n, err)
	}
	return testPeer{tcp, udp, raw}
}

func expectPacket(t *testing.T, c net.Conn, want []byte) {
	t.Helper()
	c.SetReadDeadline(time.Now().Add(3 * time.Second))
	got, err := ReadPacket(c, MaxInput)
	if err != nil || !bytes.Equal(got, want) {
		t.Fatalf("packet = %x, %v; want %x", got, err, want)
	}
}

func datagram(t *testing.T, src, dst testPeer, data []byte) {
	t.Helper()
	dst.udp.SetReadDeadline(time.Now().Add(3 * time.Second))
	if _, err := src.udp.Write(append(append([]byte(nil), src.ticket...), data...)); err != nil {
		t.Fatal(err)
	}
	buf := make([]byte, MaxDatagram)
	n, err := dst.udp.Read(buf)
	if err != nil || !bytes.Equal(buf[:n], data) {
		t.Fatalf("datagram = %x, %v; want %x", buf[:n], err, data)
	}
}

func TestBrokerPairsIsolatedSessionsAndRevokesTickets(t *testing.T) {
	b, err := Listen(0, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	hostTicket, viewerTicket, revoke, err := b.NewSession()
	if err != nil {
		t.Fatal(err)
	}
	host := connectPeer(t, b, hostTicket)
	host.tcp.SetReadDeadline(time.Now().Add(30 * time.Millisecond))
	if _, err := ReadPacket(host.tcp, MaxInput); err == nil {
		t.Fatal("ready without a viewer")
	}
	viewer := connectPeer(t, b, viewerTicket)
	expectPacket(t, host.tcp, []byte{0})
	expectPacket(t, viewer.tcp, []byte{0})
	h2, v2, _, err := b.NewSession()
	if err != nil {
		t.Fatal(err)
	}
	otherHost, otherViewer := connectPeer(t, b, h2), connectPeer(t, b, v2)
	expectPacket(t, otherHost.tcp, []byte{0})
	expectPacket(t, otherViewer.tcp, []byte{0})
	event := []byte{1, 0, 42, 0, 0}
	var frame bytes.Buffer
	WritePacket(&frame, event)
	wire := frame.Bytes()
	for _, piece := range [][]byte{wire[:1], wire[1:3], wire[3:]} {
		if _, err := viewer.tcp.Write(piece); err != nil {
			t.Fatal(err)
		}
	}
	expectPacket(t, host.tcp, event)
	pong := []byte{6, 1, 1, 0, 0, 0, 2, 0, 0, 0}
	WritePacket(host.tcp, pong)
	expectPacket(t, viewer.tcp, pong)
	WritePacket(viewer.tcp, []byte{4, 1, 0, 0, 0, 1})
	expectPacket(t, host.tcp, []byte{4, 1, 0, 0, 0, 1})
	otherHost.tcp.SetReadDeadline(time.Now().Add(30 * time.Millisecond))
	if _, err := ReadPacket(otherHost.tcp, MaxInput); err == nil {
		t.Fatal("input leaked to another room")
	}
	datagram(t, host, viewer, []byte{0, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd8})
	ping := []byte{255, 0, 12, 34}
	datagram(t, viewer, host, ping)
	datagram(t, host, viewer, ping)
	host.udp.SetReadDeadline(time.Now().Add(30 * time.Millisecond))
	if _, err := host.udp.Read(make([]byte, 64)); err == nil {
		t.Fatal("ping reflected recursively")
	}
	revoke()
	host.tcp.SetReadDeadline(time.Now().Add(time.Second))
	if _, err := ReadPacket(host.tcp, MaxInput); err == nil {
		t.Fatal("revocation left input connected")
	}
	_, port := b.Ports()
	stale, err := net.Dial("tcp4", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		t.Fatal(err)
	}
	defer stale.Close()
	stale.SetDeadline(time.Now().Add(time.Second))
	WritePacket(stale, host.ticket)
	if _, err := ReadPacket(stale, MaxInput); err != io.EOF {
		t.Fatalf("revoked ticket not rejected: %v", err)
	}
	// A different room remains usable after revocation.
	WritePacket(otherViewer.tcp, event)
	expectPacket(t, otherHost.tcp, event)
}

func TestBrokerRejectsUnregisteredAndDuplicatePeers(t *testing.T) {
	b, err := Listen(0, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	h, v, _, err := b.NewSession()
	if err != nil {
		t.Fatal(err)
	}
	host, viewer := connectPeer(t, b, h), connectPeer(t, b, v)
	expectPacket(t, host.tcp, []byte{0})
	expectPacket(t, viewer.tcp, []byte{0})
	_, port := b.Ports()
	for _, ticket := range [][]byte{bytes.Repeat([]byte{0x42}, TicketSize), host.ticket} {
		c, err := net.Dial("tcp4", fmt.Sprintf("127.0.0.1:%d", port))
		if err != nil {
			t.Fatal(err)
		}
		c.SetDeadline(time.Now().Add(time.Second))
		WritePacket(c, ticket)
		_, err = ReadPacket(c, MaxInput)
		c.Close()
		if err != io.EOF {
			t.Fatalf("unauthorized connection: %v", err)
		}
	}
	WritePacket(viewer.tcp, []byte{4, 1, 0, 0, 0, 1})
	expectPacket(t, host.tcp, []byte{4, 1, 0, 0, 0, 1})
	// An oversized record terminates this pair rather than allocating its declared length.
	var length [4]byte
	binary.BigEndian.PutUint32(length[:], 1<<30)
	viewer.tcp.Write(length[:])
	host.tcp.SetReadDeadline(time.Now().Add(time.Second))
	if _, err := ReadPacket(host.tcp, MaxInput); err != io.EOF {
		t.Fatalf("oversized input not rejected: %v", err)
	}
}
