package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"btr/server/internal/store"
	"github.com/gin-gonic/gin"
)

const (
	sessionCookie = "trpg_session"
	sessionTTL    = 30 * 24 * time.Hour
)

// Trust only direct loopback requests addressed to this host, never a
// forwarded client address or a hostname resolving to loopback.
func isLocal(c *gin.Context) bool {
	host := c.Request.Host
	if name, _, err := net.SplitHostPort(host); err == nil {
		host = name
	}
	if !strings.EqualFold(host, "localhost") && !net.ParseIP(strings.Trim(host, "[]")).IsLoopback() {
		return false
	}
	for _, name := range []string{"Forwarded", "X-Forwarded-For", "X-Forwarded-Host", "X-Real-IP"} {
		if c.GetHeader(name) != "" {
			return false
		}
	}
	return net.ParseIP(c.RemoteIP()).IsLoopback()
}

func (s Service) validToken(token string) bool {
	return s.Mode == Shared && len(s.AdminToken) >= 16 && hmac.Equal([]byte(token), []byte(s.AdminToken))
}

func fail(c *gin.Context, status int, code string) {
	c.AbortWithStatusJSON(status, gin.H{"error": code})
}

func CanManageBackups(c *gin.Context) bool {
	return c.GetBool("authAdmin")
}

func RequireAdmin(c *gin.Context) {
	if !CanManageBackups(c) {
		fail(c, http.StatusForbidden, "admin_required")
	}
}

func cookieHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func isHTTPS(c *gin.Context) bool {
	return c.Request.TLS != nil || strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https")
}

func setCookie(c *gin.Context, token string, age int) {
	http.SetCookie(c.Writer, &http.Cookie{
		Name: sessionCookie, Value: token, Path: "/", MaxAge: age, HttpOnly: true,
		SameSite: http.SameSiteLaxMode, Secure: isHTTPS(c),
	})
}

func (s Service) startSession(c *gin.Context, user store.V2User, admin bool) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		fail(c, 500, "session_failed")
		return
	}
	token := hex.EncodeToString(raw)
	session := store.Session{
		TokenHash: cookieHash(token), UserID: user.ID, Admin: admin, Mode: s.Mode,
		ExpiresAt: time.Now().Add(sessionTTL).UnixMilli(),
	}
	if err := s.DB.Create(&session).Error; err != nil {
		fail(c, 500, "session_failed")
		return
	}
	setCookie(c, token, int(sessionTTL/time.Second))
	c.JSON(200, publicUser(user, admin || isLocal(c)))
}

func (s Service) loadSession(c *gin.Context) {
	token, err := c.Cookie(sessionCookie)
	if err != nil || token == "" {
		return
	}
	var result struct {
		store.V2User
		Admin bool
	}
	tx := s.DB.Table("sessions").Select("users.*, sessions.admin").
		Joins("JOIN users ON users.id = sessions.user_id").
		Where("sessions.token_hash = ? AND sessions.mode = ? AND sessions.expires_at > ?", cookieHash(token), s.Mode, time.Now().UnixMilli()).
		Scan(&result)
	if tx.Error != nil || tx.RowsAffected != 1 || (s.Mode == Shared && result.PasswordHash == "") {
		return
	}
	c.Set("authUserID", result.ID)
	c.Set("authUsername", result.Username)
	c.Set("authAdmin", result.Admin || isLocal(c))
	c.Set("authUser", publicUser(result.V2User, CanManageBackups(c)))
}

// All requests from a proxy share its limit. Forwarded IP headers are not trusted.
func (s Service) Middleware() gin.HandlerFunc {
	var mu sync.Mutex
	attempts := map[string]int{}
	reset := time.Now().Add(time.Minute)
	allow := func(ip string) bool {
		mu.Lock()
		defer mu.Unlock()
		if time.Now().After(reset) {
			clear(attempts)
			reset = time.Now().Add(time.Minute)
		}
		attempts[ip]++
		return attempts[ip] <= 20
	}
	return func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("X-Frame-Options", "DENY")
		c.Header("Referrer-Policy", "same-origin")
		if c.Writer.Header().Get("Content-Security-Policy") == "" {
			c.Header("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; font-src 'self' data: https://fonts.gstatic.com; worker-src 'self' blob:; connect-src 'self' blob: data: https://api.github.com; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
		}
		path := c.Request.URL.Path
		if !strings.HasPrefix(path, "/api/") {
			return
		}
		c.Header("Cache-Control", "private, no-store")
		if s.Mode != Shared && !isLocal(c) {
			fail(c, 403, "local_mode_only")
			return
		}
		if c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead {
			origin := c.GetHeader("Origin")
			scheme := "http://"
			if isHTTPS(c) {
				scheme = "https://"
			}
			if strings.EqualFold(c.GetHeader("Sec-Fetch-Site"), "cross-site") ||
				(origin != "" && origin != scheme+c.Request.Host) {
				fail(c, 403, "cross_site_request")
				return
			}
		}
		switch path {
		case "/api/system/health", "/api/system/migration/status":
			return
		case "/api/system/migration/start":
			if !isLocal(c) && !s.validToken(c.GetHeader("X-TRPG-Admin-Token")) {
				fail(c, 403, "admin_required")
			}
			return
		case "/api/auth/register", "/api/auth/login", "/api/auth/import-legacy":
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1<<20)
			if !allow(c.RemoteIP()) {
				fail(c, 429, "rate_limited")
			}
			return
		}
		s.loadSession(c)
		if path == "/api/auth/status" {
			return
		}
		id := c.GetString("authUserID")
		if id == "" && path == "/api/auth/logout" {
			return
		}
		if id == "" {
			fail(c, 401, "unauthorized")
		} else if expected := c.GetHeader("X-TRPG-Expected-User"); expected != "" && expected != id {
			fail(c, 409, "session_changed")
		}
	}
}
