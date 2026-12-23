package main

import (
	"errors"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func registerCharacterSheetRoutes(campaignAPI *gin.RouterGroup, db *gorm.DB) {
	campaignAPI.GET("/:campaignId/character-sheets", func(c *gin.Context) {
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
		items, err := listCharacterSheets(db, campaignID, userID, memberRole(cfg, userID))
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, items)
	})

	campaignAPI.POST("/:campaignId/character-sheets", func(c *gin.Context) {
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
		var body CharacterSheetCreateRequest
		if err := c.ShouldBindJSON(&body); err != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		if body.Payload != nil {
			validCoC := body.System == characterSheetSystemCoC7 && body.Payload.CoC7 != nil && body.Payload.Dnd5e == nil
			validDnd := body.System == characterSheetSystemDnd5e && body.Payload.Dnd5e != nil && body.Payload.CoC7 == nil
			if !validCoC && !validDnd {
				c.JSON(400, gin.H{"error": "invalid_sheet_system"})
				return
			}
		}
		doc, err := createCharacterSheet(db, campaignID, userID, username, body)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, doc)
	})

	campaignAPI.POST("/:campaignId/character-sheets/import-text/preview", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		userID, username := requestUser(c)
		if campaignID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		_, ok := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !ok {
			return
		}
		var body CharacterSheetImportPreviewRequest
		if err := c.ShouldBindJSON(&body); err != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		if strings.TrimSpace(body.Text) == "" {
			// #region debug-point D:route-empty
			reportImportPreviewDebug("D", "main.go:character-sheets/import-text/preview:empty", "[DEBUG] preview route rejected empty text", map[string]any{
				"campaignId": campaignID,
				"userId":     userID,
				"username":   username,
			})
			// #endregion
			c.JSON(400, gin.H{"error": "empty_text"})
			return
		}
		// #region debug-point D:route-entry
		reportImportPreviewDebug("D", "main.go:character-sheets/import-text/preview:entry", "[DEBUG] preview route accepted request", map[string]any{
			"campaignId": campaignID,
			"userId":     userID,
			"username":   username,
			"systemHint": body.SystemHint,
			"textLength": len(body.Text),
		})
		// #endregion
		c.JSON(200, previewCharacterSheetImport(body))
	})

	campaignAPI.GET("/:campaignId/character-sheets/:sheetId", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		sheetID := strings.TrimSpace(c.Param("sheetId"))
		userID, username := requestUser(c)
		if campaignID == "" || sheetID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		cfg, ok := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !ok {
			return
		}
		doc, found, err := loadCharacterSheet(db, campaignID, sheetID)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		if !found {
			c.JSON(404, gin.H{"error": "not_found"})
			return
		}
		if !canViewCharacterSheet(doc, userID, memberRole(cfg, userID)) {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		c.JSON(200, doc)
	})

	campaignAPI.PUT("/:campaignId/character-sheets/:sheetId", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		sheetID := strings.TrimSpace(c.Param("sheetId"))
		userID, username := requestUser(c)
		if campaignID == "" || sheetID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		cfg, ok := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !ok {
			return
		}
		var body CharacterSheetUpdateRequest
		if err := c.ShouldBindJSON(&body); err != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		doc, err := updateCharacterSheet(db, campaignID, sheetID, userID, username, body, cfg, memberRole(cfg, userID))
		if err != nil {
			if err == gorm.ErrRecordNotFound {
				c.JSON(404, gin.H{"error": "not_found"})
				return
			}
			if err == errCampaignForbidden {
				c.JSON(403, gin.H{"error": "forbidden"})
				return
			}
			var conflictErr *CharacterSheetConflictError
			if errors.As(err, &conflictErr) {
				c.JSON(409, gin.H{
					"error": "conflict",
					"sheet": conflictErr.Current,
				})
				return
			}
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, doc)
	})

	campaignAPI.DELETE("/:campaignId/character-sheets/:sheetId", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		sheetID := strings.TrimSpace(c.Param("sheetId"))
		userID, username := requestUser(c)
		if campaignID == "" || sheetID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		cfg, ok := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !ok {
			return
		}
		doc, found, err := loadCharacterSheet(db, campaignID, sheetID)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		if !found {
			c.Status(204)
			return
		}
		if !canEditCharacterSheet(doc, userID, memberRole(cfg, userID)) {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		if err := deleteCharacterSheet(db, campaignID, sheetID); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.Status(204)
	})
}
