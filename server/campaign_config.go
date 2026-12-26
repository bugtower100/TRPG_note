package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

type CampaignMember struct {
	UserID       string `json:"userId"`
	Username     string `json:"username"`
	Role         string `json:"role"`
	JoinedAt     int64  `json:"joinedAt"`
	LastActiveAt int64  `json:"lastActiveAt"`
}

type CampaignConfigDoc struct {
	CampaignID             string           `json:"campaignId"`
	Name                   string           `json:"name"`
	Description            string           `json:"description"`
	LastModified           int64            `json:"lastModified"`
	Visibility             string           `json:"visibility"`
	JoinPasswordHash       string           `json:"joinPasswordHash,omitempty"`
	JoinPasswordConfigured bool             `json:"joinPasswordConfigured,omitempty"`
	OwnerUserID            string           `json:"ownerUserId"`
	SchemaVersion          int              `json:"schemaVersion"`
	Members                []CampaignMember `json:"members"`
	CreatedAt              int64            `json:"createdAt"`
	UpdatedAt              int64            `json:"updatedAt"`
}

const (
	campaignRoleGM          = "GM"
	campaignRoleAssistantGM = "ASSISTANT_GM"
	campaignRolePL          = "PL"
)

type PublicCampaignSummary struct {
	ID                string `json:"id"`
	Name              string `json:"name"`
	Description       string `json:"description"`
	LastModified      int64  `json:"lastModified"`
	OwnerID           string `json:"ownerId"`
	OwnerUsername     string `json:"ownerUsername"`
	Visibility        string `json:"visibility"`
	HasJoinPassword   bool   `json:"hasJoinPassword,omitempty"`
	MemberCount       int    `json:"memberCount"`
	OnlineMemberCount int    `json:"onlineMemberCount"`
}

var (
	errCampaignForbidden    = errors.New("campaign_forbidden")
	errJoinPasswordRequired = errors.New("join_password_required")
)

func campaignConfigKey(campaignID string) string {
	return "campaign:" + campaignID + ":config"
}

func publicCampaignIndexKey() string {
	return "campaign:public:index"
}

func requestUser(c *gin.Context) (string, string) {
	return c.GetString("authUserID"), c.GetString("authUsername")
}

func requestCampaignPassword(c *gin.Context) string {
	if encoded := c.GetHeader("X-TRPG-Campaign-Password-Encoded"); encoded != "" {
		value, _ := url.PathUnescape(encoded)
		return strings.TrimSpace(value)
	}
	return strings.TrimSpace(c.GetHeader("X-TRPG-Campaign-Password"))
}

// Polling sends the join password on each request. Remember only successful
// checks, keyed by both the salted stored value and the submitted password.
// Replacing the stored value invalidates its entry without retaining plaintext.
var verifiedJoins struct {
	sync.Mutex
	slots [256][sha256.Size]byte
}

func verifyCampaignSecret(secret, stored string) bool {
	secret = strings.TrimSpace(secret)
	if hash, ok := strings.CutPrefix(stored, "bcrypt:"); ok {
		if len(secret) > 72 {
			return false
		}
		key := sha256.Sum256([]byte(hash + "\x00" + secret))
		verifiedJoins.Lock()
		known := verifiedJoins.slots[key[0]] == key
		verifiedJoins.Unlock()
		if known {
			return true
		}
		if bcrypt.CompareHashAndPassword([]byte(hash), []byte(secret)) != nil {
			return false
		}
		verifiedJoins.Lock()
		verifiedJoins.slots[key[0]] = key
		verifiedJoins.Unlock()
		return true
	}
	// Existing campaign configurations store a hexadecimal SHA-256 digest.
	sum := sha256.Sum256([]byte(secret))
	return hmac.Equal([]byte(stored), []byte(fmt.Sprintf("%x", sum[:])))
}

func loadPublicCampaignIndex(db *gorm.DB) ([]PublicCampaignSummary, error) {
	var items []PublicCampaignSummary
	ok, _, err := kvLoadJSON(db, publicCampaignIndexKey(), &items)
	if err != nil {
		return nil, err
	}
	if !ok {
		return []PublicCampaignSummary{}, nil
	}
	return items, nil
}

func savePublicCampaignIndex(db *gorm.DB, items []PublicCampaignSummary) error {
	_, err := kvSaveJSON(db, publicCampaignIndexKey(), items)
	return err
}

func upsertPublicCampaignIndex(db *gorm.DB, summary PublicCampaignSummary) error {
	items, err := loadPublicCampaignIndex(db)
	if err != nil {
		return err
	}
	index := slices.IndexFunc(items, func(item PublicCampaignSummary) bool { return item.ID == summary.ID })
	if index >= 0 {
		items[index] = summary
	} else {
		items = append(items, summary)
	}
	sort.Slice(items, func(i, j int) bool { return items[i].LastModified > items[j].LastModified })
	return savePublicCampaignIndex(db, items)
}

