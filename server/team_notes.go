package main

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type TeamNoteDoc struct {
	ID            string         `json:"id"`
	CampaignID    string         `json:"campaignId"`
	Title         string         `json:"title"`
	Content       string         `json:"content"`
	CreatedBy     string         `json:"createdBy"`
	CreatedByName string         `json:"createdByName"`
	UpdatedBy     string         `json:"updatedBy"`
	UpdatedByName string         `json:"updatedByName"`
	CreatedAt     int64          `json:"createdAt"`
	UpdatedAt     int64          `json:"updatedAt"`
	Version       int            `json:"version"`
	SortOrder     int64          `json:"sortOrder"`
	SortLocked    bool           `json:"sortLocked"`
	ActiveLease   *TeamNoteLease `json:"activeLease,omitempty"`
}

func teamNoteKey(campaignID, noteID string) string {
	return "campaign:" + campaignID + ":team:" + noteID
}

func normalizeTeamNoteSortOrder(note TeamNoteDoc) int64 {
	if note.SortOrder > 0 {
		return note.SortOrder
	}
	return note.UpdatedAt * 1000
}

func sortTeamNotes(notes []TeamNoteDoc) {
	sort.SliceStable(notes, func(i, j int) bool {
		left := normalizeTeamNoteSortOrder(notes[i])
		right := normalizeTeamNoteSortOrder(notes[j])
		if left != right {
			return left > right
		}
		return notes[i].UpdatedAt > notes[j].UpdatedAt
	})
}

