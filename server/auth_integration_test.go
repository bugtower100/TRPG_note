package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"

	"btr/server/internal/auth"
	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

// Only isolated handler tests synthesize an identity. Requests to the real
// router always obtain one from a server session.
func testIdentity(c *gin.Context) {
	c.Set("authUserID", c.GetHeader("X-TRPG-User-Id"))
	c.Set("authUsername", c.GetHeader("X-TRPG-Username"))
}

const testAdminToken = "example-management-token"

type authFixture struct {
	t      *testing.T
	db     *gorm.DB
	router *gin.Engine
	local  bool
	cookie *http.Cookie
}

func newAuthFixture(t *testing.T, mode string) *authFixture {
	t.Helper()
	gin.SetMode(gin.TestMode)
	cfg := Config{DBPath: filepath.Join(t.TempDir(), "auth.db"), AuthMode: mode, AdminToken: testAdminToken}
	db := openDB(cfg)
	conn, _ := db.DB()
	t.Cleanup(func() { conn.Close() })
	manager, err := newAutomaticBackupManager(db, cfg)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := newBundleWriteTokenSigner()
	if err != nil {
		t.Fatal(err)
	}
	router := gin.New()
	registerAPIRoutes(router, db, cfg, signer, manager)
	return &authFixture{t: t, db: db, router: router, local: mode == auth.Local}
}

