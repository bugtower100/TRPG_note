package auth

import (
	"time"

	"btr/server/internal/store"
	"github.com/gin-gonic/gin"
)

func (s Service) Register(group *gin.RouterGroup) {
	group.GET("/status", s.status)
	group.GET("/me", func(c *gin.Context) { c.JSON(200, c.MustGet("authUser")) })
	group.POST("/login", func(c *gin.Context) { s.signIn(c, false) })
	group.POST("/register", func(c *gin.Context) { s.signIn(c, true) })
	group.POST("/logout", func(c *gin.Context) {
		if token, err := c.Cookie(sessionCookie); err == nil && token != "" {
			if err := s.DB.Delete(&store.Session{}, "token_hash = ?", cookieHash(token)).Error; err != nil {
				fail(c, 500, "database_error")
				return
			}
		}
		setCookie(c, "", -1)
		c.JSON(200, gin.H{"ok": true})
	})
	group.PUT("/password", s.password)
	group.PUT("/mode", s.changeMode)
	group.POST("/import-legacy", s.importLegacy)
}

func (s Service) status(c *gin.Context) {
	current, _ := c.Get("authUser")
	user, _ := current.(*User)
	local := isLocal(c)
	response := Status{
		Mode: s.Mode, NextMode: s.Mode, User: user, Profiles: []Profile{},
		CanManageMode:   local && !s.ModeLocked && user != nil,
		CanImportLegacy: local && !s.AndroidOffline, AdminTokenEnabled: s.Mode == Shared && len(s.AdminToken) >= 16,
	}
	if response.CanManageMode {
		var meta store.AppMeta
		if err := s.DB.Where("key = ?", ModeKey).Find(&meta).Error; err != nil {
			fail(c, 500, "database_error")
			return
		}
		if meta.Value != "" {
			response.NextMode = meta.Value
		}
	}
	if s.Mode == Local {
		if err := s.DB.Model(&store.V2User{}).Select("id, username, password_hash <> '' AS has_password").
			Order("updated_at DESC").Scan(&response.Profiles).Error; err != nil {
			fail(c, 500, "database_error")
			return
		}
	}
	c.JSON(200, response)
}

func (s Service) changeMode(c *gin.Context) {
	if !isLocal(c) || s.ModeLocked {
		fail(c, 403, "local_mode_only")
		return
	}
	var req ModeRequest
	if c.ShouldBindJSON(&req) != nil || (req.Mode != Local && req.Mode != Shared) {
		fail(c, 400, "invalid_payload")
		return
	}
	if req.Mode == Shared && !c.MustGet("authUser").(*User).PasswordConfigured {
		fail(c, 403, "password_required")
		return
	}
	if err := s.DB.Save(&store.AppMeta{Key: ModeKey, Value: req.Mode, UpdatedAt: time.Now()}).Error; err != nil {
		fail(c, 500, "database_error")
		return
	}
	s.status(c)
}
