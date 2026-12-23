package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"

	"btr/internal/store"
)

type V2User = store.V2User
type Session = store.Session

const (
	AuthModeLocal  = "local"
	AuthModeShared = "shared"
	SessionCookie  = "trpg_session"
	sessionTTL     = 30 * 24 * time.Hour
)

type AuthUser struct {
	ID                 string `json:"id"`
	Username           string `json:"username"`
	Role               string `json:"role"`
	LastActive         int64  `json:"lastActive"`
	PasswordConfigured bool   `json:"passwordConfigured"`
}

type AuthProfile struct {
	ID          string `json:"id"`
	Username    string `json:"username"`
	HasPassword bool   `json:"hasPassword"`
}

type AuthStatusResponse struct {
	Mode     string        `json:"mode"`
	Profiles []AuthProfile `json:"profiles"`
	User     *AuthUser     `json:"user,omitempty"`
}

type AuthLoginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type AuthRegisterRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type AuthPasswordRequest struct {
	Password string `json:"password"`
}

type LegacyUserImport struct {
	ID           string `json:"id"`
	Username     string `json:"username"`
	PasswordHash string `json:"passwordHash,omitempty"`
}

type AuthLegacyImportRequest struct {
	Users []LegacyUserImport `json:"users"`
}

type AuthLegacyImportResponse struct {
	Imported int `json:"imported"`
}

func NormalizeAuthMode(raw string) string {
	if strings.EqualFold(strings.TrimSpace(raw), AuthModeShared) {
		return AuthModeShared
	}
	return AuthModeLocal
}

// legacyLocalUserID mirrors the djb2 username hash used by the old frontend so
// existing local data keeps its owner/member IDs after account migration.
func legacyLocalUserID(username string) string {
	s := strings.ToLower(strings.TrimSpace(username))
	if s == "本机" {
		return "android-local"
	}
	var hash uint32 = 5381
	for i := 0; i < len(s); i++ {
		hash = (hash << 5) + hash + uint32(s[i])
	}
	return fmt.Sprintf("u_%08x", hash)
}

func hashPassword(password string) (string, error) {
	hashed, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return "", err
	}
	return string(hashed), nil
}

func fnvPasswordHash(password string) string {
	var hash uint32 = 2166136261
	for _, b := range []byte(password) {
		hash ^= uint32(b)
		hash *= 16777619
	}
	return fmt.Sprintf("h_%08x", hash)
}

func verifyUserPasswordHash(user *V2User, password string) (bool, bool) {
	stored := strings.TrimSpace(user.PasswordHash)
	if stored == "" {
		return true, false
	}
	if strings.HasPrefix(stored, "legacy:") {
		expected := strings.TrimPrefix(stored, "legacy:")
		return hmac.Equal([]byte(expected), []byte(fnvPasswordHash(password))), true
	}
	if strings.HasPrefix(stored, "$2") {
		return bcrypt.CompareHashAndPassword([]byte(stored), []byte(password)) == nil, false
	}
	// Compatibility with old plain test values.
	return hmac.Equal([]byte(stored), []byte(password)), false
}

func UserFromModel(user V2User) AuthUser {
	return AuthUser{
		ID: user.ID, Username: user.Username, Role: "GM",
		LastActive: time.Now().UnixMilli(), PasswordConfigured: strings.TrimSpace(user.PasswordHash) != "",
	}
}

func setSessionCookie(c *gin.Context, token string, maxAge int) {
	secure := c.Request.TLS != nil || strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https")
	cookie := &http.Cookie{
		Name: SessionCookie, Value: token, Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode,
		Secure: secure, MaxAge: maxAge,
	}
	http.SetCookie(c.Writer, cookie)
}

