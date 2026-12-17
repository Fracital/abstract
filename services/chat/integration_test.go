package main

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
)

func TestLocalChat(t *testing.T) {
	dsn := os.Getenv("CHAT_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set CHAT_TEST_DATABASE_URL to the isolated local test database")
	}
	ctx := context.Background()
	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	rds := redis.NewClient(&redis.Options{Addr: env("REDIS_ADDR", "127.0.0.1:56379")})
	defer rds.Close()
	if _, err = db.Exec(ctx, schema); err != nil {
		t.Fatal(err)
	}
	s := &server{db: db, redis: rds, origin: "http://localhost:5173"}
	httpServer := httptest.NewServer(s.routes())
	defer httpServer.Close()
	var ids []string
	defer func() {
		for _, id := range ids {
			db.Exec(ctx, "DELETE FROM messages WHERE user_id=$1", id)
			db.Exec(ctx, "DELETE FROM users WHERE id=$1", id)
		}
	}()
	request := func(method, path, body string, cookie *http.Cookie, status int) *http.Response {
		t.Helper()
		req, _ := http.NewRequest(method, httpServer.URL+"/chat-api"+path, strings.NewReader(body))
		req.Header.Set("Origin", s.origin)
		if cookie != nil {
			req.AddCookie(cookie)
		}
		response, e := http.DefaultClient.Do(req)
		if e != nil {
			t.Fatal(e)
		}
		if response.StatusCode != status {
			t.Fatalf("%s %s: got %d want %d", method, path, response.StatusCode, status)
		}
		return response
	}
	register := func() *http.Cookie {
		t.Helper()
		response := request("POST", "/register", `{"username":"test_`+token()[:12]+`","password":"test-password-123"}`, nil, 200)
		defer response.Body.Close()
		var u user
		json.NewDecoder(response.Body).Decode(&u)
		ids = append(ids, u.ID)
		return response.Cookies()[0]
	}
	first, second := register(), register()
	response := request("GET", "/channels/general/messages", "", nil, 401)
	response.Body.Close()
	response = request("POST", "/channels/general/messages", `{"text":"   "}`, first, 400)
	response.Body.Close()
	streamCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(streamCtx, "GET", httpServer.URL+"/chat-api/events", nil)
	req.AddCookie(second)
	stream, e := http.DefaultClient.Do(req)
	if e != nil {
		t.Fatal(e)
	}
	defer stream.Body.Close()
	scanner := bufio.NewScanner(stream.Body)
	if !scanner.Scan() || scanner.Text() != "event: ready" {
		t.Fatal("stream not ready")
	}
	response = request("POST", "/channels/general/messages", `{"text":"integration hello"}`, first, 201)
	var sent message
	json.NewDecoder(response.Body).Decode(&sent)
	response.Body.Close()
	found := false
	for scanner.Scan() {
		if strings.Contains(scanner.Text(), "integration hello") {
			found = true
			break
		}
	}
	if !found {
		t.Fatal("second user did not receive live message")
	}
	response = request("GET", "/channels/general/messages", "", second, 200)
	var history []message
	json.NewDecoder(response.Body).Decode(&history)
	response.Body.Close()
	found = false
	for _, m := range history {
		if m.ID == sent.ID {
			found = true
		}
	}
	if !found {
		t.Fatal("message not persisted")
	}
	response = request("GET", "/channels/general/messages?before="+sent.ID, "", second, 200)
	json.NewDecoder(response.Body).Decode(&history)
	response.Body.Close()
	for _, m := range history {
		if m.ID == sent.ID {
			t.Fatal("cursor includes boundary")
		}
	}
	response = request("POST", "/logout", `{}`, first, 200)
	response.Body.Close()
	response = request("GET", "/me", "", first, 401)
	response.Body.Close()
	bad, _ := http.NewRequest("POST", httpServer.URL+"/chat-api/login", strings.NewReader(`{}`))
	bad.Header.Set("Origin", "https://other.invalid")
	response, e = http.DefaultClient.Do(bad)
	if e != nil {
		t.Fatal(e)
	}
	defer response.Body.Close()
	if response.StatusCode != 403 {
		t.Fatal("cross-origin request accepted")
	}
}
