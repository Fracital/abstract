package main

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

type contact struct {
	user
	Status string `json:"status"`
	Online bool   `json:"online"`
}

func (s *server) contacts(w http.ResponseWriter, r *http.Request) {
	me := s.auth(w, r)
	if me == nil {
		return
	}
	ctx := r.Context()
	s.redis.Set(ctx, "chat:online:"+me.ID, "1", time.Minute)
	rows, err := s.db.Query(ctx, `SELECT u.id,u.username,
		CASE WHEN (c.first_id=$1 AND c.first_blocked) OR (c.second_id=$1 AND c.second_blocked) THEN 'blocked'
		WHEN c.accepted THEN 'friend' WHEN c.requested_by=$1 THEN 'outgoing' ELSE 'incoming' END
		FROM chat_contacts c JOIN users u ON u.id=CASE WHEN c.first_id=$1 THEN c.second_id ELSE c.first_id END
		WHERE (c.first_id=$1 AND (NOT c.second_blocked OR c.first_blocked))
		   OR (c.second_id=$1 AND (NOT c.first_blocked OR c.second_blocked)) ORDER BY u.username`, me.ID)
	if err != nil {
		fail(w, 503, "Friends unavailable")
		return
	}
	defer rows.Close()
	list := []contact{}
	keys := []string{}
	indexes := []int{}
	for rows.Next() {
		var c contact
		if rows.Scan(&c.ID, &c.Username, &c.Status) != nil {
			fail(w, 503, "Friends unavailable")
			return
		}
		if c.Status == "friend" {
			keys = append(keys, "chat:online:"+c.ID)
			indexes = append(indexes, len(list))
		}
		list = append(list, c)
	}
	if rows.Err() != nil {
		fail(w, 503, "Friends unavailable")
		return
	}
	if len(keys) > 0 {
		if values, err := s.redis.MGet(ctx, keys...).Result(); err == nil {
			for i, v := range values {
				list[indexes[i]].Online = v != nil
			}
		}
	}
	reply(w, 200, list)
}

func (s *server) changeContact(w http.ResponseWriter, r *http.Request) {
	me := s.auth(w, r)
	if me == nil || s.limited(w, r, "contact:"+me.ID, 30) {
		return
	}
	var body struct {
		Username string `json:"username"`
		Action   string `json:"action"`
	}
	if !decode(w, r, &body) {
		return
	}
	var peer string
	err := s.db.QueryRow(r.Context(), "SELECT id FROM users WHERE username=$1", strings.ToLower(strings.TrimSpace(body.Username))).Scan(&peer)
	if errors.Is(err, pgx.ErrNoRows) || peer == me.ID {
		fail(w, 400, "Choose another chat username")
		return
	}
	if err != nil {
		fail(w, 503, "Friends unavailable")
		return
	}
	a, b := me.ID, peer
	if a > b {
		a, b = b, a
	}
	var q string
	switch body.Action {
	case "request":
		q = `INSERT INTO chat_contacts(first_id,second_id,requested_by) VALUES($1,$2,$3)
		ON CONFLICT DO NOTHING`
	case "accept":
		q = "UPDATE chat_contacts SET accepted=true WHERE first_id=$1 AND second_id=$2 AND requested_by<>$3 AND NOT accepted AND NOT first_blocked AND NOT second_blocked"
	case "remove":
		q = "DELETE FROM chat_contacts WHERE first_id=$1 AND second_id=$2 AND $3 IN (first_id,second_id) AND NOT first_blocked AND NOT second_blocked"
	case "block":
		q = `INSERT INTO chat_contacts(first_id,second_id,requested_by,first_blocked,second_blocked) VALUES($1,$2,$3,$1=$3,$2=$3)
		ON CONFLICT(first_id,second_id) DO UPDATE SET accepted=false,first_blocked=chat_contacts.first_blocked OR $1=$3,second_blocked=chat_contacts.second_blocked OR $2=$3`
	case "unblock":
		// Remove a unilateral block, preserving any block set by the other party.
		q = `WITH removed AS (DELETE FROM chat_contacts WHERE first_id=$1 AND second_id=$2 AND
		  (($1=$3 AND first_blocked AND NOT second_blocked) OR ($2=$3 AND second_blocked AND NOT first_blocked)) RETURNING 1)
		UPDATE chat_contacts SET first_blocked=first_id<>$3,second_blocked=second_id<>$3
		WHERE first_id=$1 AND second_id=$2 AND first_blocked AND second_blocked`
	default:
		fail(w, 400, "Unknown friend action")
		return
	}
	result, err := s.db.Exec(r.Context(), q, a, b, me.ID)
	if err != nil {
		fail(w, 503, "Could not update friends")
		return
	}
	if result.RowsAffected() == 0 && body.Action != "unblock" {
		fail(w, 409, "This request is unavailable")
		return
	}
	reply(w, 200, map[string]bool{"ok": true})
}