func createSession(db *gorm.DB, userID string) (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	token := hex.EncodeToString(raw)
	sum := sha256.Sum256([]byte(token))
	now := time.Now()
	session := Session{
		TokenHash: hex.EncodeToString(sum[:]), UserID: userID,
		ExpiresAt: now.Add(sessionTTL).UnixMilli(), CreatedAt: now.UnixMilli(), LastSeenAt: now.UnixMilli(),
	}
	if err := db.Save(&session).Error; err != nil {
		return "", err
	}
	return token, nil
}

func sessionUserFromRequest(db *gorm.DB, c *gin.Context) (V2User, bool) {
	if db == nil {
		return V2User{}, false
	}
	cookie, err := c.Cookie(SessionCookie)
	if err != nil || strings.TrimSpace(cookie) == "" {
		return V2User{}, false
	}
	sum := sha256.Sum256([]byte(cookie))
	tokenHash := hex.EncodeToString(sum[:])
	var session Session
	if err := db.First(&session, "token_hash = ?", tokenHash).Error; err != nil {
		return V2User{}, false
	}
	if session.ExpiresAt <= time.Now().UnixMilli() {
		db.Delete(&Session{}, "token_hash = ?", tokenHash)
		return V2User{}, false
	}
	var user V2User
	if err := db.First(&user, "id = ?", session.UserID).Error; err != nil {
		return V2User{}, false
	}
	return user, true
}

func currentAuthUser(db *gorm.DB, c *gin.Context) (V2User, bool) {
	userID := strings.TrimSpace(c.GetString("authUserID"))
	if userID == "" || db == nil {
		return V2User{}, false
	}
	var user V2User
	if err := db.First(&user, "id = ?", userID).Error; err != nil {
		return V2User{}, false
	}
	return user, true
}

type rateLimiter struct {
	mu      sync.Mutex
	entries map[string][]time.Time
}

func (l *rateLimiter) allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.entries == nil {
		l.entries = map[string][]time.Time{}
	}
	cutoff := time.Now().Add(-time.Minute)
	items := l.entries[key]
	kept := items[:0]
	for _, item := range items {
		if item.After(cutoff) {
			kept = append(kept, item)
		}
	}
	if len(kept) >= 20 {
		l.entries[key] = kept
		return false
	}
	l.entries[key] = append(kept, time.Now())
	return true
}

func isPublicAPIPath(path string) bool {
	if strings.HasPrefix(path, "/api/auth/") {
		return true
	}
	switch path {
	case "/api/system/health", "/api/system/migration/status", "/api/system/migration/start":
		return true
	}
	return false
}

func isSameOriginRequest(c *gin.Context) bool {
	if strings.EqualFold(c.GetHeader("Sec-Fetch-Site"), "cross-site") {
		return false
	}
	origin := strings.TrimSpace(c.GetHeader("Origin"))
	if origin == "" {
		return true
	}
	expectedHTTP := "http://" + c.Request.Host
	expectedHTTPS := "https://" + c.Request.Host
	return origin == expectedHTTP || origin == expectedHTTPS
}

func InstallSecurityMiddleware(router *gin.Engine, db *gorm.DB, authMode string) {
	cfg := struct{ AuthMode string }{AuthMode: authMode}
	limiter := &rateLimiter{}
	router.Use(func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("X-Frame-Options", "DENY")
		c.Header("Referrer-Policy", "same-origin")
		c.Header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		c.Header("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; font-src 'self' data: https://fonts.gstatic.com; worker-src 'self' blob:; connect-src 'self' blob: data:; media-src 'self' blob:; frame-ancestors 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'")

		path := c.Request.URL.Path
		method := c.Request.Method
		if strings.HasPrefix(path, "/api/") {
			if method != http.MethodGet && method != http.MethodHead && method != http.MethodOptions && !isSameOriginRequest(c) {
				c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "cross_site_request"})
				return
			}
			if (path == "/api/auth/login" || path == "/api/auth/register") && method == http.MethodPost {
				if !limiter.allow(c.ClientIP() + ":" + path) {
					c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{"error": "rate_limited"})
					return
				}
			}
			authenticated := false
			if user, ok := sessionUserFromRequest(db, c); ok {
				c.Set("authUserID", user.ID)
				c.Set("authUsername", user.Username)
				authenticated = true
			}
			if !isPublicAPIPath(path) {
				if authenticated || (cfg.AuthMode == AuthModeLocal && strings.TrimSpace(c.GetHeader("X-TRPG-User-Id")) != "") {
					// Local loopback mode keeps one-release compatibility with legacy identity headers.
				} else {
					c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
					return
				}
			}
		}
		c.Next()
	})
}