func removePublicCampaignIndex(db *gorm.DB, campaignID string) error {
	items, err := loadPublicCampaignIndex(db)
	if err != nil {
		return err
	}
	filtered := make([]PublicCampaignSummary, 0, len(items))
	for _, item := range items {
		if item.ID != campaignID {
			filtered = append(filtered, item)
		}
	}
	return savePublicCampaignIndex(db, filtered)
}

func toPublicCampaignSummary(cfg CampaignConfigDoc) PublicCampaignSummary {
	now := time.Now().UnixMilli()
	onlineCount := 0
	ownerUsername := cfg.OwnerUserID
	for _, member := range cfg.Members {
		if now-member.LastActiveAt < int64(5*time.Minute/time.Millisecond) {
			onlineCount++
		}
		if member.UserID == cfg.OwnerUserID && strings.TrimSpace(member.Username) != "" {
			ownerUsername = member.Username
		}
	}
	lastModified := cfg.LastModified
	if lastModified == 0 {
		lastModified = cfg.UpdatedAt
	}
	name := cfg.Name
	if strings.TrimSpace(name) == "" {
		name = "未命名公开模组"
	}
	return PublicCampaignSummary{
		ID:                cfg.CampaignID,
		Name:              name,
		Description:       cfg.Description,
		LastModified:      lastModified,
		OwnerID:           cfg.OwnerUserID,
		OwnerUsername:     ownerUsername,
		Visibility:        cfg.Visibility,
		HasJoinPassword:   strings.TrimSpace(cfg.JoinPasswordHash) != "",
		MemberCount:       len(cfg.Members),
		OnlineMemberCount: onlineCount,
	}
}

func rebuildPublicCampaignIndex(db *gorm.DB) ([]PublicCampaignSummary, error) {
	var items []KV
	if err := db.Where("key LIKE ?", "campaign:%:config").Find(&items).Error; err != nil {
		return nil, err
	}
	result := make([]PublicCampaignSummary, 0, len(items))
	for _, item := range items {
		var cfg CampaignConfigDoc
		if err := json.Unmarshal([]byte(item.Value), &cfg); err != nil {
			continue
		}
		if cfg.Visibility != "public" {
			continue
		}
		result = append(result, toPublicCampaignSummary(cfg))
	}
	sort.Slice(result, func(i, j int) bool { return result[i].LastModified > result[j].LastModified })
	if err := savePublicCampaignIndex(db, result); err != nil {
		return nil, err
	}
	return result, nil
}

func sanitizeCampaignConfig(cfg CampaignConfigDoc) CampaignConfigDoc {
	safe := cfg
	safe.JoinPasswordConfigured = strings.TrimSpace(cfg.JoinPasswordHash) != ""
	safe.JoinPasswordHash = ""
	return safe
}

func normalizeCampaignRole(raw string) string {
	switch strings.TrimSpace(raw) {
	case campaignRoleGM:
		return campaignRoleGM
	case campaignRoleAssistantGM:
		return campaignRoleAssistantGM
	default:
		return campaignRolePL
	}
}

func isCampaignManagerRole(role string) bool {
	normalized := normalizeCampaignRole(role)
	return normalized == campaignRoleGM || normalized == campaignRoleAssistantGM
}

func canManageCampaignRoles(cfg CampaignConfigDoc, userID string) bool {
	return cfg.OwnerUserID == userID && normalizeCampaignRole(memberRole(cfg, userID)) == campaignRoleGM
}

func isCampaignMember(cfg CampaignConfigDoc, userID string) bool {
	for _, member := range cfg.Members {
		if member.UserID == userID {
			return true
		}
	}
	return false
}

func saveCampaignConfigDoc(db *gorm.DB, cfg CampaignConfigDoc) error {
	for index := range cfg.Members {
		cfg.Members[index].Role = normalizeCampaignRole(cfg.Members[index].Role)
	}
	cfg.JoinPasswordConfigured = strings.TrimSpace(cfg.JoinPasswordHash) != ""
	if _, err := kvSaveJSON(db, campaignConfigKey(cfg.CampaignID), cfg); err != nil {
		return err
	}
	if cfg.Visibility == "public" {
		return upsertPublicCampaignIndex(db, toPublicCampaignSummary(cfg))
	}
	return removePublicCampaignIndex(db, cfg.CampaignID)
}