func (f *authFixture) call(method, path, body string, status int, headers ...string) *httptest.ResponseRecorder {
	f.t.Helper()
	req := httptest.NewRequest(method, "http://localhost:8080/api/"+path, strings.NewReader(body))
	if f.local {
		req.RemoteAddr = "127.0.0.1:45123"
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if f.cookie != nil {
		req.AddCookie(f.cookie)
	}
	for i := 0; i < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	rec := httptest.NewRecorder()
	f.router.ServeHTTP(rec, req)
	if rec.Code != status {
		f.t.Fatalf("%s %s: got %d, want %d: %.200s", method, path, rec.Code, status, rec.Body)
	}
	if cookies := rec.Result().Cookies(); len(cookies) > 0 {
		f.cookie = cookies[0]
	}
	return rec
}

func TestAuthRemoteNicknameAndOptionalPassword(t *testing.T) {
	f := newAuthFixture(t, auth.Shared)
	f.call("GET", "system/health", "", 200)
	login := f.call("POST", "auth/login", `{"username":"游侠"}`, 200)
	var player auth.User
	if err := json.Unmarshal(login.Body.Bytes(), &player); err != nil || player.ID == "" || player.PasswordConfigured || player.CanManageBackups {
		t.Fatalf("unexpected new player: %s", login.Body)
	}
	f.call("GET", "auth/me", "", 200)
	f.call("GET", "backups/automatic", "", 403)
	if _, err := createV2Campaign(f.db, player.ID, player.Username, "林中小屋", ""); err != nil {
		t.Fatal(err)
	}
	f.call("POST", "auth/logout", "", 200)
	if status := f.call("GET", "auth/status", "", 200); strings.Contains(status.Body.String(), "游侠") {
		t.Fatal("remote sign-in page must not list server profiles")
	}
	f.local = true
	if status := f.call("GET", "auth/status", "", 200); !strings.Contains(status.Body.String(), "游侠") {
		t.Fatal("local sign-in page lost profile history")
	}
	f.local = false
	f.call("POST", "auth/login", `{"username":"游侠"}`, 200)
	if list := f.call("GET", "v2/campaigns", "", 200); !strings.Contains(list.Body.String(), "林中小屋") {
		t.Fatal("nickname login lost the existing campaign")
	}
	f.call("PUT", "auth/password", `{"password":"营地密码"}`, 200)
	f.call("POST", "auth/logout", "", 200)
	f.call("POST", "auth/login", `{"username":"游侠"}`, 401)
	f.call("POST", "auth/login", `{"username":"游侠","password":"错误密码"}`, 401)
	f.call("POST", "auth/login", `{"username":"游侠","password":"营地密码"}`, 200)
	f.call("PUT", "auth/password", `{"password":""}`, 200)
	f.call("GET", "auth/me", "", 200)
	f.call("POST", "auth/logout", "", 200)
	f.call("POST", "auth/login", `{"username":"游侠"}`, 200)
	f.call("POST", "auth/login", `{"username":"牧师","password":"首次密码"}`, 200)
	f.call("POST", "auth/login", `{"username":"牧师"}`, 401)
	f.call("POST", "auth/login", `{"username":"牧师","password":"首次密码"}`, 200)
}

func TestAuthDefaultListenerAndLocalOverrides(t *testing.T) {
	defaults := Config{}
	if host, err := resolveMode(&defaults, "0.0.0.0"); err != nil || host != "0.0.0.0" || defaults.AuthMode != auth.Shared {
		t.Fatal("desktop must allow network connections by default")
	}
	explicit := Config{AuthMode: auth.Local}
	if host, err := resolveMode(&explicit, "0.0.0.0"); err != nil || host != "127.0.0.1" || explicit.AuthMode != auth.Local {
		t.Fatal("explicit local configuration must stay on loopback")
	}
	explicit = Config{AuthMode: auth.Shared}
	if host, err := resolveMode(&explicit, "127.0.0.1"); err != nil || host != "127.0.0.1" || explicit.AuthMode != auth.Local {
		t.Fatal("portable build must stay on loopback")
	}
}

func TestAuthLocalSession(t *testing.T) {
	f := newAuthFixture(t, auth.Local)
	f.call("GET", "system/health", "", 200)
	f.call("GET", "campaigns/public", "", 401, "X-TRPG-User-Id", "gm", "X-TRPG-Username", "gm")
	f.call("POST", "auth/login", `{"username":"abc"}`, 403, "Origin", "https://other.example")
	f.call("GET", "auth/status", "", 403, "X-Forwarded-For", "192.0.2.1")
	f.local = false
	f.call("GET", "auth/status", "", 403)
	f.local = true
	login := f.call("POST", "auth/login", `{"username":"本机"}`, 200)
	if !strings.Contains(login.Body.String(), "u_00671e2b") || f.cookie == nil || !f.cookie.HttpOnly ||
		!strings.Contains(login.Header().Get("Content-Security-Policy"), "https://api.github.com") {
		t.Fatal("missing legacy desktop identity, session or update permission")
	}
	f.call("GET", "auth/me", "", 200)
	f.call("GET", "v2/campaigns", "", 409, "X-TRPG-Expected-User", "other")
	f.call("POST", "auth/logout", "", 409, "X-TRPG-Expected-User", "other")
	f.call("GET", "backups/automatic", "", 200)
	f.call("GET", "storage/all", "", 404)
	f.call("PUT", "auth/password", `{"password":"正确密码"}`, 200)
	rec := f.call("GET", "auth/status", "", 200)
	var state auth.Status
	if err := json.Unmarshal(rec.Body.Bytes(), &state); err != nil || state.Mode != auth.Local || len(state.Profiles) != 1 || !state.Profiles[0].HasPassword {
		t.Fatalf("local profile: %s", rec.Body)
	}
	old := f.cookie
	f.call("POST", "auth/logout", "", 200)
	f.cookie = old
	f.call("GET", "auth/me", "", 401)
}

func TestAuthLegacyImportIsAtomicAndUsesBrowserEncoding(t *testing.T) {
	f := newAuthFixture(t, auth.Local)
	if _, err := createV2Campaign(f.db, "u_0065ae42", "小明", "旧模组", ""); err != nil {
		t.Fatal(err)
	}
	// Fixed values produced by the old JavaScript functions, including a surrogate pair.
	const users = `{"users":[{"username":"小明","passwordHash":"h_296814bf"},{"id":"old-id","username":"另一个"}]}`
	f.call("POST", "auth/import-legacy", users, 200)
	f.call("POST", "auth/import-legacy", `{"users":[{"username":"first"},{"id":"old-id","username":"冲突"}]}`, 409)
	var count int64
	if err := f.db.Model(&V2User{}).Count(&count).Error; err != nil || count != 2 {
		t.Fatalf("partial import: %d %v", count, err)
	}
	f.call("POST", "auth/login", `{"username":"小明","password":"bad"}`, 401)
	f.call("POST", "auth/login", `{"username":"小明","password":" 测试Ω🌕 "}`, 200)
	f.call("POST", "auth/import-legacy", users, 200)
	var user V2User
	if err := f.db.First(&user, "id = ?", "u_0065ae42").Error; err != nil || bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte("测试Ω🌕")) != nil {
		t.Fatalf("legacy bcrypt upgrade failed: %v", err)
	}
	rec := f.call("GET", "v2/campaigns", "", 200, "X-TRPG-User-Id", "different", "X-TRPG-Username", "different")
	if !strings.Contains(rec.Body.String(), "旧模组") {
		t.Fatalf("missing old campaign: %s", rec.Body)
	}
	f.call("POST", "auth/import-legacy", `{"users":[{"username":"长口令","passwordHash":"h_6b17decb"}]}`, 200)
	longLogin := `{"username":"长口令","password":"` + strings.Repeat("超", 25) + `🌕"}`
	f.call("POST", "auth/login", longLogin, 200)
	f.call("POST", "auth/login", longLogin, 200)
	f.call("POST", "auth/login", strings.Replace(longLogin, "🌕", "🌗", 1), 401)
}

func TestAuthAndroidKeepsOfflineOwner(t *testing.T) {
	f := newAuthFixture(t, auth.Local)
	if _, err := createV2Campaign(f.db, "android-local", "本机", "离线模组", ""); err != nil {
		t.Fatal(err)
	}
	f.router = gin.New()
	accounts := auth.Service{DB: f.db, Mode: auth.Local, AndroidOffline: true}
	f.router.Use(accounts.Middleware())
	accounts.Register(f.router.Group("/api/auth"))
	registerV2CampaignRoutes(f.router.Group("/api/v2/campaigns"), f.db, Config{}, nil)
	f.call("POST", "auth/login", `{"username":"本机"}`, 200)
	list := f.call("GET", "v2/campaigns", "", 200)
	if !strings.Contains(list.Body.String(), "离线模组") {
		t.Fatal("missing Android campaign")
	}
	f.call("POST", "auth/login", `{"username":"其他"}`, 400)
	f.call("PUT", "auth/password", `{"password":"avoid-lockout"}`, 403)
}

