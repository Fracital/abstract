package main

import (
	"net/http"
	"strconv"
	"strings"
)

// Private messages use a separate history and never enter the public channel event stream.
func (s *server) direct(w http.ResponseWriter, r *http.Request) {
	me := s.auth(w, r)
	if me == nil {
		return
	}
	peer := r.PathValue("peer")
	a, b := me.ID, peer
	if a > b {
		a, b = b, a
	}
	ctx := r.Context()
	tx, err := s.db.Begin(ctx)
	if err != nil {
		fail(w, 503, "Messages unavailable")
		return
	}
	defer tx.Rollback(ctx)
	var accepted bool
	err = tx.QueryRow(ctx, "SELECT accepted AND NOT first_blocked AND NOT second_blocked FROM chat_contacts WHERE first_id=$1 AND second_id=$2 FOR SHARE", a, b).Scan(&accepted)
	if err != nil || !accepted {
		fail(w, 403, "Conversation unavailable")
		return
	}
	if r.Method == "POST" {
		if s.limited(w, r, "send:"+me.ID, 60) {
			return
		}
		var body struct {
			Text string `json:"text"`
		}
		if !decode(w, r, &body) {
			return
		}
		content := strings.TrimSpace(body.Text)
		if len([]rune(content)) < 1 || len([]rune(content)) > 4000 {
			fail(w, 400, "Messages must contain 1–4000 characters")
			return
		}
		m := message{User: *me, Text: content, ChannelID: peer}
		err = tx.QueryRow(ctx, "INSERT INTO direct_messages(first_id,second_id,sender,text) VALUES($1,$2,$3,$4) RETURNING id::text,created_at", a, b, me.ID, content).Scan(&m.ID, &m.CreatedAt)
		if err != nil || tx.Commit(ctx) != nil {
			fail(w, 503, "Message was not saved")
			return
		}
		reply(w, 201, m)
		return
	}
	before := int64(9223372036854775807)
	if v := r.URL.Query().Get("before"); v != "" {
		before, err = strconv.ParseInt(v, 10, 64)
		if err != nil || before < 1 {
			fail(w, 400, "Invalid cursor")
			return
		}
	}
	rows, err := tx.Query(ctx, `SELECT m.id::text,m.text,m.created_at,u.id,u.username FROM direct_messages m JOIN users u ON u.id=m.sender
		WHERE m.first_id=$1 AND m.second_id=$2 AND m.id<$3 ORDER BY m.id DESC LIMIT 50`, a, b, before)
	if err != nil {
		fail(w, 503, "Messages unavailable")
		return
	}
	defer rows.Close()
	list := []message{}
	for rows.Next() {
		m := message{ChannelID: peer}
		if rows.Scan(&m.ID, &m.Text, &m.CreatedAt, &m.User.ID, &m.User.Username) != nil {
			fail(w, 503, "Messages unavailable")
			return
		}
		list = append(list, m)
	}
	if rows.Err() != nil {
		fail(w, 503, "Messages unavailable")
		return
	}
	reply(w, 200, list)
}