func saveCampaignConfigUpdate(db *gorm.DB, cfg CampaignConfigDoc, metadataChanged bool) error {
	return db.Transaction(func(tx *gorm.DB) error {
		if err := saveCampaignConfigDoc(tx, cfg); err != nil {
			return err
		}
		if !metadataChanged {
			return nil
		}

		currentBundle, err := loadV2CampaignBundle(tx, cfg.CampaignID)
		if err != nil {
			return err
		}
		if currentBundle.Bundle.Meta == nil {
			currentBundle.Bundle.Meta = map[string]any{}
		}
		currentBundle.Bundle.Meta["projectName"] = cfg.Name
		currentBundle.Bundle.Meta["description"] = cfg.Description
		currentBundle.Bundle.Meta["lastModified"] = cfg.LastModified

		updatedAt := time.Now()
		if cfg.LastModified > 0 {
			updatedAt = time.UnixMilli(cfg.LastModified)
		}
		if err := tx.Model(&V2Campaign{}).
			Where("id = ?", cfg.CampaignID).
			Updates(map[string]any{
				"name":        cfg.Name,
				"description": cfg.Description,
				"updated_at":  updatedAt,
			}).Error; err != nil {
			return err
		}
		return saveV2CampaignDocument(
			tx,
			cfg.CampaignID,
			"campaign_meta",
			currentBundle.Bundle.Meta,
			currentBundle.Version+1,
		)
	})
}

func ensureCampaignConfig(db *gorm.DB, campaignID, userID, username, campaignPassword string) (CampaignConfigDoc, error) {
	now := time.Now().UnixMilli()
	key := campaignConfigKey(campaignID)
	var cfg CampaignConfigDoc
	ok, _, err := kvLoadJSON(db, key, &cfg)
	if err != nil {
		return CampaignConfigDoc{}, err
	}
	if !ok {
		cfg = CampaignConfigDoc{
			CampaignID:    campaignID,
			Name:          "",
			Description:   "",
			LastModified:  now,
			Visibility:    "private",
			OwnerUserID:   userID,
			SchemaVersion: 2,
			Members: []CampaignMember{
				{
					UserID:       userID,
					Username:     username,
					Role:         "GM",
					JoinedAt:     now,
					LastActiveAt: now,
				},
			},
			CreatedAt: now,
			UpdatedAt: now,
		}
		cfg.JoinPasswordConfigured = false
		if _, err := kvSaveJSON(db, key, cfg); err != nil {
			return CampaignConfigDoc{}, err
		}
		return cfg, nil
	}
	cfg.JoinPasswordConfigured = strings.TrimSpace(cfg.JoinPasswordHash) != ""
	existingRole := memberRole(cfg, userID)
	isPrivilegedMember := cfg.OwnerUserID == userID || isCampaignManagerRole(existingRole)
	if cfg.Visibility != "public" && !isPrivilegedMember && !isCampaignMember(cfg, userID) {
		return CampaignConfigDoc{}, errCampaignForbidden
	}
	if cfg.Visibility == "public" && cfg.JoinPasswordConfigured && !isPrivilegedMember {
		if !verifyCampaignSecret(campaignPassword, cfg.JoinPasswordHash) {
			return CampaignConfigDoc{}, errJoinPasswordRequired
		}
	}
	found := false
	for index := range cfg.Members {
		member := &cfg.Members[index]
		if member.UserID != userID {
			continue
		}
		member.Username = username
		member.LastActiveAt = now
		found = true
		break
	}
	if !found && userID != "" {
		role := campaignRolePL
		if userID == cfg.OwnerUserID {
			role = campaignRoleGM
		}
		if cfg.Visibility != "public" && role != campaignRoleGM {
			return CampaignConfigDoc{}, errCampaignForbidden
		}
		cfg.Members = append(cfg.Members, CampaignMember{
			UserID:       userID,
			Username:     username,
			Role:         role,
			JoinedAt:     now,
			LastActiveAt: now,
		})
	}
	cfg.UpdatedAt = now
	if err := saveCampaignConfigDoc(db, cfg); err != nil {
		return CampaignConfigDoc{}, err
	}
	return cfg, nil
}

func loadCampaignConfigForRequest(c *gin.Context, db *gorm.DB, campaignID, userID, username string) (CampaignConfigDoc, bool) {
	cfg, err := ensureCampaignConfig(db, campaignID, userID, username, requestCampaignPassword(c))
	if err != nil {
		switch err {
		case errCampaignForbidden:
			c.JSON(403, gin.H{"error": "forbidden"})
		case errJoinPasswordRequired:
			c.JSON(403, gin.H{"error": "join_password_required"})
		default:
			c.JSON(500, gin.H{"error": "database_error"})
		}
		return CampaignConfigDoc{}, false
	}
	return cfg, true
}

func memberRole(cfg CampaignConfigDoc, userID string) string {
	for _, member := range cfg.Members {
		if member.UserID == userID {
			return normalizeCampaignRole(member.Role)
		}
	}
	return campaignRolePL
}