func registerTeamNoteRoutes(campaignAPI *gin.RouterGroup, db *gorm.DB) {
	campaignAPI.GET("/:campaignId/team-notes", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		userID, username := requestUser(c)
		if campaignID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		if _, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username); !accessOK {
			return
		}
		var items []KV
		if err := db.Where("key LIKE ?", teamNoteKey(campaignID, "")+"%").Find(&items).Error; err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		notes := make([]TeamNoteDoc, 0, len(items))
		for _, item := range items {
			var note TeamNoteDoc
			if err := json.Unmarshal([]byte(item.Value), &note); err != nil {
				continue
			}
			if leaseExpired(note.ActiveLease) {
				note.ActiveLease = nil
			}
			note.SortOrder = normalizeTeamNoteSortOrder(note)
			notes = append(notes, note)
		}
		sortTeamNotes(notes)
		c.JSON(200, notes)
	})

	campaignAPI.POST("/:campaignId/team-notes", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		userID, username := requestUser(c)
		if campaignID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		if _, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username); !accessOK {
			return
		}
		var body struct {
			Title string `json:"title"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		defer lockCollaboration(campaignID)()
		now := time.Now().UnixMilli()
		noteID := fmt.Sprintf("tn_%d", time.Now().UnixNano())
		note := TeamNoteDoc{
			ID:            noteID,
			CampaignID:    campaignID,
			Title:         strings.TrimSpace(body.Title),
			Content:       "",
			CreatedBy:     userID,
			CreatedByName: username,
			UpdatedBy:     userID,
			UpdatedByName: username,
			CreatedAt:     now,
			UpdatedAt:     now,
			Version:       1,
			SortOrder:     now * 1000,
		}
		if note.Title == "" {
			note.Title = "新的团队笔记"
		}
		if _, err := kvSaveJSON(db, teamNoteKey(campaignID, noteID), note); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		if err := appendVersionRecord(db, campaignID, VersionRecord{
			ID:               fmt.Sprintf("ver_%d", time.Now().UnixNano()),
			CampaignID:       campaignID,
			DocumentType:     "team_note",
			DocumentID:       note.ID,
			Action:           "create",
			Summary:          fmt.Sprintf("创建团队笔记 %s", note.Title),
			OperatorUserID:   userID,
			OperatorUsername: username,
			CreatedAt:        now,
			Snapshot:         toGenericMap(note),
		}); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, note)
	})

	campaignAPI.PUT("/:campaignId/team-notes/order", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		userID, username := requestUser(c)
		if campaignID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		if _, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username); !accessOK {
			return
		}
		var body struct {
			OrderedIDs []string `json:"orderedIds"`
		}
		if err := c.ShouldBindJSON(&body); err != nil || len(body.OrderedIDs) == 0 {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		defer lockCollaboration(campaignID)()
		seen := make(map[string]bool, len(body.OrderedIDs))
		notes := make([]TeamNoteDoc, 0, len(body.OrderedIDs))
		baseOrder := time.Now().UnixMilli() * 1000
		for index, noteID := range body.OrderedIDs {
			noteID = strings.TrimSpace(noteID)
			if noteID == "" || seen[noteID] {
				c.JSON(400, gin.H{"error": "invalid_payload"})
				return
			}
			seen[noteID] = true
			var note TeamNoteDoc
			ok, _, err := kvLoadJSON(db, teamNoteKey(campaignID, noteID), &note)
			if err != nil {
				c.JSON(500, gin.H{"error": "database_error"})
				return
			}
			if !ok {
				c.JSON(409, gin.H{"error": "note_list_changed"})
				return
			}
			note.SortOrder = baseOrder + int64(len(body.OrderedIDs)-index)
			if leaseExpired(note.ActiveLease) {
				note.ActiveLease = nil
			}
			notes = append(notes, note)
		}
		for _, note := range notes {
			if _, err := kvSaveJSON(db, teamNoteKey(campaignID, note.ID), note); err != nil {
				c.JSON(500, gin.H{"error": "database_error"})
				return
			}
		}
		sortTeamNotes(notes)
		c.JSON(200, notes)
	})

	campaignAPI.PUT("/:campaignId/team-notes/:noteId/order-lock", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		noteID := strings.TrimSpace(c.Param("noteId"))
		userID, username := requestUser(c)
		if campaignID == "" || noteID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		if _, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username); !accessOK {
			return
		}
		var body struct {
			Locked *bool `json:"locked"`
		}
		if err := c.ShouldBindJSON(&body); err != nil || body.Locked == nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		defer lockCollaboration(campaignID)()
		var note TeamNoteDoc
		ok, _, err := kvLoadJSON(db, teamNoteKey(campaignID, noteID), &note)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		if !ok {
			c.JSON(404, gin.H{"error": "not_found"})
			return
		}
		note.SortOrder = normalizeTeamNoteSortOrder(note)
		note.SortLocked = *body.Locked
		if _, err := kvSaveJSON(db, teamNoteKey(campaignID, noteID), note); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, note)
	})

	campaignAPI.PUT("/:campaignId/team-notes/:noteId", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		noteID := strings.TrimSpace(c.Param("noteId"))
		userID, username := requestUser(c)
		if campaignID == "" || noteID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		cfg, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !accessOK {
			return
		}
		role := memberRole(cfg, userID)
		var body struct {
			Title           string `json:"title"`
			Content         string `json:"content"`
			ExpectedVersion *int   `json:"expectedVersion"`
			LeaseStartedAt  *int64 `json:"leaseStartedAt"`
		}
		bindErr := c.ShouldBindJSON(&body)
		defer lockCollaboration(campaignID)()
		var note TeamNoteDoc
		ok, _, err := kvLoadJSON(db, teamNoteKey(campaignID, noteID), &note)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		if !ok {
			c.JSON(404, gin.H{"error": "not_found"})
			return
		}
		if leaseExpired(note.ActiveLease) {
			note.ActiveLease = nil
		}
		if note.ActiveLease != nil && note.ActiveLease.UserID != userID {
			c.JSON(409, gin.H{"error": "lease_conflict", "activeLease": note.ActiveLease})
			return
		}
		if bindErr != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		if body.ExpectedVersion != nil && *body.ExpectedVersion != note.Version {
			c.JSON(409, gin.H{
				"error":      "version_conflict",
				"version":    note.Version,
				"remoteNote": note,
			})
			return
		}
		if body.LeaseStartedAt != nil && !matchesEditingLease(note.ActiveLease, userID, body.LeaseStartedAt) {
			c.JSON(409, gin.H{"error": "lease_missing"})
			return
		}
		now := time.Now().UnixMilli()
		note.Title = strings.TrimSpace(body.Title)
		if note.Title == "" {
			note.Title = "新的团队笔记"
		}
		note.Content = body.Content
		note.UpdatedBy = userID
		note.UpdatedByName = username
		note.UpdatedAt = now
		note.Version++
		if !note.SortLocked {
			note.SortOrder = now * 1000
		} else {
			note.SortOrder = normalizeTeamNoteSortOrder(note)
		}
		if role == campaignRolePL || note.ActiveLease != nil {
			note.ActiveLease = renewEditingLease(note.ActiveLease, userID, username, role, now)
		}
		if _, err := kvSaveJSON(db, teamNoteKey(campaignID, noteID), note); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		if err := appendVersionRecord(db, campaignID, VersionRecord{
			ID:               fmt.Sprintf("ver_%d", time.Now().UnixNano()),
			CampaignID:       campaignID,
			DocumentType:     "team_note",
			DocumentID:       note.ID,
			Action:           "update",
			Summary:          fmt.Sprintf("更新团队笔记 %s", note.Title),
			OperatorUserID:   userID,
			OperatorUsername: username,
			CreatedAt:        now,
			Snapshot:         toGenericMap(note),
		}); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, note)
	})

	campaignAPI.DELETE("/:campaignId/team-notes/:noteId", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		noteID := strings.TrimSpace(c.Param("noteId"))
		userID, username := requestUser(c)
		if campaignID == "" || noteID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		cfg, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !accessOK {
			return
		}
		role := memberRole(cfg, userID)
		defer lockCollaboration(campaignID)()
		var note TeamNoteDoc
		ok, _, err := kvLoadJSON(db, teamNoteKey(campaignID, noteID), &note)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		if !ok {
			c.Status(204)
			return
		}
		if !isCampaignManagerRole(role) && note.CreatedBy != userID {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		if note.ActiveLease != nil && note.ActiveLease.UserID != userID && !leaseExpired(note.ActiveLease) {
			c.JSON(409, gin.H{"error": "lease_conflict", "activeLease": note.ActiveLease})
			return
		}
		if err := db.Delete(&KV{}, "key = ?", teamNoteKey(campaignID, noteID)).Error; err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		if err := appendVersionRecord(db, campaignID, VersionRecord{
			ID:               fmt.Sprintf("ver_%d", time.Now().UnixNano()),
			CampaignID:       campaignID,
			DocumentType:     "team_note",
			DocumentID:       note.ID,
			Action:           "delete",
			Summary:          fmt.Sprintf("删除团队笔记 %s", note.Title),
			OperatorUserID:   userID,
			OperatorUsername: username,
			CreatedAt:        time.Now().UnixMilli(),
			Snapshot:         toGenericMap(note),
		}); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.Status(204)
	})

	campaignAPI.POST("/:campaignId/team-notes/:noteId/lease/start", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		noteID := strings.TrimSpace(c.Param("noteId"))
		userID, username := requestUser(c)
		if campaignID == "" || noteID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		cfg, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !accessOK {
			return
		}
		role := memberRole(cfg, userID)
		defer lockCollaboration(campaignID)()
		var note TeamNoteDoc
		ok, _, err := kvLoadJSON(db, teamNoteKey(campaignID, noteID), &note)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		if !ok {
			c.JSON(404, gin.H{"error": "not_found"})
			return
		}
		if note.ActiveLease != nil && note.ActiveLease.UserID != userID && !leaseExpired(note.ActiveLease) {
			c.JSON(409, gin.H{"error": "lease_conflict", "activeLease": note.ActiveLease})
			return
		}
		now := time.Now().UnixMilli()
		note.ActiveLease = renewEditingLease(nil, userID, username, role, now)
		if _, err := kvSaveJSON(db, teamNoteKey(campaignID, noteID), note); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, note)
	})

	campaignAPI.POST("/:campaignId/team-notes/:noteId/lease/refresh", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		noteID := strings.TrimSpace(c.Param("noteId"))
		userID, username := requestUser(c)
		if campaignID == "" || noteID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		cfg, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username)
		if !accessOK {
			return
		}
		role := memberRole(cfg, userID)
		var body struct {
			Role           string `json:"role"`
			LeaseStartedAt *int64 `json:"leaseStartedAt"`
		}
		bindErr := c.ShouldBindJSON(&body)
		defer lockCollaboration(campaignID)()
		var note TeamNoteDoc
		ok, _, err := kvLoadJSON(db, teamNoteKey(campaignID, noteID), &note)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		if !ok {
			c.JSON(404, gin.H{"error": "not_found"})
			return
		}
		if bindErr != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		if !matchesEditingLease(note.ActiveLease, userID, body.LeaseStartedAt) {
			c.JSON(409, gin.H{"error": "lease_missing"})
			return
		}
		now := time.Now().UnixMilli()
		note.ActiveLease = renewEditingLease(note.ActiveLease, userID, username, role, now)
		if _, err := kvSaveJSON(db, teamNoteKey(campaignID, noteID), note); err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		c.JSON(200, note)
	})

	campaignAPI.POST("/:campaignId/team-notes/:noteId/lease/end", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		noteID := strings.TrimSpace(c.Param("noteId"))
		userID, username := requestUser(c)
		if campaignID == "" || noteID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		if _, accessOK := loadCampaignConfigForRequest(c, db, campaignID, userID, username); !accessOK {
			return
		}
		var body struct {
			LeaseStartedAt *int64 `json:"leaseStartedAt"`
		}
		bindErr := c.ShouldBindJSON(&body)
		defer lockCollaboration(campaignID)()
		var note TeamNoteDoc
		ok, _, err := kvLoadJSON(db, teamNoteKey(campaignID, noteID), &note)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		if !ok {
			c.Status(204)
			return
		}
		if bindErr != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		if note.ActiveLease != nil && note.ActiveLease.UserID == userID {
			if body.LeaseStartedAt != nil && *body.LeaseStartedAt != note.ActiveLease.StartedAt {
				c.JSON(409, gin.H{"error": "lease_missing"})
				return
			}
			note.ActiveLease = nil
			if _, err := kvSaveJSON(db, teamNoteKey(campaignID, noteID), note); err != nil {
				c.JSON(500, gin.H{"error": "database_error"})
				return
			}
		}
		c.Status(204)
	})
}
