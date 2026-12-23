package main

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type VersionRecord struct {
	ID               string         `json:"id"`
	CampaignID       string         `json:"campaignId"`
	DocumentType     string         `json:"documentType"`
	DocumentID       string         `json:"documentId"`
	Action           string         `json:"action"`
	Summary          string         `json:"summary"`
	OperatorUserID   string         `json:"operatorUserId"`
	OperatorUsername string         `json:"operatorUsername"`
	CreatedAt        int64          `json:"createdAt"`
	Snapshot         map[string]any `json:"snapshot"`
	PreviousSnapshot map[string]any `json:"previousSnapshot,omitempty"`
}

func versionIndexKey(campaignID string) string {
	return "campaign:" + campaignID + ":versions"
}

func loadVersionIndex(db *gorm.DB, campaignID string) ([]VersionRecord, error) {
	var items []VersionRecord
	ok, _, err := kvLoadJSON(db, versionIndexKey(campaignID), &items)
	if err != nil {
		return nil, err
	}
	if !ok {
		return []VersionRecord{}, nil
	}
	return items, nil
}

func appendVersionRecord(db *gorm.DB, campaignID string, record VersionRecord) error {
	items, err := loadVersionIndex(db, campaignID)
	if err != nil {
		return err
	}
	items = append([]VersionRecord{record}, items...)
	if len(items) > 200 {
		items = items[:200]
	}
	_, err = kvSaveJSON(db, versionIndexKey(campaignID), items)
	return err
}

func toGenericMap(value any) map[string]any {
	bytes, err := json.Marshal(value)
	if err != nil {
		return map[string]any{}
	}
	var result map[string]any
	if err := json.Unmarshal(bytes, &result); err != nil {
		return map[string]any{}
	}
	return result
}

func toGenericSlice[T any](value []T) []map[string]any {
	bytes, err := json.Marshal(value)
	if err != nil {
		return []map[string]any{}
	}
	var result []map[string]any
	if err := json.Unmarshal(bytes, &result); err != nil {
		return []map[string]any{}
	}
	return result
}

func registerCampaignVersionRoutes(campaignAPI *gin.RouterGroup, db *gorm.DB) {
	campaignAPI.GET("/:campaignId/versions", func(c *gin.Context) {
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
		items, err := loadVersionIndex(db, campaignID)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, items)
	})

	campaignAPI.POST("/:campaignId/versions/:versionId/restore-copy", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		versionID := strings.TrimSpace(c.Param("versionId"))
		userID, username := requestUser(c)
		if campaignID == "" || versionID == "" || userID == "" || username == "" {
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
		defer lockCollaboration(campaignID)()
		versions, err := loadVersionIndex(db, campaignID)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		index := slices.IndexFunc(versions, func(item VersionRecord) bool { return item.ID == versionID })
		if index < 0 {
			c.JSON(404, gin.H{"error": "not_found"})
			return
		}
		version := versions[index]
		now := time.Now().UnixMilli()
		switch version.DocumentType {
		case "shared_entity":
			var record SharedEntityRecord
			bytes, _ := json.Marshal(version.Snapshot)
			if err := json.Unmarshal(bytes, &record); err != nil {
				c.JSON(400, gin.H{"error": "invalid_snapshot"})
				return
			}
			record.ID = fmt.Sprintf("share_%d", time.Now().UnixNano())
			record.UpdatedAt = now
			record.CreatedAt = now
			record.Version = 1
			record.ActiveLease = nil
			items, err := loadShareIndex(db, campaignID)
			if err != nil {
				c.JSON(500, gin.H{"error": "database_error"})
				return
			}
			items = append(items, record)
			if err := saveShareIndex(db, campaignID, items); err != nil {
				c.JSON(500, gin.H{"error": "database_error"})
				return
			}
			if err := appendVersionRecord(db, campaignID, VersionRecord{
				ID:               fmt.Sprintf("ver_%d", time.Now().UnixNano()),
				CampaignID:       campaignID,
				DocumentType:     "shared_entity",
				DocumentID:       record.ID,
				Action:           "restore_copy",
				Summary:          fmt.Sprintf("恢复分享副本 %s", record.EntityName),
				OperatorUserID:   userID,
				OperatorUsername: username,
				CreatedAt:        now,
				Snapshot:         toGenericMap(record),
			}); err != nil {
				c.JSON(500, gin.H{"error": "database_error"})
				return
			}
			c.JSON(200, gin.H{"createdId": record.ID})
		case "team_note":
			var note TeamNoteDoc
			bytes, _ := json.Marshal(version.Snapshot)
			if err := json.Unmarshal(bytes, &note); err != nil {
				c.JSON(400, gin.H{"error": "invalid_snapshot"})
				return
			}
			note.ID = fmt.Sprintf("team_%d", time.Now().UnixNano())
			note.CampaignID = campaignID
			note.Title = strings.TrimSpace(note.Title) + "（恢复副本）"
			note.CreatedBy = userID
			note.CreatedByName = username
			note.UpdatedBy = userID
			note.UpdatedByName = username
			note.CreatedAt = now
			note.UpdatedAt = now
			note.Version = 1
			note.ActiveLease = nil
			if _, err := kvSaveJSON(db, teamNoteKey(campaignID, note.ID), note); err != nil {
				c.JSON(500, gin.H{"error": "database_error"})
				return
			}
			if err := appendVersionRecord(db, campaignID, VersionRecord{
				ID:               fmt.Sprintf("ver_%d", time.Now().UnixNano()),
				CampaignID:       campaignID,
				DocumentType:     "team_note",
				DocumentID:       note.ID,
				Action:           "restore_copy",
				Summary:          fmt.Sprintf("恢复团队笔记副本 %s", note.Title),
				OperatorUserID:   userID,
				OperatorUsername: username,
				CreatedAt:        now,
				Snapshot:         toGenericMap(note),
			}); err != nil {
				c.JSON(500, gin.H{"error": "database_error"})
				return
			}
			c.JSON(200, gin.H{"createdId": note.ID})
		default:
			c.JSON(400, gin.H{"error": "unsupported_restore"})
		}
	})
}
