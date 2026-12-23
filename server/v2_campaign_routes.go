package main

import (
	"errors"
	"path/filepath"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func registerV2CampaignRoutes(v2CampaignAPI *gin.RouterGroup, db *gorm.DB, cfg Config, bundleTokenSigner *bundleWriteTokenSigner) {
	v2CampaignAPI.GET("/:campaignId/bundle", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		userID, username := requestUser(c)
		if campaignID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		cfg, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !accessOK {
			return
		}

		bundle, err := loadV2CampaignBundle(db, campaignID)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		if !isCampaignManagerRole(memberRole(cfg, userID)) {
			bundle = redactV2CampaignBundleForPL(bundle)
		} else {
			bundle.WriteToken = bundleTokenSigner.issue(campaignID, userID, bundle.Version)
		}
		c.JSON(200, bundle)
	})

	v2CampaignAPI.GET("/:campaignId/mind-map-history", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		userID, username := requestUser(c)
		if campaignID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		cfg, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !accessOK {
			return
		}
		if !isCampaignManagerRole(memberRole(cfg, userID)) {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		history, err := loadMindMapHistoryDocument(db, campaignID)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, history)
	})

	v2CampaignAPI.PUT("/:campaignId/mind-map-history", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		userID, username := requestUser(c)
		if campaignID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		cfg, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !accessOK {
			return
		}
		if !isCampaignManagerRole(memberRole(cfg, userID)) {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		var request MindMapHistoryUpdateRequest
		if err := c.ShouldBindJSON(&request); err != nil {
			c.JSON(400, gin.H{"error": "invalid_body"})
			return
		}
		history, err := updateMindMapHistoryDocument(db, campaignID, request)
		if err != nil {
			var conflictErr *MindMapHistoryConflictError
			if errors.As(err, &conflictErr) {
				c.JSON(409, gin.H{
					"error":   "conflict",
					"history": conflictErr.Current,
				})
				return
			}
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, history)
	})

	v2CampaignAPI.GET("", func(c *gin.Context) {
		userID, username := requestUser(c)
		if userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		items, err := listV2Campaigns(db, userID)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, items)
	})

	v2CampaignAPI.POST("", func(c *gin.Context) {
		userID, username := requestUser(c)
		if userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		var req V2CreateCampaignRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(400, gin.H{"error": "invalid_body"})
			return
		}
		result, err := createV2Campaign(db, userID, username, req.Name, req.Description)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		result.Bundle.WriteToken = bundleTokenSigner.issue(result.Summary.ID, userID, result.Bundle.Version)
		c.JSON(200, result)
	})

	v2CampaignAPI.PUT("/:campaignId/bundle", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		userID, username := requestUser(c)
		if campaignID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		cfg, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !accessOK {
			return
		}
		if !isCampaignManagerRole(memberRole(cfg, userID)) {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}

		var req V2CampaignBundleUpdateRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(400, gin.H{"error": "invalid_body"})
			return
		}
		if !bundleTokenSigner.valid(req.WriteToken, campaignID, userID, req.ExpectedVersion) {
			c.JSON(409, gin.H{"error": "bundle_reload_required"})
			return
		}
		result, err := saveV2CampaignBundle(db, campaignID, req)
		if err != nil {
			var conflictErr *V2BundleConflictError
			if errors.As(err, &conflictErr) {
				c.JSON(409, gin.H{
					"error":   "conflict",
					"version": conflictErr.Current.Version,
					"bundle":  conflictErr.Current.Bundle,
				})
				return
			}
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		result.WriteToken = bundleTokenSigner.issue(campaignID, userID, result.Version)
		c.JSON(200, result)
	})

	v2CampaignAPI.DELETE("/:campaignId", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		userID, username := requestUser(c)
		if campaignID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		campaignCfg, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !accessOK {
			return
		}
		if campaignCfg.OwnerUserID != userID {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		if err := deleteV2Campaign(db, campaignID, filepath.Dir(cfg.DBPath)); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.Status(204)
	})
}
