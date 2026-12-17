package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
)

type channel struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}
type message struct {
	ID        string    `json:"id"`
	ChannelID string    `json:"channelId"`
	Text      string    `json:"text"`
	CreatedAt time.Time `json:"createdAt"`
	User      user      `json:"user"`
}

func (s *server) channels(w http.ResponseWriter, r *http.Request) {
	if s.auth(w, r) == nil {
		return
	}
	rows, e := s.db.Query(r.Context(), "SELECT id,name FROM channels ORDER BY name")
	if e != nil {
		fail(w, 503, "Could not load channels")
		return
	}
	defer rows.Close()
	result := []channel{}
	for rows.Next() {
		var c channel
		if rows.Scan(&c.ID, &c.Name) != nil {
			fail(w, 500, "Could not load channels")
			return
		}
		result = append(result, c)
	}
	if rows.Err() != nil {
		fail(w, 503, "Could not load channels")
		return
	}
	reply(w, 200, result)
}
func (s *server) messages(w http.ResponseWriter, r *http.Request) {
	if s.auth(w, r) == nil {
		return
	}
	before := int64(9223372036854775807)
	if v := r.URL.Query().Get("before"); v != "" {
		var e error
		before, e = strconv.ParseInt(v, 10, 64)
		if e != nil || before < 1 {
			fail(w, 400, "Invalid cursor")
			return
		}
	}
	rows, e := s.db.Query(r.Context(), `SELECT m.id::text,m.channel_id,m.text,m.created_at,u.id,u.username FROM messages m JOIN users u ON u.id=m.user_id WHERE m.channel_id=$1 AND m.id<$2 ORDER BY m.id DESC LIMIT 50`, r.PathValue("channel"), before)
	if e != nil {
		fail(w, 503, "Could not load messages")
		return
	}
	defer rows.Close()
	result := []message{}
	for rows.Next() {
		var m message
		if rows.Scan(&m.ID, &m.ChannelID, &m.Text, &m.CreatedAt, &m.User.ID, &m.User.Username) != nil {
			fail(w, 500, "Could not load messages")
			return
		}
		result = append(result, m)
	}
	if rows.Err() != nil {
		fail(w, 503, "Could not load messages")
		return
	}
	reply(w, 200, result)
}
func (s *server) send(w http.ResponseWriter, r *http.Request) {
	u := s.auth(w, r)
	if u == nil {
		return
	}
	if s.limited(w, r, "send:"+u.ID, 60) {
		return
	}
	var body struct {
		Text string `json:"text"`
	}
	if !decode(w, r, &body) {
		return
	}
	body.Text = strings.TrimSpace(body.Text)
	if len([]rune(body.Text)) < 1 || len([]rune(body.Text)) > 4000 {
		fail(w, 400, "Messages must contain 1–4000 characters")
		return
	}
	m := message{ChannelID: r.PathValue("channel"), Text: body.Text, User: *u}
	var exists bool
	if s.db.QueryRow(r.Context(), "SELECT EXISTS(SELECT 1 FROM channels WHERE id=$1)", m.ChannelID).Scan(&exists) != nil {
		fail(w, 503, "Chat unavailable")
		return
	}
	if !exists {
		fail(w, 404, "Channel not found")
		return
	}
	e := s.db.QueryRow(r.Context(), "INSERT INTO messages(channel_id,user_id,text) VALUES($1,$2,$3) RETURNING id::text,created_at", m.ChannelID, u.ID, m.Text).Scan(&m.ID, &m.CreatedAt)
	if e != nil {
		fail(w, 503, "Message was not saved")
		return
	}
	data, _ := json.Marshal(m)
	s.redis.Publish(r.Context(), "chat:messages", data)
	reply(w, 201, m)
}
func (s *server) events(w http.ResponseWriter, r *http.Request) {
	if s.auth(w, r) == nil {
		return
	}
	f, ok := w.(http.Flusher)
	if !ok {
		fail(w, 500, "Streaming unavailable")
		return
	}
	sub := s.redis.Subscribe(r.Context(), "chat:messages")
	defer sub.Close()
	if _, e := sub.Receive(r.Context()); e != nil {
		fail(w, 503, "Live chat unavailable")
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	fmt.Fprint(w, "event: ready\ndata: {}\n\n")
	f.Flush()
	tick := time.NewTicker(15 * time.Second)
	defer tick.Stop()
	ch := sub.Channel()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-tick.C:
			c, e := r.Cookie("abstract_chat")
			if e != nil || s.redis.Exists(r.Context(), "chat:session:"+c.Value).Val() == 0 {
				return
			}
			if _, e = fmt.Fprint(w, ": heartbeat\n\n"); e != nil {
				return
			}
			f.Flush()
		case m, ok := <-ch:
			if !ok {
				return
			}
			if _, e := fmt.Fprintf(w, "data: %s\n\n", m.Payload); e != nil {
				return
			}
			f.Flush()
		}
	}
}
