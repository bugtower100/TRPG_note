package auth

import "gorm.io/gorm"

const (
	Local   = "local"
	Shared  = "shared"
	ModeKey = "auth_mode"
)

type Service struct {
	DB             *gorm.DB
	Mode           string
	ModeLocked     bool
	AdminToken     string
	AndroidOffline bool
}

type User struct {
	ID                 string `json:"id"`
	Username           string `json:"username"`
	Role               string `json:"role"`
	LastActive         int64  `json:"lastActive"`
	PasswordConfigured bool   `json:"passwordConfigured"`
	CanManageBackups   bool   `json:"canManageBackups"`
}

type Profile struct {
	ID          string `json:"id"`
	Username    string `json:"username"`
	HasPassword bool   `json:"hasPassword"`
}

type Status struct {
	Mode              string    `json:"mode" enum:"local,shared"`
	NextMode          string    `json:"nextMode" enum:"local,shared"`
	CanManageMode     bool      `json:"canManageMode"`
	CanImportLegacy   bool      `json:"canImportLegacy"`
	AdminTokenEnabled bool      `json:"adminTokenEnabled"`
	Profiles          []Profile `json:"profiles" nullable:"false"`
	User              *User     `json:"user,omitempty"`
}

type LoginRequest struct {
	Username   string `json:"username"`
	Password   string `json:"password"`
	AdminToken string `json:"adminToken,omitempty"`
}

type PasswordRequest struct {
	Password string `json:"password"`
}

type ModeRequest struct {
	Mode string `json:"mode" enum:"local,shared"`
}

type LegacyUser struct {
	ID           string `json:"id"`
	Username     string `json:"username"`
	PasswordHash string `json:"passwordHash,omitempty"`
}

type LegacyImportRequest struct {
	Users      []LegacyUser `json:"users" nullable:"false"`
	AdminToken string       `json:"adminToken,omitempty"`
}

type LegacyImportResponse struct {
	Imported int `json:"imported"`
}