func memberUsername(cfg CampaignConfigDoc, userID string) string {
	for _, member := range cfg.Members {
		if member.UserID == userID && strings.TrimSpace(member.Username) != "" {
			return member.Username
		}
	}
	return userID
}

func registerCampaignConfigRoutes(campaignAPI *gin.RouterGroup, db *gorm.DB) {
	campaignAPI.GET("/public", func(c *gin.Context) {
		result, err := rebuildPublicCampaignIndex(db)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, result)
	})

	campaignAPI.GET("/:campaignId/config", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		userID, username := requestUser(c)
		if campaignID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		cfg, ok := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !ok {
			return
		}
		c.JSON(200, sanitizeCampaignConfig(cfg))
	})

	campaignAPI.PUT("/:campaignId/config", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		userID, username := requestUser(c)
		if campaignID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		cfg, ok := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !ok {
			return
		}
		if !isCampaignManagerRole(memberRole(cfg, userID)) {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		var body struct {
			Name              *string `json:"name"`
			Description       *string `json:"description"`
			LastModified      *int64  `json:"lastModified"`
			Visibility        string  `json:"visibility"`
			JoinPassword      *string `json:"joinPassword"`
			ClearJoinPassword bool    `json:"clearJoinPassword"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		metadataChanged := body.Name != nil || body.Description != nil
		if body.Name != nil {
			normalizedName := strings.TrimSpace(*body.Name)
			if normalizedName == "" {
				c.JSON(400, gin.H{"error": "invalid_name"})
				return
			}
			cfg.Name = normalizedName
		}
		if body.Description != nil {
			cfg.Description = strings.TrimSpace(*body.Description)
		}
		if body.LastModified != nil && *body.LastModified > 0 {
			cfg.LastModified = *body.LastModified
		}
		if body.Visibility == "public" || body.Visibility == "private" {
			cfg.Visibility = body.Visibility
		}
		if body.ClearJoinPassword {
			cfg.JoinPasswordHash = ""
		} else if body.JoinPassword != nil {
			normalized := strings.TrimSpace(*body.JoinPassword)
			if normalized == "" {
				cfg.JoinPasswordHash = ""
			} else {
				hash, err := bcrypt.GenerateFromPassword([]byte(normalized), bcrypt.DefaultCost)
				if err != nil {
					c.JSON(400, gin.H{"error": "invalid_join_password"})
					return
				}
				cfg.JoinPasswordHash = "bcrypt:" + string(hash)
			}
		}
		cfg.UpdatedAt = time.Now().UnixMilli()
		if cfg.LastModified == 0 {
			cfg.LastModified = cfg.UpdatedAt
		}
		if err := saveCampaignConfigUpdate(db, cfg, metadataChanged); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, sanitizeCampaignConfig(cfg))
	})

	campaignAPI.DELETE("/:campaignId/members/:memberUserId", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		memberUserID := strings.TrimSpace(c.Param("memberUserId"))
		userID, username := requestUser(c)
		if campaignID == "" || memberUserID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		cfg, ok := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !ok {
			return
		}
		if !isCampaignManagerRole(memberRole(cfg, userID)) {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		index := slices.IndexFunc(cfg.Members, func(member CampaignMember) bool { return member.UserID == memberUserID })
		if index < 0 {
			c.JSON(200, sanitizeCampaignConfig(cfg))
			return
		}
		target := cfg.Members[index]
		if target.UserID == cfg.OwnerUserID || target.Role == "GM" {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		cfg.Members = append(cfg.Members[:index], cfg.Members[index+1:]...)
		cfg.UpdatedAt = time.Now().UnixMilli()
		if err := saveCampaignConfigDoc(db, cfg); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, sanitizeCampaignConfig(cfg))
	})

	campaignAPI.PUT("/:campaignId/members/:memberUserId/role", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		memberUserID := strings.TrimSpace(c.Param("memberUserId"))
		userID, username := requestUser(c)
		if campaignID == "" || memberUserID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		cfg, ok := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !ok {
			return
		}
		if !canManageCampaignRoles(cfg, userID) {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		var body struct {
			Role string `json:"role"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		nextRole := normalizeCampaignRole(body.Role)
		if nextRole == campaignRoleGM {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		index := slices.IndexFunc(cfg.Members, func(member CampaignMember) bool { return member.UserID == memberUserID })
		if index < 0 {
			c.JSON(404, gin.H{"error": "not_found"})
			return
		}
		target := cfg.Members[index]
		if target.UserID == cfg.OwnerUserID || normalizeCampaignRole(target.Role) == campaignRoleGM {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		cfg.Members[index].Role = nextRole
		cfg.UpdatedAt = time.Now().UnixMilli()
		if err := saveCampaignConfigDoc(db, cfg); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, sanitizeCampaignConfig(cfg))
	})
}
