package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
	"unicode/utf16"

	"btr/server/internal/store"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

func publicUser(u store.V2User, admin bool) *User {
	return &User{ID: u.ID, Username: u.Username, Role: "GM", LastActive: time.Now().UnixMilli(), PasswordConfigured: u.PasswordHash != "", CanManageBackups: admin}
}

// The browser's old charCodeAt loop operated on UTF-16 code units.
func legacyID(username string) string {
	var hash uint32 = 5381
	for _, unit := range utf16.Encode([]rune(strings.ToLower(username))) {
		hash = hash*33 + uint32(unit)
	}
	return fmt.Sprintf("u_%08x", hash)
}

func legacyPassword(password string) string {
	var hash uint32 = 2166136261
	for _, unit := range utf16.Encode([]rune(password)) {
		hash = (hash ^ uint32(unit)) * 16777619
	}
	return fmt.Sprintf("h_%08x", hash)
}

func newPassword(c *gin.Context, password string) (string, bool) {
	if len([]rune(password)) < 4 || len(password) > 72 {
		fail(c, 400, "weak_password")
		return "", false
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		fail(c, 500, "password_hash_failed")
		return "", false
	}
	return string(hash), true
}

func (s Service) signIn(c *gin.Context, register bool) {
	var req LoginRequest
	if c.ShouldBindJSON(&req) != nil {
		fail(c, 400, "invalid_payload")
		return
	}
	username, password := strings.TrimSpace(req.Username), strings.TrimSpace(req.Password)
	if s.AndroidOffline && username != "本机" {
		fail(c, 400, "invalid_username")
		return
	}
	if username == "" || len([]rune(username)) > 50 {
		fail(c, 400, "invalid_username")
		return
	}
	admin := s.validToken(req.AdminToken)
	if req.AdminToken != "" && !admin {
		fail(c, 403, "invalid_admin_token")
		return
	}
	var user store.V2User
	err := s.DB.Where("username = ?", username).Take(&user).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		fail(c, 500, "database_error")
		return
	}
	if register {
		if s.Mode != Shared {
			fail(c, 403, "shared_mode_only")
			return
		}
		if err == nil {
			fail(c, 409, "username_exists")
			return
		}
		// The original browser may have been lost. Only a trusted operator can
		// reclaim its existing membership by registering the old username.
		id := legacyID(username)
		var count int64
		if err := s.DB.Model(&store.V2CampaignMember{}).Where("user_id = ?", id).Count(&count).Error; err != nil {
			fail(c, 500, "database_error")
			return
		}
		if count == 0 {
			id = uuid.NewString()
		} else if !admin && !isLocal(c) {
			fail(c, 409, "legacy_conflict")
			return
		}
		hash, ok := newPassword(c, password)
		if !ok {
			return
		}
		user = store.V2User{ID: id, Username: username, PasswordHash: hash}
		if err := s.DB.Create(&user).Error; err != nil {
			fail(c, 409, "username_exists")
			return
		}
	} else if err != nil {
		if s.Mode != Local {
			fail(c, 401, "invalid_credentials")
			return
		}
		id := legacyID(username)
		if s.AndroidOffline {
			id = "android-local"
		}
		user = store.V2User{ID: id, Username: username}
		if err := s.DB.Create(&user).Error; err != nil {
			fail(c, 409, "legacy_conflict")
			return
		}
	} else if !s.verify(c, &user, password, admin || isLocal(c)) {
		return
	}
	s.startSession(c, user, admin)
}

