package main

import (
	"net/http"
	"regexp"
	"strings"
	"time"
)

var usernamePattern = regexp.MustCompile(`^[a-zA-Z0-9_-]{3,32}$`)

type credentials struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

func (s *server) auth(w http.ResponseWriter, r *http.Request) *user {
	c, e := r.Cookie("abstract_chat")
	if e != nil {
		fail(w, 401, "Sign in to chat")
		return nil
	}
	id, e := s.redis.Get(r.Context(), "chat:session:"+c.Value).Result()
	if e != nil {
		fail(w, 401, "Session expired. Sign in again.")
		return nil
	}
	u := &user{}
	if s.db.QueryRow(r.Context(), "SELECT id,username FROM users WHERE id=$1", id).Scan(&u.ID, &u.Username) != nil {
		fail(w, 401, "Session expired")
		return nil
	}
	return u
}
func (s *server) session(w http.ResponseWriter, r *http.Request, u *user) {
	t := token()
	if s.redis.Set(r.Context(), "chat:session:"+t, u.ID, 24*time.Hour).Err() != nil {
		fail(w, 503, "Session storage unavailable")
		return
	}
	if c, e := r.Cookie("abstract_chat"); e == nil {
		s.redis.Del(r.Context(), "chat:session:"+c.Value)
	}
	http.SetCookie(w, &http.Cookie{Name: "abstract_chat", Value: t, Path: "/chat-api", HttpOnly: true, SameSite: http.SameSiteStrictMode, Secure: strings.HasPrefix(s.origin, "https:"), MaxAge: 86400})
	reply(w, 200, u)
}
func (s *server) limited(w http.ResponseWriter, r *http.Request, key string, max int64) bool {
	// Atomic window avoids counters without expiry after a failed request.
	n, e := s.redis.Eval(r.Context(), `local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],60) end; return n`, []string{"chat:limit:" + key}).Int64()
	if e != nil {
		fail(w, 503, "Chat unavailable")
		return true
	}
	if n > max {
		fail(w, 429, "Too many requests. Try again in a minute.")
		return true
	}
	return false
}
func (s *server) register(w http.ResponseWriter, r *http.Request) {
	if s.limited(w, r, "auth", 30) {
		return
	}
	var c credentials
	if !decode(w, r, &c) {
		return
	}
	c.Username = strings.ToLower(strings.TrimSpace(c.Username))
	if !usernamePattern.MatchString(c.Username) || len(c.Password) < 10 || len(c.Password) > 128 {
		fail(w, 400, "Use a 3–32 character username and a 10–128 byte password")
		return
	}
	hash, e := hashPassword(c.Password)
	if e != nil {
		fail(w, 500, "Could not create account")
		return
	}
	u := &user{ID: token(), Username: c.Username}
	tag, e := s.db.Exec(r.Context(), "INSERT INTO users VALUES ($1,$2,$3) ON CONFLICT (username) DO NOTHING", u.ID, u.Username, hash)
	if e != nil {
		fail(w, 503, "Database unavailable")
		return
	}
	if tag.RowsAffected() == 0 {
		fail(w, 409, "Username unavailable")
		return
	}
	s.session(w, r, u)
}
func (s *server) login(w http.ResponseWriter, r *http.Request) {
	if s.limited(w, r, "auth", 30) {
		return
	}
	var c credentials
	if !decode(w, r, &c) {
		return
	}
	if len(c.Password) > 128 {
		fail(w, 400, "Invalid credentials")
		return
	}
	u := &user{}
	var hash string
	e := s.db.QueryRow(r.Context(), "SELECT id,username,password FROM users WHERE username=$1", strings.ToLower(strings.TrimSpace(c.Username))).Scan(&u.ID, &u.Username, &hash)
	if e != nil {
		fail(w, 401, "Invalid username or password")
		return
	}
	ok, e := comparePasswords(hash, c.Password)
	if e != nil || !ok {
		fail(w, 401, "Invalid username or password")
		return
	}
	s.session(w, r, u)
}
func (s *server) logout(w http.ResponseWriter, r *http.Request) {
	if c, e := r.Cookie("abstract_chat"); e == nil {
		if s.redis.Del(r.Context(), "chat:session:"+c.Value).Err() != nil {
			fail(w, 503, "Could not sign out")
			return
		}
	}
	http.SetCookie(w, &http.Cookie{Name: "abstract_chat", Path: "/chat-api", MaxAge: -1, HttpOnly: true, SameSite: http.SameSiteStrictMode})
	reply(w, 200, map[string]bool{"ok": true})
}
