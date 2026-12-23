package main

import (
	"encoding/json"
	"strings"
	"time"

	"gorm.io/gorm"
)

type V2CampaignBundle struct {
	ID             string           `json:"id"`
	Meta           map[string]any   `json:"meta"`
	Notes          string           `json:"notes"`
	Characters     []map[string]any `json:"characters"`
	Locations      []map[string]any `json:"locations"`
	Organizations  []map[string]any `json:"organizations"`
	Events         []map[string]any `json:"events"`
	Clues          []map[string]any `json:"clues"`
	Timelines      []map[string]any `json:"timelines"`
	Monsters       []map[string]any `json:"monsters"`
	SessionTasks   []map[string]any `json:"sessionTasks"`
	GameSessions   []map[string]any `json:"gameSessions"`
	RelationGraphs []map[string]any `json:"relationGraphs"`
	MindMaps       []map[string]any `json:"mindMaps"`
}

type V2CampaignBundleResponse struct {
	CampaignID string           `json:"campaignId"`
	Version    int              `json:"version"`
	Bundle     V2CampaignBundle `json:"bundle"`
	Redacted   bool             `json:"redacted"`
	WriteToken string           `json:"writeToken,omitempty"`
}

type V2CampaignBundleUpdateRequest struct {
	ExpectedVersion int              `json:"expectedVersion"`
	WriteToken      string           `json:"writeToken"`
	Bundle          V2CampaignBundle `json:"bundle"`
}

type V2BundleConflictError struct {
	Current V2CampaignBundleResponse
}

func (e *V2BundleConflictError) Error() string {
	return "conflict"
}

var v2DocumentTypeOrder = []string{
	"campaign_meta",
	"notes",
	"characters",
	"locations",
	"organizations",
	"events",
	"clues",
	"timelines",
	"monsters",
	"session_tasks",
	"game_sessions",
	"relation_graphs",
	"mind_maps",
}

func defaultV2Bundle(campaignID string) V2CampaignBundle {
	now := time.Now().UnixMilli()
	return V2CampaignBundle{
		ID: campaignID,
		Meta: map[string]any{
			"formatVersion": "2.0",
			"schemaVersion": 2,
			"projectName":   "新模组",
			"lastModified":  now,
			"description":   "",
		},
		Notes:          "",
		Characters:     []map[string]any{},
		Locations:      []map[string]any{},
		Organizations:  []map[string]any{},
		Events:         []map[string]any{},
		Clues:          []map[string]any{},
		Timelines:      []map[string]any{},
		Monsters:       []map[string]any{},
		SessionTasks:   []map[string]any{},
		GameSessions:   []map[string]any{},
		RelationGraphs: []map[string]any{},
		MindMaps:       []map[string]any{},
	}
}

func bundleDocumentID(campaignID, docType string) string {
	return campaignID + ":" + docType
}

func loadDocumentJSON(db *gorm.DB, campaignID, docType string, out any) (*V2CampaignDocument, error) {
	var doc V2CampaignDocument
	err := db.First(&doc, "campaign_id = ? AND document_type = ?", campaignID, docType).Error
	if err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, nil
		}
		return nil, err
	}
	if err := json.Unmarshal([]byte(doc.ContentJSON), out); err != nil {
		return nil, err
	}
	return &doc, nil
}

func toMapSlice(value any) []map[string]any {
	bytes, err := json.Marshal(value)
	if err != nil {
		return []map[string]any{}
	}
	var result []map[string]any
	if err := json.Unmarshal(bytes, &result); err != nil {
		return []map[string]any{}
	}
	if result == nil {
		return []map[string]any{}
	}
	return result
}

func (bundle *V2CampaignBundle) fields() map[string]any {
	return map[string]any{
		"campaign_meta": &bundle.Meta, "notes": &bundle.Notes,
		"characters": &bundle.Characters, "locations": &bundle.Locations,
		"organizations": &bundle.Organizations, "events": &bundle.Events,
		"clues": &bundle.Clues, "timelines": &bundle.Timelines, "monsters": &bundle.Monsters,
		"session_tasks": &bundle.SessionTasks, "game_sessions": &bundle.GameSessions,
		"relation_graphs": &bundle.RelationGraphs, "mind_maps": &bundle.MindMaps,
	}
}

func readBundleDocuments(db *gorm.DB, campaignID string) (V2CampaignBundleResponse, map[string]V2CampaignDocument, error) {
	result := V2CampaignBundleResponse{CampaignID: campaignID, Version: 1, Bundle: defaultV2Bundle(campaignID)}
	var rows []V2CampaignDocument
	if err := db.Where("campaign_id = ? AND document_type IN ?", campaignID, v2DocumentTypeOrder).Find(&rows).Error; err != nil {
		return V2CampaignBundleResponse{}, nil, err
	}
	fields := result.Bundle.fields()
	docs := make(map[string]V2CampaignDocument, len(rows))
	for _, doc := range rows {
		if err := json.Unmarshal([]byte(doc.ContentJSON), fields[doc.DocumentType]); err != nil {
			return V2CampaignBundleResponse{}, nil, err
		}
		docs[doc.DocumentType] = doc
		result.Version = maxInt(result.Version, doc.Version)
	}
	return result, docs, nil
}

func loadV2CampaignBundle(db *gorm.DB, campaignID string) (V2CampaignBundleResponse, error) {
	result, _, err := readBundleDocuments(db, campaignID)
	return result, err
}