type RouteGroup interface {
	GET(rel string, h gin.HandlerFunc)
	POST(rel string, h gin.HandlerFunc)
	PUT(rel string, h gin.HandlerFunc)
}

func RegisterAuthRoutes(group RouteGroup, db *gorm.DB, authMode string) {
	cfg := struct{ AuthMode string }{AuthMode: authMode}
	group.GET("/status", func(c *gin.Context) {
		response := AuthStatusResponse{Mode: cfg.AuthMode}
		if cfg.AuthMode == AuthModeLocal && db != nil {
			var users []V2User
			db.Order("updated_at desc").Limit(50).Find(&users)
			for _, user := range users {
				response.Profiles = append(response.Profiles, AuthProfile{
					ID: user.ID, Username: user.Username, HasPassword: strings.TrimSpace(user.PasswordHash) != "",
				})
			}
		}
		if user, ok := sessionUserFromRequest(db, c); ok {
			authUser := UserFromModel(user)
			response.User = &authUser
		}
		c.JSON(200, response)
	})

	group.GET("/me", func(c *gin.Context) {
		user, ok := currentAuthUser(db, c)
		if !ok {
			c.JSON(401, gin.H{"error": "unauthorized"})
			return
		}
		c.JSON(200, UserFromModel(user))
	})

	group.POST("/login", func(c *gin.Context) {
		var req AuthLoginRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		username := strings.TrimSpace(req.Username)
		if username == "" || len([]rune(username)) > 50 {
			c.JSON(400, gin.H{"error": "invalid_username"})
			return
		}
		if cfg.AuthMode == AuthModeLocal {
			// Local portable mode: selecting or entering a local profile is passwordless.
			var user V2User
			err := db.Where("username = ?", username).First(&user).Error
			if err == gorm.ErrRecordNotFound {
				user = V2User{ID: legacyLocalUserID(username), Username: username}
				if err := db.Save(&user).Error; err != nil {
					c.JSON(500, gin.H{"error": "database_error"})
					return
				}
			} else if err != nil {
				c.JSON(500, gin.H{"error": "database_error"})
				return
			}
			if !strings.EqualFold(username, "本机") {
				ok, _ := verifyUserPasswordHash(&user, req.Password)
				if !ok {
					c.JSON(401, gin.H{"error": "invalid_credentials"})
					return
				}
			}
			token, err := createSession(db, user.ID)
			if err != nil {
				c.JSON(500, gin.H{"error": "session_failed"})
				return
			}
			setSessionCookie(c, token, int(sessionTTL/time.Second))
			c.JSON(200, UserFromModel(user))
			return
		}
		var user V2User
		if err := db.Where("username = ?", username).First(&user).Error; err != nil {
			c.JSON(401, gin.H{"error": "invalid_credentials"})
			return
		}
		ok, legacy := verifyUserPasswordHash(&user, req.Password)
		if !ok {
			c.JSON(401, gin.H{"error": "invalid_credentials"})
			return
		}
		if legacy && req.Password != "" {
			if hashed, err := hashPassword(req.Password); err == nil {
				user.PasswordHash = hashed
				db.Save(&user)
			}
		}
		token, err := createSession(db, user.ID)
		if err != nil {
			c.JSON(500, gin.H{"error": "session_failed"})
			return
		}
		setSessionCookie(c, token, int(sessionTTL/time.Second))
		c.JSON(200, UserFromModel(user))
	})

	group.POST("/register", func(c *gin.Context) {
		var req AuthRegisterRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		username := strings.TrimSpace(req.Username)
		if username == "" || len([]rune(username)) > 50 {
			c.JSON(400, gin.H{"error": "invalid_username"})
			return
		}
		if len([]rune(req.Password)) < 4 {
			c.JSON(400, gin.H{"error": "weak_password"})
			return
		}
		var existing V2User
		if err := db.Where("username = ?", username).First(&existing).Error; err == nil {
			c.JSON(409, gin.H{"error": "username_exists"})
			return
		} else if err != gorm.ErrRecordNotFound {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		hashed, err := hashPassword(req.Password)
		if err != nil {
			c.JSON(500, gin.H{"error": "password_hash_failed"})
			return
		}
		id := legacyLocalUserID(username)
		var conflict V2User
		if err := db.First(&conflict, "id = ?", id).Error; err == nil {
			raw := make([]byte, 4)
			_, _ = rand.Read(raw)
			id = id + "-" + hex.EncodeToString(raw)
		}
		user := V2User{ID: id, Username: username, PasswordHash: hashed}
		if err := db.Save(&user).Error; err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		token, err := createSession(db, user.ID)
		if err != nil {
			c.JSON(500, gin.H{"error": "session_failed"})
			return
		}
		setSessionCookie(c, token, int(sessionTTL/time.Second))
		c.JSON(200, UserFromModel(user))
	})

	group.POST("/logout", func(c *gin.Context) {
		if cookie, err := c.Cookie(SessionCookie); err == nil && cookie != "" {
			sum := sha256.Sum256([]byte(cookie))
			db.Delete(&Session{}, "token_hash = ?", hex.EncodeToString(sum[:]))
		}
		setSessionCookie(c, "", -1)
		c.JSON(200, gin.H{"ok": true})
	})

	group.PUT("/password", func(c *gin.Context) {
		user, ok := currentAuthUser(db, c)
		if !ok {
			c.JSON(401, gin.H{"error": "unauthorized"})
			return
		}
		var req AuthPasswordRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		password := strings.TrimSpace(req.Password)
		if password == "" {
			if cfg.AuthMode != AuthModeLocal {
				c.JSON(400, gin.H{"error": "weak_password"})
				return
			}
			user.PasswordHash = ""
		} else {
			if len([]rune(password)) < 4 {
				c.JSON(400, gin.H{"error": "weak_password"})
				return
			}
			hashed, err := hashPassword(password)
			if err != nil {
				c.JSON(500, gin.H{"error": "password_hash_failed"})
				return
			}
			user.PasswordHash = hashed
		}
		if err := db.Save(&user).Error; err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, UserFromModel(user))
	})

	group.POST("/import-legacy", func(c *gin.Context) {
		var userCount int64
		if db != nil {
			db.Model(&V2User{}).Count(&userCount)
		}
		if cfg.AuthMode != AuthModeLocal && userCount > 0 {
			c.JSON(403, gin.H{"error": "local_mode_only"})
			return
		}
		var req AuthLegacyImportRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		imported := 0
		for _, item := range req.Users {
			username := strings.TrimSpace(item.Username)
			if username == "" {
				continue
			}
			var existing V2User
			if err := db.Where("username = ?", username).First(&existing).Error; err == nil {
				continue
			}
			id := strings.TrimSpace(item.ID)
			if id == "" {
				id = legacyLocalUserID(username)
			}
			var conflict V2User
			if err := db.First(&conflict, "id = ?", id).Error; err == nil {
				id = legacyLocalUserID(username)
			}
			passwordHash := strings.TrimSpace(item.PasswordHash)
			if strings.HasPrefix(passwordHash, "h_") {
				passwordHash = "legacy:" + passwordHash
			}
			user := V2User{ID: id, Username: username, PasswordHash: passwordHash}
			if err := db.Save(&user).Error; err == nil {
				imported++
			}
		}
		c.JSON(200, AuthLegacyImportResponse{Imported: imported})
	})
}