func (s Service) verify(c *gin.Context, user *store.V2User, password string, trusted bool) bool {
	stored := user.PasswordHash
	var hash string
	switch {
	case stored == "":
		if s.Mode == Local {
			return true
		}
		if !trusted || password == "" {
			fail(c, 403, "password_required")
			return false
		}
		var ok bool
		hash, ok = newPassword(c, password)
		if !ok {
			return false
		}
	case strings.HasPrefix(stored, "h_"):
		if password == "" || !hmac.Equal([]byte(stored), []byte(legacyPassword(password))) {
			fail(c, 401, "invalid_credentials")
			return false
		}
		// Older clients had no byte limit. Keep long Unicode passwords usable
		// without silently truncating them at bcrypt's 72-byte limit.
		input := []byte(password)
		if len(input) > 72 {
			hash = "long:"
			sum := sha256.Sum256(input)
			input = sum[:]
		}
		upgraded, err := bcrypt.GenerateFromPassword(input, bcrypt.DefaultCost)
		if err != nil {
			fail(c, 400, "weak_password")
			return false
		}
		hash += string(upgraded)
	default:
		input := []byte(password)
		if raw, ok := strings.CutPrefix(stored, "long:"); ok {
			sum := sha256.Sum256(input)
			input, stored = sum[:], raw
		}
		if len(input) > 72 || bcrypt.CompareHashAndPassword([]byte(stored), input) != nil {
			fail(c, 401, "invalid_credentials")
			return false
		}
		return true
	}
	result := s.DB.Model(user).Where("password_hash = ?", stored).Update("password_hash", hash)
	if result.Error != nil || result.RowsAffected != 1 {
		fail(c, 409, "session_changed")
		return false
	}
	return true
}

func (s Service) password(c *gin.Context) {
	if s.AndroidOffline {
		fail(c, 403, "forbidden")
		return
	}
	var req PasswordRequest
	if c.ShouldBindJSON(&req) != nil {
		fail(c, 400, "invalid_payload")
		return
	}
	password := strings.TrimSpace(req.Password)
	var hash string
	if password != "" || s.Mode == Shared {
		var ok bool
		hash, ok = newPassword(c, password)
		if !ok {
			return
		}
	}
	id := c.GetString("authUserID")
	token, _ := c.Cookie(sessionCookie)
	err := s.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&store.V2User{}).Where("id = ?", id).Update("password_hash", hash).Error; err != nil {
			return err
		}
		return tx.Where("user_id = ? AND token_hash <> ?", id, cookieHash(token)).Delete(&store.Session{}).Error
	})
	if err != nil {
		fail(c, 500, "database_error")
		return
	}
	user := c.MustGet("authUser").(*User)
	user.PasswordConfigured = hash != ""
	c.JSON(200, user)
}

var legacyHash = regexp.MustCompile(`^h_[0-9a-f]{8}$`)
var errLegacyConflict = errors.New("legacy_conflict")
var errLegacyInvalid = errors.New("invalid_legacy_user")

func (s Service) importLegacy(c *gin.Context) {
	if s.AndroidOffline {
		fail(c, 403, "forbidden")
		return
	}
	var req LegacyImportRequest
	if c.ShouldBindJSON(&req) != nil || len(req.Users) == 0 {
		fail(c, 400, "invalid_payload")
		return
	}
	if !isLocal(c) && !s.validToken(req.AdminToken) {
		if req.AdminToken != "" {
			fail(c, 403, "invalid_admin_token")
		} else {
			fail(c, 403, "local_mode_only")
		}
		return
	}
	err := s.DB.Transaction(func(tx *gorm.DB) error {
		for _, item := range req.Users {
			id, username := strings.TrimSpace(item.ID), strings.TrimSpace(item.Username)
			if username == "" || len([]rune(username)) > 50 || len(id) > 191 || (item.PasswordHash != "" && !legacyHash.MatchString(item.PasswordHash)) {
				return errLegacyInvalid
			}
			if id == "" {
				id = legacyID(username)
			}
			var existing store.V2User
			err := tx.Where("id = ? OR username = ?", id, username).Take(&existing).Error
			if err == nil {
				if existing.ID != id || existing.Username != username {
					return errLegacyConflict
				}
				continue
			}
			if !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
			if err := tx.Create(&store.V2User{ID: id, Username: username, PasswordHash: item.PasswordHash}).Error; err != nil {
				return err
			}
		}
		return nil
	})
	switch err {
	case nil:
		c.JSON(200, LegacyImportResponse{Imported: len(req.Users)})
	case errLegacyConflict:
		fail(c, 409, err.Error())
	case errLegacyInvalid:
		fail(c, 400, err.Error())
	default:
		fail(c, 500, "database_error")
	}
}