func TestAuthSharedMigrationAndAdminPermissions(t *testing.T) {
	f := newAuthFixture(t, auth.Shared)
	if _, err := createV2Campaign(f.db, "u_0065ae42", "小明", "旧模组", ""); err != nil {
		t.Fatal(err)
	}
	f.call("POST", "system/migration/start", "", 403)
	f.call("GET", "v2/campaigns", "", 401, "X-TRPG-User-Id", "u_0065ae42", "X-TRPG-Username", "gm")
	f.call("POST", "auth/import-legacy", `{"users":[{"username":"小明"}]}`, 403)
	f.call("POST", "auth/import-legacy", `{"users":[{"username":"小明"}],"adminToken":"incorrect"}`, 403)
	f.call("POST", "auth/register", `{"username":"小明","password":"newpass"}`, 409)
	f.call("POST", "auth/login", `{"username":"小明"}`, 409)
	f.call("POST", "auth/register", `{"username":"普通玩家","password":"newpass"}`, 200)
	f.call("POST", "auth/register", `{"username":"普通玩家","password":"newpass"}`, 409)
	f.call("POST", "auth/login", `{"username":"普通玩家","password":"newpass","adminToken":"incorrect"}`, 403)
	f.call("GET", "backups/automatic", "", 403)
	f.call("PUT", "backups/automatic/settings", `{}`, 403)
	f.call("POST", "backups/automatic/run", "", 403)
	f.call("POST", "auth/import-legacy", `{"users":[{"username":"小明"}],"adminToken":"`+testAdminToken+`"}`, 200)
	f.call("POST", "auth/login", `{"username":"小明","adminToken":"`+testAdminToken+`"}`, 200)
	f.call("GET", "backups/automatic", "", 200)
	admin := f.cookie
	f.call("POST", "auth/login", `{"username":"小明"}`, 200)
	f.call("GET", "backups/automatic", "", 403)
	f.call("PUT", "auth/password", `{"password":"changed"}`, 200)
	f.cookie = admin
	f.call("GET", "auth/me", "", 401)
	if _, err := createV2Campaign(f.db, "u_0ce08dbb", "主持人", "找回模组", ""); err != nil {
		t.Fatal(err)
	}
	f.call("POST", "auth/register", `{"username":"主持人","password":"recovered","adminToken":"`+testAdminToken+`"}`, 200)
	list := f.call("GET", "v2/campaigns", "", 200)
	if !strings.Contains(list.Body.String(), "找回模组") {
		t.Fatal("trusted registration did not recover the old campaign")
	}
}

func TestAuthRateLimit(t *testing.T) {
	f := newAuthFixture(t, auth.Shared)
	for i := 0; i < 20; i++ {
		f.call("POST", "auth/login", `{"username":""}`, 400)
	}
	f.call("POST", "auth/login", `{"username":""}`, 429)
}

func TestCampaignPasswordCompatibility(t *testing.T) {
	f := newAuthFixture(t, auth.Local)
	f.call("POST", "auth/login", `{"username":"小明"}`, 200)
	campaign, err := createV2Campaign(f.db, "u_0065ae42", "小明", "公开模组", "")
	if err != nil {
		t.Fatal(err)
	}
	path := "campaigns/" + campaign.Summary.ID + "/config"
	f.call("PUT", path, `{"visibility":"public","joinPassword":"冒险开始"}`, 200)
	var cfg CampaignConfigDoc
	if ok, _, err := kvLoadJSON(f.db, campaignConfigKey(campaign.Summary.ID), &cfg); err != nil || !ok || !strings.HasPrefix(cfg.JoinPasswordHash, "bcrypt:") {
		t.Fatal("new join password not stored with bcrypt")
	}
	f.call("POST", "auth/login", `{"username":"玩家"}`, 200)
	f.call("GET", path, "", 200, "X-TRPG-Campaign-Password-Encoded", url.PathEscape("冒险开始"))
	changed, err := bcrypt.GenerateFromPassword([]byte("新密码"), bcrypt.MinCost)
	if err != nil || !verifyCampaignSecret("冒险开始", cfg.JoinPasswordHash) || verifyCampaignSecret("错误", cfg.JoinPasswordHash) || verifyCampaignSecret("冒险开始", "bcrypt:"+string(changed)) {
		t.Fatal("cached password must match the current stored value")
	}
	legacy := fmt.Sprintf("%x", sha256.Sum256([]byte("previous")))
	if !verifyCampaignSecret("previous", legacy) || verifyCampaignSecret("incorrect", legacy) {
		t.Fatal("legacy join password incompatible")
	}
}
