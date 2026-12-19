package main

import (
	"context"
	"crypto/rand"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
)

//go:embed schema.sql
var schema string

type server struct {
	db     *pgxpool.Pool
	redis  *redis.Client
	origin string
}
type user struct {
	ID       string `json:"id"`
	Username string `json:"username"`
}

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
func token() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}
func reply(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}
func fail(w http.ResponseWriter, status int, msg string) {
	reply(w, status, map[string]string{"error": msg})
}
func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 16384)
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if d.Decode(v) != nil {
		fail(w, 400, "Invalid request")
		return false
	}
	return true
}
func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /chat-api/health", func(w http.ResponseWriter, r *http.Request) {
		if s.db.Ping(r.Context()) != nil || s.redis.Ping(r.Context()).Err() != nil {
			fail(w, 503, "Chat services unavailable")
			return
		}
		reply(w, 200, map[string]bool{"ok": true})
	})
	mux.HandleFunc("POST /chat-api/register", s.register)
	mux.HandleFunc("POST /chat-api/login", s.login)
	mux.HandleFunc("POST /chat-api/logout", s.logout)
	mux.HandleFunc("GET /chat-api/me", func(w http.ResponseWriter, r *http.Request) {
		if u := s.auth(w, r); u != nil {
			reply(w, 200, u)
		}
	})
	mux.HandleFunc("GET /chat-api/contacts", s.contacts)
	mux.HandleFunc("POST /chat-api/contacts", s.changeContact)
	mux.HandleFunc("GET /chat-api/direct/{peer}/messages", s.direct)
	mux.HandleFunc("POST /chat-api/direct/{peer}/messages", s.direct)
	mux.HandleFunc("GET /chat-api/channels", s.channels)
	mux.HandleFunc("GET /chat-api/channels/{channel}/messages", s.messages)
	mux.HandleFunc("POST /chat-api/channels/{channel}/messages", s.send)
	mux.HandleFunc("GET /chat-api/events", s.events)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// No cross-origin API access, including EventSource and form submissions.
		if o := r.Header.Get("Origin"); o != "" && o != s.origin {
			fail(w, 403, "Origin not allowed")
			return
		}
		if r.Method == "POST" && r.Header.Get("Origin") != s.origin {
			fail(w, 403, "Origin required")
			return
		}
		mux.ServeHTTP(w, r)
	})
}
func main() {
	ctx := context.Background()
	db, err := pgxpool.New(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		log.Fatal("Invalid database configuration")
	}
	defer db.Close()
	r := redis.NewClient(&redis.Options{Addr: env("REDIS_ADDR", "127.0.0.1:56379")})
	defer r.Close()
	if err = db.Ping(ctx); err != nil {
		log.Fatal("PostgreSQL unavailable")
	}
	if r.Ping(ctx).Err() != nil {
		log.Fatal("Redis unavailable")
	}
	if _, err = db.Exec(ctx, schema); err != nil {
		log.Fatalf("Schema initialization failed: %v", err)
	}
	s := &server{db: db, redis: r, origin: env("CHAT_ORIGIN", "http://localhost:5173")}
	h := &http.Server{Addr: env("CHAT_ADDR", "127.0.0.1:8091"), Handler: s.routes(), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second}
	log.Printf("Abstract Chat listening on %s", h.Addr)
	log.Fatal(h.ListenAndServe())
}
