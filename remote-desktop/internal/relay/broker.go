package relay

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"sync"
	"time"
)

type endpoint struct {
	ticket  [TicketSize]byte
	viewer  bool
	session *pair
	tcp     net.Conn
	udp     *net.UDPAddr
	writeMu sync.Mutex
}

type pair struct {
	host, viewer *endpoint
	ready        bool
	closed       bool
}

type Broker struct {
	video       *net.UDPConn
	input       *net.TCPListener
	mu          sync.Mutex
	tickets     map[[TicketSize]byte]*endpoint
	connections map[net.Conn]struct{}
	closed      bool
	wg          sync.WaitGroup
}

// Listen never binds a public interface. Only Wisp can expose these destinations.
func Listen(videoPort, inputPort int) (*Broker, error) {
	video, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: videoPort})
	if err != nil {
		return nil, err
	}
	_ = video.SetReadBuffer(2 << 20)
	_ = video.SetWriteBuffer(2 << 20)
	input, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: inputPort})
	if err != nil {
		video.Close()
		return nil, err
	}
	b := &Broker{video: video, input: input, tickets: make(map[[TicketSize]byte]*endpoint), connections: make(map[net.Conn]struct{})}
	b.wg.Add(2)
	go b.accept()
	go b.datagrams()
	return b, nil
}

func (b *Broker) Ports() (int, int) {
	return b.video.LocalAddr().(*net.UDPAddr).Port, b.input.Addr().(*net.TCPAddr).Port
}

// Tickets are independent bearer credentials, valid only while signaling owns this pair.
func (b *Broker) NewSession() (string, string, func(), error) {
	p := &pair{}
	p.host = &endpoint{session: p}
	p.viewer = &endpoint{session: p, viewer: true}
	if _, err := rand.Read(p.host.ticket[:]); err != nil {
		return "", "", nil, err
	}
	if _, err := rand.Read(p.viewer.ticket[:]); err != nil {
		return "", "", nil, err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.closed {
		return "", "", nil, net.ErrClosed
	}
	b.tickets[p.host.ticket] = p.host
	b.tickets[p.viewer.ticket] = p.viewer
	return base64.RawURLEncoding.EncodeToString(p.host.ticket[:]), base64.RawURLEncoding.EncodeToString(p.viewer.ticket[:]), func() { b.revoke(p) }, nil
}

func (b *Broker) revoke(p *pair) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if p.closed {
		return
	}
	p.closed = true
	for _, peer := range []*endpoint{p.host, p.viewer} {
		delete(b.tickets, peer.ticket)
		if peer.tcp != nil {
			peer.tcp.Close()
		}
	}
}

func (b *Broker) Close() {
	b.mu.Lock()
	if !b.closed {
		b.closed = true
		b.input.Close()
		b.video.Close()
		for conn := range b.connections {
			conn.Close()
		}
		for _, peer := range b.tickets {
			peer.session.closed = true
		}
		clear(b.tickets)
	}
	b.mu.Unlock()
	b.wg.Wait()
}

func (b *Broker) accept() {
	defer b.wg.Done()
	for {
		conn, err := b.input.AcceptTCP()
		if err != nil {
			if !errors.Is(err, net.ErrClosed) {
				log.Printf("relay accept: %v", err)
			}
			return
		}
		_ = conn.SetNoDelay(true)
		b.mu.Lock()
		if b.closed || len(b.connections) >= 256 {
			b.mu.Unlock()
			conn.Close()
			continue
		}
		b.connections[conn] = struct{}{}
		b.wg.Add(1)
		b.mu.Unlock()
		go func() {
			defer b.wg.Done()
			defer func() { conn.Close(); b.mu.Lock(); delete(b.connections, conn); b.mu.Unlock() }()
			if err := b.serve(conn); err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, net.ErrClosed) {
				log.Printf("relay input: %v", err)
			}
		}()
	}
}

func (e *endpoint) send(data []byte) error {
	e.writeMu.Lock()
	defer e.writeMu.Unlock()
	if err := e.tcp.SetWriteDeadline(time.Now().Add(2 * time.Second)); err != nil {
		return err
	}
	return WritePacket(e.tcp, data)
}

// Called with b.mu held; network writes happen after the lock is released.
func (b *Broker) ready(p *pair) bool {
	if p.closed || p.ready || p.host.tcp == nil || p.viewer.tcp == nil || p.host.udp == nil || p.viewer.udp == nil {
		return false
	}
	p.ready = true
	return true
}

func (b *Broker) announce(p *pair) {
	for _, peer := range []*endpoint{p.host, p.viewer} {
		if err := peer.send([]byte{0}); err != nil {
			log.Printf("relay readiness: %v", err)
			b.revoke(p)
			return
		}
	}
}

func (b *Broker) serve(conn net.Conn) error {
	if err := conn.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
		return err
	}
	ticket, err := ReadPacket(conn, TicketSize)
	if err != nil {
		return err
	}
	if len(ticket) != TicketSize {
		return fmt.Errorf("invalid relay ticket length")
	}
	b.mu.Lock()
	e := b.tickets[[TicketSize]byte(ticket)]
	if e == nil || e.tcp != nil || e.session.closed {
		b.mu.Unlock()
		return fmt.Errorf("unknown, revoked or already connected relay ticket")
	}
	e.tcp = conn
	ready := b.ready(e.session)
	b.mu.Unlock()
	defer b.revoke(e.session)
	if err := conn.SetReadDeadline(time.Time{}); err != nil {
		return err
	}
	if ready {
		b.announce(e.session)
	}
	for {
		data, err := ReadPacket(conn, MaxInput)
		if err != nil {
			return err
		}
		b.mu.Lock()
		paired := e.session.ready && !e.session.closed
		b.mu.Unlock()
		if !paired {
			return fmt.Errorf("input before pairing")
		}
		destination := e.session.host
		if !e.viewer {
			// Host replies are control records only, never desktop input injection.
			if len(data) != 10 || data[0] != 6 || data[1] != 1 {
				return fmt.Errorf("invalid host control reply")
			}
			destination = e.session.viewer
		}
		if err := destination.send(data); err != nil {
			return err
		}
	}
}

func (b *Broker) datagrams() {
	defer b.wg.Done()
	buf := make([]byte, TicketSize+MaxDatagram+1)
	for {
		n, addr, err := b.video.ReadFromUDP(buf)
		if err != nil {
			if !errors.Is(err, net.ErrClosed) {
				log.Printf("relay datagram read: %v", err)
			}
			return
		}
		if n < TicketSize || n > TicketSize+MaxDatagram {
			continue
		}
		b.mu.Lock()
		e := b.tickets[[TicketSize]byte(buf[:TicketSize])]
		if e == nil || e.session.closed {
			b.mu.Unlock()
			continue
		}
		if e.udp != nil && (!e.udp.IP.Equal(addr.IP) || e.udp.Port != addr.Port) {
			b.mu.Unlock()
			continue
		}
		if n == TicketSize {
			e.udp = addr
			ready := b.ready(e.session)
			b.mu.Unlock()
			if _, err := b.video.WriteToUDP([]byte{0}, addr); err != nil {
				log.Printf("relay datagram registration: %v", err)
			}
			if ready {
				b.announce(e.session)
			}
			continue
		}
		other := e.session.viewer
		if e.viewer {
			other = e.session.host
		}
		if !e.session.ready || e.udp == nil {
			b.mu.Unlock()
			continue
		}
		destination := other.udp
		b.mu.Unlock()
		if _, err := b.video.WriteToUDP(buf[TicketSize:n], destination); err != nil {
			log.Printf("relay datagram forward: %v", err)
		}
	}
}
