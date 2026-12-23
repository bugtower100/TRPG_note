package main

import (
	"fmt"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type SharedEntitySnapshot struct {
	EntityName     string           `json:"entityName"`
	EntityType     string           `json:"entityType"`
	Scope          string           `json:"scope"`
	SectionKey     string           `json:"sectionKey,omitempty"`
	SectionTitle   string           `json:"sectionTitle,omitempty"`
	SubItemID      string           `json:"subItemId,omitempty"`
	SubItemTitle   string           `json:"subItemTitle,omitempty"`
	Details        string           `json:"details,omitempty"`
	TimelineEvents []map[string]any `json:"timelineEvents,omitempty"`
	SectionItems   []map[string]any `json:"sectionItems,omitempty"`
	SubItem        map[string]any   `json:"subItem,omitempty"`
	AllSections    []map[string]any `json:"allSections,omitempty"`
}

type SharedEntityRecord struct {
	ID                  string               `json:"id"`
	CampaignID          string               `json:"campaignId"`
	EntityType          string               `json:"entityType"`
	EntityID            string               `json:"entityId"`
	EntityName          string               `json:"entityName"`
	Scope               string               `json:"scope"`
	ScopeID             string               `json:"scopeId,omitempty"`
	Permission          string               `json:"permission"`
	SourceOwnerUserID   string               `json:"sourceOwnerUserId"`
	SourceOwnerUsername string               `json:"sourceOwnerUsername"`
	TargetUserID        string               `json:"targetUserId"`
	TargetUsername      string               `json:"targetUsername"`
	SharedByUserID      string               `json:"sharedByUserId"`
	SharedByUsername    string               `json:"sharedByUsername"`
	CreatedAt           int64                `json:"createdAt"`
	UpdatedAt           int64                `json:"updatedAt"`
	Version             int                  `json:"version"`
	ActiveLease         *TeamNoteLease       `json:"activeLease,omitempty"`
	Snapshot            SharedEntitySnapshot `json:"snapshot"`
}

func shareIndexKey(campaignID string) string {
	return "campaign:" + campaignID + ":shares"
}

func loadShareIndex(db *gorm.DB, campaignID string) ([]SharedEntityRecord, error) {
	var items []SharedEntityRecord
	ok, _, err := kvLoadJSON(db, shareIndexKey(campaignID), &items)
	if err != nil {
		return nil, err
	}
	if !ok {
		return []SharedEntityRecord{}, nil
	}
	return items, nil
}

func saveShareIndex(db *gorm.DB, campaignID string, items []SharedEntityRecord) error {
	_, err := kvSaveJSON(db, shareIndexKey(campaignID), items)
	return err
}

func registerCampaignShareRoutes(campaignAPI *gin.RouterGroup, db *gorm.DB) {
	campaignAPI.GET("/:campaignId/shares", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		userID, username := requestUser(c)
		view := strings.TrimSpace(c.Query("view"))
		if campaignID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		cfg, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !accessOK {
			return
		}
		role := memberRole(cfg, userID)
		items, err := loadShareIndex(db, campaignID)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		result := make([]SharedEntityRecord, 0, len(items))
		for _, item := range items {
			if leaseExpired(item.ActiveLease) {
				item.ActiveLease = nil
			}
			switch view {
			case "managed":
				if isCampaignManagerRole(role) {
					result = append(result, item)
				}
			default:
				if item.TargetUserID == userID || isCampaignManagerRole(role) {
					result = append(result, item)
				}
			}
		}
		sort.Slice(result, func(i, j int) bool { return result[i].UpdatedAt > result[j].UpdatedAt })
		c.JSON(200, result)
	})

	campaignAPI.POST("/:campaignId/shares", func(c *gin.Context) {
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
		var body struct {
			EntityType    string               `json:"entityType"`
			EntityID      string               `json:"entityId"`
			EntityName    string               `json:"entityName"`
			Scope         string               `json:"scope"`
			ScopeID       string               `json:"scopeId"`
			Permission    string               `json:"permission"`
			TargetUserIDs []string             `json:"targetUserIds"`
			Snapshot      SharedEntitySnapshot `json:"snapshot"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		if body.Permission != "read" && body.Permission != "edit" {
			body.Permission = "read"
		}
		defer lockCollaboration(campaignID)()
		items, err := loadShareIndex(db, campaignID)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		now := time.Now().UnixMilli()
		updated := make([]SharedEntityRecord, 0, len(body.TargetUserIDs))
		for _, targetUserID := range body.TargetUserIDs {
			targetUserID = strings.TrimSpace(targetUserID)
			if targetUserID == "" || targetUserID == userID {
				continue
			}
			targetUsername := memberUsername(cfg, targetUserID)
			index := slices.IndexFunc(items, func(item SharedEntityRecord) bool {
				return item.EntityType == body.EntityType && item.EntityID == body.EntityID && item.Scope == body.Scope && item.ScopeID == body.ScopeID && item.TargetUserID == targetUserID
			})
			record := SharedEntityRecord{
				ID:                  fmt.Sprintf("share_%d", time.Now().UnixNano()),
				CampaignID:          campaignID,
				EntityType:          body.EntityType,
				EntityID:            body.EntityID,
				EntityName:          body.EntityName,
				Scope:               body.Scope,
				ScopeID:             body.ScopeID,
				Permission:          body.Permission,
				SourceOwnerUserID:   cfg.OwnerUserID,
				SourceOwnerUsername: memberUsername(cfg, cfg.OwnerUserID),
				TargetUserID:        targetUserID,
				TargetUsername:      targetUsername,
				SharedByUserID:      userID,
				SharedByUsername:    username,
				CreatedAt:           now,
				UpdatedAt:           now,
				Version:             1,
				ActiveLease:         nil,
				Snapshot:            body.Snapshot,
			}
			action := "create"
			var previousSnapshot map[string]any
			if index >= 0 {
				record.ID = items[index].ID
				record.CreatedAt = items[index].CreatedAt
				record.Version = items[index].Version + 1
				record.ActiveLease = nil
				previousSnapshot = toGenericMap(items[index])
				items[index] = record
				action = "update"
			} else {
				items = append(items, record)
			}
			if err := appendVersionRecord(db, campaignID, VersionRecord{
				ID:               fmt.Sprintf("ver_%d", time.Now().UnixNano()),
				CampaignID:       campaignID,
				DocumentType:     "shared_entity",
				DocumentID:       record.ID,
				Action:           action,
				Summary:          fmt.Sprintf("分享 %s 给 %s", body.EntityName, targetUsername),
				OperatorUserID:   userID,
				OperatorUsername: username,
				CreatedAt:        now,
				Snapshot:         toGenericMap(record),
				PreviousSnapshot: previousSnapshot,
			}); err != nil {
				c.JSON(500, gin.H{"error": "database_error"})
				return
			}
			updated = append(updated, record)
		}
		if err := saveShareIndex(db, campaignID, items); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, updated)
	})

	campaignAPI.DELETE("/:campaignId/shares/:shareId", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		shareID := strings.TrimSpace(c.Param("shareId"))
		userID, username := requestUser(c)
		if campaignID == "" || shareID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		cfg, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !accessOK {
			return
		}
		defer lockCollaboration(campaignID)()
		items, err := loadShareIndex(db, campaignID)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		index := slices.IndexFunc(items, func(item SharedEntityRecord) bool { return item.ID == shareID })
		if index < 0 {
			c.Status(204)
			return
		}
		removed := items[index]
		role := memberRole(cfg, userID)
		if !isCampaignManagerRole(role) && removed.TargetUserID != userID {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		items = append(items[:index], items[index+1:]...)
		if err := saveShareIndex(db, campaignID, items); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		if err := appendVersionRecord(db, campaignID, VersionRecord{
			ID:               fmt.Sprintf("ver_%d", time.Now().UnixNano()),
			CampaignID:       campaignID,
			DocumentType:     "shared_entity",
			DocumentID:       removed.ID,
			Action:           "delete",
			Summary:          fmt.Sprintf("%s 删除共享副本 %s", username, removed.EntityName),
			OperatorUserID:   userID,
			OperatorUsername: username,
			CreatedAt:        time.Now().UnixMilli(),
			Snapshot:         toGenericMap(removed),
		}); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.Status(204)
	})

	campaignAPI.POST("/:campaignId/shares/:shareId/lease/start", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		shareID := strings.TrimSpace(c.Param("shareId"))
		userID, username := requestUser(c)
		if campaignID == "" || shareID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		cfg, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !accessOK {
			return
		}
		defer lockCollaboration(campaignID)()
		items, err := loadShareIndex(db, campaignID)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		index := slices.IndexFunc(items, func(item SharedEntityRecord) bool { return item.ID == shareID })
		if index < 0 {
			c.JSON(404, gin.H{"error": "not_found"})
			return
		}
		record := items[index]
		role := memberRole(cfg, userID)
		if record.Permission != "edit" || (record.TargetUserID != userID && !isCampaignManagerRole(role)) {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		if record.Scope != "subItem" && record.Scope != "section" && record.Scope != "entity" {
			c.JSON(409, gin.H{"error": "unsupported_scope"})
			return
		}
		if record.ActiveLease != nil && record.ActiveLease.UserID != userID && !leaseExpired(record.ActiveLease) {
			c.JSON(409, gin.H{"error": "lease_conflict", "activeLease": record.ActiveLease})
			return
		}
		now := time.Now().UnixMilli()
		record.ActiveLease = renewEditingLease(nil, userID, username, role, now)
		record.UpdatedAt = now
		items[index] = record
		if err := saveShareIndex(db, campaignID, items); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, record)
	})

	campaignAPI.POST("/:campaignId/shares/:shareId/lease/refresh", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		shareID := strings.TrimSpace(c.Param("shareId"))
		userID, username := requestUser(c)
		if campaignID == "" || shareID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		var body struct {
			LeaseStartedAt *int64 `json:"leaseStartedAt"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		cfg, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !accessOK {
			return
		}
		defer lockCollaboration(campaignID)()
		items, err := loadShareIndex(db, campaignID)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		index := slices.IndexFunc(items, func(item SharedEntityRecord) bool { return item.ID == shareID })
		if index < 0 {
			c.JSON(404, gin.H{"error": "not_found"})
			return
		}
		record := items[index]
		role := memberRole(cfg, userID)
		if record.Permission != "edit" || (record.TargetUserID != userID && !isCampaignManagerRole(role)) {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		if !matchesEditingLease(record.ActiveLease, userID, body.LeaseStartedAt) {
			c.JSON(409, gin.H{"error": "lease_missing"})
			return
		}
		now := time.Now().UnixMilli()
		record.ActiveLease = renewEditingLease(record.ActiveLease, userID, username, role, now)
		record.UpdatedAt = now
		items[index] = record
		if err := saveShareIndex(db, campaignID, items); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, record)
	})

	campaignAPI.POST("/:campaignId/shares/:shareId/lease/end", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		shareID := strings.TrimSpace(c.Param("shareId"))
		userID, username := requestUser(c)
		if campaignID == "" || shareID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		var body struct {
			LeaseStartedAt *int64 `json:"leaseStartedAt"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		cfg, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !accessOK {
			return
		}
		defer lockCollaboration(campaignID)()
		items, err := loadShareIndex(db, campaignID)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		index := slices.IndexFunc(items, func(item SharedEntityRecord) bool { return item.ID == shareID })
		if index < 0 {
			c.Status(204)
			return
		}
		record := items[index]
		role := memberRole(cfg, userID)
		if record.Permission != "edit" || (record.TargetUserID != userID && !isCampaignManagerRole(role)) {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		if record.ActiveLease == nil || record.ActiveLease.UserID != userID {
			c.JSON(409, gin.H{"error": "lease_missing"})
			return
		}
		if body.LeaseStartedAt != nil && *body.LeaseStartedAt != record.ActiveLease.StartedAt {
			c.JSON(409, gin.H{"error": "lease_missing"})
			return
		}
		record.ActiveLease = nil
		record.UpdatedAt = time.Now().UnixMilli()
		items[index] = record
		if err := saveShareIndex(db, campaignID, items); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.Status(204)
	})

	campaignAPI.PUT("/:campaignId/shares/:shareId/content", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		shareID := strings.TrimSpace(c.Param("shareId"))
		userID, username := requestUser(c)
		if campaignID == "" || shareID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		var body struct {
			Content         string           `json:"content"`
			SectionItems    []map[string]any `json:"sectionItems"`
			SubItem         map[string]any   `json:"subItem"`
			Details         string           `json:"details"`
			TimelineEvents  []map[string]any `json:"timelineEvents"`
			AllSections     []map[string]any `json:"allSections"`
			ExpectedVersion *int             `json:"expectedVersion"`
			LeaseStartedAt  *int64           `json:"leaseStartedAt"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		cfg, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !accessOK {
			return
		}
		defer lockCollaboration(campaignID)()
		items, err := loadShareIndex(db, campaignID)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		index := slices.IndexFunc(items, func(item SharedEntityRecord) bool { return item.ID == shareID })
		if index < 0 {
			c.JSON(404, gin.H{"error": "not_found"})
			return
		}
		record := items[index]
		role := memberRole(cfg, userID)
		if record.Permission != "edit" || (record.TargetUserID != userID && !isCampaignManagerRole(role)) {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		if record.Scope != "subItem" && record.Scope != "section" && record.Scope != "entity" {
			c.JSON(409, gin.H{"error": "unsupported_scope"})
			return
		}
		if !matchesEditingLease(record.ActiveLease, userID, body.LeaseStartedAt) {
			c.JSON(409, gin.H{"error": "lease_missing"})
			return
		}
		if body.ExpectedVersion != nil && *body.ExpectedVersion != record.Version {
			c.JSON(409, gin.H{
				"error":       "version_conflict",
				"version":     record.Version,
				"remoteShare": record,
			})
			return
		}
		previousSnapshot := toGenericMap(record)
		switch record.Scope {
		case "subItem":
			record.Snapshot.SubItem = body.SubItem
		case "section":
			record.Snapshot.SectionItems = body.SectionItems
		case "entity":
			record.Snapshot.Details = body.Details
			record.Snapshot.TimelineEvents = body.TimelineEvents
			record.Snapshot.AllSections = body.AllSections
		}
		record.Version++
		now := time.Now().UnixMilli()
		record.ActiveLease = renewEditingLease(record.ActiveLease, userID, username, role, now)
		record.UpdatedAt = now
		items[index] = record
		if err := saveShareIndex(db, campaignID, items); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		if err := appendVersionRecord(db, campaignID, VersionRecord{
			ID:               fmt.Sprintf("ver_%d", time.Now().UnixNano()),
			CampaignID:       campaignID,
			DocumentType:     "shared_entity",
			DocumentID:       record.ID,
			Action:           "update",
			Summary:          fmt.Sprintf("更新共享内容 %s", record.EntityName),
			OperatorUserID:   userID,
			OperatorUsername: username,
			CreatedAt:        now,
			Snapshot:         toGenericMap(record),
			PreviousSnapshot: previousSnapshot,
		}); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, record)
	})
}
