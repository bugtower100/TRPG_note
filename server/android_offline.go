//go:build headless && androidoffline

package main

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"

	"github.com/gin-gonic/gin"
)

func checkStartupDirectory() bool {
	// Only the startup handshake goes to the parent process.
	gin.DefaultWriter = io.Discard
	return true
}

func privateAppHandler(app http.Handler, host, token string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		session, err := r.Cookie("trpg_app")
		origin := r.Header.Get("Origin")
		if err != nil || session.Value != token || r.Host != host ||
			(origin != "" && origin != "http://"+host) || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return
		}
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self' blob: data:; media-src 'self' blob:; frame-ancestors 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		app.ServeHTTP(w, r)
	})
}

func startPlatformApp(router *gin.Engine, addr string, _, _ bool) {
	_, port, err := net.SplitHostPort(addr)
	if err != nil {
		log.Fatal(err)
	}
	// Reuse the WebView origin for drafts and preferences when possible.
	ln, err := net.Listen("tcp4", "127.0.0.1:"+port)
	if err != nil {
		ln, err = net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			log.Fatal(err)
		}
	}
	var secret [32]byte
	if _, err := rand.Read(secret[:]); err != nil {
		log.Fatal(err)
	}
	token := hex.EncodeToString(secret[:])
	go func() {
		// Android may terminate the UI without calling Activity.onDestroy.
		_, _ = io.Copy(io.Discard, os.Stdin)
		_ = ln.Close()
	}()
	fmt.Printf("TRPG_READY %d %s\n", ln.Addr().(*net.TCPAddr).Port, token)
	_ = http.Serve(ln, privateAppHandler(router, ln.Addr().String(), token))
}
