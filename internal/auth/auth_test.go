package auth

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"btr/internal/store"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

type testGroup struct {
	router *gin.Engine
	prefix string
}

func (g testGroup) handle(method, rel string, h gin.HandlerFunc) {
	g.router.Handle(method, g.prefix+rel, h)
}
func (g testGroup) GET(rel string, h gin.HandlerFunc)    { g.handle("GET", rel, h) }
func (g testGroup) POST(rel string, h gin.HandlerFunc)   { g.handle("POST", rel, h) }
func (g testGroup) PUT(rel string, h gin.HandlerFunc)    { g.handle("PUT", rel, h) }
func (g testGroup) DELETE(rel string, h gin.HandlerFunc) { g.handle("DELETE", rel, h) }

func openAuthTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "auth.db")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := db.DB()
	t.Cleanup(func() { sqlDB.Close() })
	if err := db.AutoMigrate(&store.V2User{}, &store.Session{}); err != nil {
		t.Fatal(err)
	}
	return db
}

func authTestServer(t *testing.T, mode string) (*gin.Engine, string) {
	t.Helper()
	mode = NormalizeAuthMode(mode)
	db := openAuthTestDB(t)
	router := gin.New()
	InstallSecurityMiddleware(router, db, mode)
	RegisterAuthRoutes(testGroup{router: router, prefix: "/api/auth"}, db, mode)
	router.GET("/api/campaigns/public", func(c *gin.Context) { c.JSON(200, []any{}) })
	return router, mode
}

func authRequest(t *testing.T, router *gin.Engine, method, path, body string, cookie *http.Cookie, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, bytes.NewBufferString(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if cookie != nil {
		req.AddCookie(cookie)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func TestLocalModePasswordlessProfilesAndSession(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router, _ := authTestServer(t, AuthModeLocal)

	rec := authRequest(t, router, "GET", "/api/auth/status", "", nil, nil)
	var status AuthStatusResponse
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &status) != nil || status.Mode != AuthModeLocal {
		t.Fatalf("status failed: %d %s", rec.Code, rec.Body.String())
	}

	rec = authRequest(t, router, "POST", "/api/auth/login", `{"username":"本机","password":""}`, nil, nil)
	if rec.Code != 200 {
		t.Fatalf("local login failed: %d %s", rec.Code, rec.Body.String())
	}
	var user AuthUser
	if json.Unmarshal(rec.Body.Bytes(), &user) != nil || user.ID != "android-local" || user.Username != "本机" {
		t.Fatalf("unexpected user: %s", rec.Body.String())
	}
	cookies := rec.Result().Cookies()
	if len(cookies) == 0 || cookies[0].Name != SessionCookie || !cookies[0].HttpOnly {
		t.Fatalf("missing session cookie: %v", cookies)
	}
	if !strings.Contains(rec.Header().Get("Content-Security-Policy"), "default-src 'self'") {
		t.Fatalf("missing security headers")
	}

	rec = authRequest(t, router, "GET", "/api/auth/me", "", cookies[0], nil)
	if rec.Code != 200 {
		t.Fatalf("me failed: %d %s", rec.Code, rec.Body.String())
	}
	rec = authRequest(t, router, "GET", "/api/campaigns/public", "", nil, nil)
	if rec.Code != 401 {
		t.Fatalf("expected 401 without session, got %d %s", rec.Code, rec.Body.String())
	}
	rec = authRequest(t, router, "GET", "/api/campaigns/public", "", cookies[0], nil)
	if rec.Code != 200 {
		t.Fatalf("expected 200 with session, got %d %s", rec.Code, rec.Body.String())
	}
	rec = authRequest(t, router, "GET", "/api/auth/status", "", nil, nil)
	if json.Unmarshal(rec.Body.Bytes(), &status) != nil || len(status.Profiles) != 1 || status.Profiles[0].Username != "本机" {
		t.Fatalf("profile list not updated: %s", rec.Body.String())
	}
}

func TestSharedModeOpenRegistrationAndPasswordChecks(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router, _ := authTestServer(t, AuthModeShared)

	rec := authRequest(t, router, "POST", "/api/auth/register", `{"username":"alice","password":"secret"}`, nil, nil)
	if rec.Code != 200 {
		t.Fatalf("register failed: %d %s", rec.Code, rec.Body.String())
	}
	rec = authRequest(t, router, "POST", "/api/auth/register", `{"username":"alice","password":"secret"}`, nil, nil)
	if rec.Code != 409 {
		t.Fatalf("expected duplicate username 409, got %d", rec.Code)
	}
	rec = authRequest(t, router, "POST", "/api/auth/login", `{"username":"alice","password":"wrong"}`, nil, nil)
	if rec.Code != 401 {
		t.Fatalf("expected invalid credentials 401, got %d", rec.Code)
	}
	rec = authRequest(t, router, "POST", "/api/auth/login", `{"username":"alice","password":"secret"}`, nil, nil)
	if rec.Code != 200 {
		t.Fatalf("login failed: %d %s", rec.Code, rec.Body.String())
	}
	cookie := rec.Result().Cookies()[0]
	rec = authRequest(t, router, "POST", "/api/auth/register", `{"username":"bob","password":"secret"}`, nil, map[string]string{"Origin": "http://evil.example"})
	if rec.Code != 403 {
		t.Fatalf("expected cross-site rejection 403, got %d", rec.Code)
	}
	rec = authRequest(t, router, "PUT", "/api/auth/password", `{"password":"newpass"}`, cookie, nil)
	if rec.Code != 200 {
		t.Fatalf("password update failed: %d %s", rec.Code, rec.Body.String())
	}
	rec = authRequest(t, router, "POST", "/api/auth/login", `{"username":"alice","password":"secret"}`, nil, nil)
	if rec.Code != 401 {
		t.Fatalf("old password should fail, got %d", rec.Code)
	}
	rec = authRequest(t, router, "POST", "/api/auth/login", `{"username":"alice","password":"newpass"}`, nil, nil)
	if rec.Code != 200 {
		t.Fatalf("new password should work, got %d", rec.Code)
	}
}

func TestLegacyUserImportUpgradesPasswordHash(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router, _ := authTestServer(t, AuthModeLocal)
	body, _ := json.Marshal(AuthLegacyImportRequest{Users: []LegacyUserImport{
		{ID: "u_legacy", Username: "legacy", PasswordHash: fnvPasswordHash("secret")},
	}})
	rec := authRequest(t, router, "POST", "/api/auth/import-legacy", string(body), nil, nil)
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"imported":1`) {
		t.Fatalf("import failed: %d %s", rec.Code, rec.Body.String())
	}
	rec = authRequest(t, router, "POST", "/api/auth/login", `{"username":"legacy","password":"secret"}`, nil, nil)
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"id":"u_legacy"`) {
		t.Fatalf("legacy login failed: %d %s", rec.Code, rec.Body.String())
	}
}

func TestLoginRateLimit(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router, _ := authTestServer(t, AuthModeLocal)
	last := 0
	for i := 0; i < 21; i++ {
		last = authRequest(t, router, "POST", "/api/auth/login", `{"username":"本机","password":""}`, nil, nil).Code
	}
	if last != http.StatusTooManyRequests {
		t.Fatalf("expected rate limit 429, got %d", last)
	}
}
