//go:build headless && androidoffline

package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestPrivateAppHandler(t *testing.T) {
	const host = "127.0.0.1:37521"
	handler := privateAppHandler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}), host, "session")
	for _, tc := range []struct {
		host, token, origin string
		want                int
	}{
		{host, "session", "", 204},
		{host, "session", "http://" + host, 204},
		{host, "", "", 403},
		{host, "previous", "", 403},
		{"localhost:37521", "session", "", 403},
		{host, "session", "http://127.0.0.1:9000", 403},
	} {
		req := httptest.NewRequest("POST", "http://"+tc.host+"/api/storage", nil)
		req.Header.Set("Origin", tc.origin)
		if tc.token != "" {
			req.AddCookie(&http.Cookie{Name: "trpg_app", Value: tc.token})
		}
		out := httptest.NewRecorder()
		handler.ServeHTTP(out, req)
		if out.Code != tc.want {
			t.Errorf("%+v: got status %d", tc, out.Code)
		}
	}
}
