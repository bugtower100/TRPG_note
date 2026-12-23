package app

import (
	"btr/internal/auth"
	"btr/internal/store"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type (
	KV                       = store.KV
	Session                  = store.Session
	V2User                   = store.V2User
	V2Campaign               = store.V2Campaign
	V2CampaignMember         = store.V2CampaignMember
	V2CampaignDocument       = store.V2CampaignDocument
	V2CampaignConfig         = store.V2CampaignConfig
	V2TeamNote               = store.V2TeamNote
	V2Share                  = store.V2Share
	V2DocumentVersion        = store.V2DocumentVersion
	V2ResourceIndex          = store.V2ResourceIndex
	AuthUser                 = auth.AuthUser
	AuthProfile              = auth.AuthProfile
	AuthStatusResponse       = auth.AuthStatusResponse
	AuthLoginRequest         = auth.AuthLoginRequest
	AuthRegisterRequest      = auth.AuthRegisterRequest
	AuthPasswordRequest      = auth.AuthPasswordRequest
	AuthLegacyImportRequest  = auth.AuthLegacyImportRequest
	AuthLegacyImportResponse = auth.AuthLegacyImportResponse
)

const (
	AuthModeLocal  = auth.AuthModeLocal
	AuthModeShared = auth.AuthModeShared
)

func NormalizeAuthMode(raw string) string { return auth.NormalizeAuthMode(raw) }

func InstallSecurityMiddleware(router *gin.Engine, db *gorm.DB, cfg Config) {
	auth.InstallSecurityMiddleware(router, db, cfg.AuthMode)
}
