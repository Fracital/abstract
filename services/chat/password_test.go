package main

import "testing"

func TestPasswords(t *testing.T) {
	hash, err := hashPassword("correct-password")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		password string
		want     bool
	}{{"correct-password", true}, {"wrong-password", false}} {
		ok, err := comparePasswords(hash, tc.password)
		if err != nil || ok != tc.want {
			t.Fatalf("comparison=%v, error=%v", ok, err)
		}
	}
	for _, bad := range []string{"", "a.b", hash + ".extra"} {
		if _, err := comparePasswords(bad, "test"); err == nil {
			t.Fatal("accepted malformed hash")
		}
	}
}