func redactV2CampaignBundleForPL(response V2CampaignBundleResponse) V2CampaignBundleResponse {
	response.Redacted = true
	response.WriteToken = ""
	meta := make(map[string]any, len(response.Bundle.Meta))
	for key, value := range response.Bundle.Meta {
		if key != "entityTemplates" {
			meta[key] = value
		}
	}
	response.Bundle.Meta = meta
	response.Bundle.Notes = ""
	response.Bundle.Characters = []map[string]any{}
	response.Bundle.Locations = []map[string]any{}
	response.Bundle.Organizations = []map[string]any{}
	response.Bundle.Events = []map[string]any{}
	response.Bundle.Clues = []map[string]any{}
	response.Bundle.Timelines = []map[string]any{}
	response.Bundle.Monsters = []map[string]any{}
	response.Bundle.SessionTasks = []map[string]any{}
	response.Bundle.GameSessions = redactGameSessionsForPL(response.Bundle.GameSessions)
	response.Bundle.RelationGraphs = []map[string]any{}
	response.Bundle.MindMaps = []map[string]any{}
	return response
}

func redactGameSessionsForPL(sessions []map[string]any) []map[string]any {
	redacted := make([]map[string]any, 0, len(sessions))
	for _, session := range sessions {
		publishedAt, ok := positiveNumber(session["playerRecapPublishedAt"])
		if !ok || stringField(session, "status") != "completed" || strings.TrimSpace(stringField(session, "playerRecap")) == "" {
			continue
		}

		redacted = append(redacted, map[string]any{
			"id":                     stringField(session, "id"),
			"title":                  stringField(session, "title"),
			"sessionNumber":          numberField(session, "sessionNumber"),
			"scheduledAt":            stringField(session, "scheduledAt"),
			"inWorldDate":            stringField(session, "inWorldDate"),
			"status":                 stringField(session, "status"),
			"summary":                "",
			"goals":                  []map[string]any{},
			"agenda":                 []map[string]any{},
			"resourceRefs":           []map[string]any{},
			"taskIds":                []string{},
			"participantUserIds":     []string{},
			"liveNotes":              "",
			"unresolvedItems":        "",
			"gmSummary":              "",
			"playerRecap":            stringField(session, "playerRecap"),
			"playerRecapPublishedAt": publishedAt,
			"createdAt":              numberField(session, "createdAt"),
			"updatedAt":              numberField(session, "updatedAt"),
		})
	}
	return redacted
}

func stringField(value map[string]any, key string) string {
	result, _ := value[key].(string)
	return result
}

func numberField(value map[string]any, key string) any {
	if result, ok := positiveNumber(value[key]); ok {
		return result
	}
	return 0
}

func positiveNumber(value any) (any, bool) {
	switch number := value.(type) {
	case int:
		return number, number > 0
	case int64:
		return number, number > 0
	case float64:
		return number, number > 0
	default:
		return nil, false
	}
}

func saveV2CampaignDocument(tx *gorm.DB, campaignID, docType string, content any, version int) error {
	var existing V2CampaignDocument
	err := tx.First(&existing, "campaign_id = ? AND document_type = ?", campaignID, docType).Error
	if err != nil && err != gorm.ErrRecordNotFound {
		return err
	}
	_, err = writeCampaignDocument(tx, campaignID, docType, content, version, existing, false)
	return err
}

func writeCampaignDocument(tx *gorm.DB, campaignID, docType string, content any, version int, doc V2CampaignDocument, skipUnchanged bool) (bool, error) {
	payload, err := json.Marshal(content)
	if err != nil {
		return false, err
	}
	if doc.ID == "" {
		doc = V2CampaignDocument{ID: bundleDocumentID(campaignID, docType), CampaignID: campaignID, DocumentType: docType, SchemaVersion: 2}
	} else {
		if skipUnchanged && doc.ContentJSON == string(payload) {
			return false, nil
		}
		if err := recycleRemovedEntities(tx, campaignID, docType, doc.ContentJSON, content); err != nil {
			return false, err
		}
	}
	doc.Version = version
	doc.ContentJSON = string(payload)
	return true, tx.Save(&doc).Error
}

func saveV2CampaignBundle(db *gorm.DB, campaignID string, request V2CampaignBundleUpdateRequest) (V2CampaignBundleResponse, error) {
	request.Bundle.ID = campaignID
	var saved V2CampaignBundleResponse
	err := db.Transaction(func(tx *gorm.DB) error {
		current, docs, err := readBundleDocuments(tx, campaignID)
		if err != nil {
			return err
		}
		if request.ExpectedVersion > 0 && request.ExpectedVersion != current.Version {
			return &V2BundleConflictError{Current: current}
		}
		nextVersion := current.Version + 1
		fields := request.Bundle.fields()
		changed := false
		for _, kind := range v2DocumentTypeOrder {
			written, err := writeCampaignDocument(tx, campaignID, kind, fields[kind], nextVersion, docs[kind], true)
			if err != nil {
				return err
			}
			changed = changed || written
		}
		// An acknowledged save always advances the optimistic concurrency token.
		if !changed {
			if err := tx.Model(&V2CampaignDocument{}).Where("id = ?", docs["campaign_meta"].ID).UpdateColumn("version", nextVersion).Error; err != nil {
				return err
			}
		}
		saved = V2CampaignBundleResponse{CampaignID: campaignID, Version: nextVersion, Bundle: request.Bundle}
		return nil
	})
	if err != nil {
		return V2CampaignBundleResponse{}, err
	}
	return saved, nil
}
