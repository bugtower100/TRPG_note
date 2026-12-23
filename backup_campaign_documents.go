package main

import (
	"strings"

	"github.com/google/uuid"
	"gorm.io/gorm"
)

// These documents are stored separately from the regular campaign bundle.
// An absent section in a v1 backup must never clear them on overwrite.
type backupCampaignDocuments struct {
	CharacterSheets []CharacterSheetDocument     `json:"characterSheets"`
	LocationMaps    []LocationMap                `json:"locationMaps"`
	MapDrawings     []LocationMapDrawingDocument `json:"mapDrawings"`
	Shares          []SharedEntityRecord         `json:"shares"`
	Versions        []VersionRecord              `json:"versions"`
}

func loadBackupCampaignDocuments(db *gorm.DB, campaignID string) (*backupCampaignDocuments, error) {
	sheets, err := loadAllCharacterSheets(db, campaignID)
	if err != nil {
		return nil, err
	}
	// Reading a backup must not initialize a map document for a campaign without maps.
	var maps LocationMapDocument
	if _, err := loadDocumentJSON(db, campaignID, locationMapsDocumentType, &maps); err != nil {
		return nil, err
	}
	if maps.Maps == nil {
		maps.Maps = []LocationMap{}
	}
	docs := &backupCampaignDocuments{CharacterSheets: sheets, LocationMaps: maps.Maps, MapDrawings: []LocationMapDrawingDocument{}}
	docs.Shares, err = loadShareIndex(db, campaignID)
	if err != nil {
		return nil, err
	}
	docs.Versions, err = loadVersionIndex(db, campaignID)
	if err != nil {
		return nil, err
	}
	for i := range docs.Shares {
		docs.Shares[i].ActiveLease = nil
	}
	for _, v := range docs.Versions {
		delete(v.Snapshot, "activeLease")
		delete(v.PreviousSnapshot, "activeLease")
	}
	for _, item := range maps.Maps {
		var drawing LocationMapDrawingDocument
		stored, err := loadDocumentJSON(db, campaignID, locationMapDrawingDocumentType(item.ID), &drawing)
		if err != nil {
			return nil, err
		}
		if stored != nil {
			docs.MapDrawings = append(docs.MapDrawings, drawing)
		}
	}
	if !docs.valid() {
		return nil, gorm.ErrInvalidData
	}
	return docs, nil
}

func (docs *backupCampaignDocuments) valid() bool {
	if docs == nil || docs.CharacterSheets == nil || docs.LocationMaps == nil || docs.MapDrawings == nil || docs.Shares == nil || docs.Versions == nil {
		return false
	}
	sheets := make(map[string]bool, len(docs.CharacterSheets))
	for _, sheet := range docs.CharacterSheets {
		if strings.TrimSpace(sheet.ID) == "" || sheets[sheet.ID] {
			return false
		}
		sheets[sheet.ID] = true
	}
	maps := make(map[string]bool, len(docs.LocationMaps))
	for _, item := range docs.LocationMaps {
		if strings.TrimSpace(item.ID) == "" || maps[item.ID] {
			return false
		}
		maps[item.ID] = true
	}
	for _, drawing := range docs.MapDrawings {
		if !maps[drawing.MapID] {
			return false
		}
		delete(maps, drawing.MapID)
	}
	return true
}

func (docs *backupCampaignDocuments) restore(tx *gorm.DB, campaignID, userID, username string, now int64, campaignData any) error {
	if err := docs.restoreCollaboration(tx, campaignID, userID, username); err != nil {
		return err
	}
	// Keep map IDs scoped to the campaign. Sheet primary keys are global, so only
	// an existing sheet from this specific campaign may retain its original ID.
	scope := tx.Where("campaign_id = ? AND (document_type IN ? OR instr(document_type, ?) = 1)",
		campaignID, []string{characterSheetDocumentType, locationMapsDocumentType}, locationMapDrawingDocumentPrefix)
	var previous []V2CampaignDocument
	if err := scope.Session(&gorm.Session{}).Select("id", "version").Find(&previous).Error; err != nil {
		return err
	}
	versions := make(map[string]int, len(previous))
	for _, doc := range previous {
		versions[doc.ID] = doc.Version
	}
	currentSheets := make(map[string]CharacterSheetDocument)
	if len(previous) > 0 && len(docs.CharacterSheets) > 0 {
		sheets, err := loadAllCharacterSheets(tx, campaignID)
		if err != nil {
			return err
		}
		for _, sheet := range sheets {
			currentSheets[sheet.ID] = sheet
		}
	}
	if len(previous) > 0 {
		if err := scope.Delete(&V2CampaignDocument{}).Error; err != nil {
			return err
		}
	}
	sheetIDs := make(map[string]string)
	for _, sheet := range docs.CharacterSheets {
		sheet.CampaignID, sheet.Version = campaignID, versions[characterSheetRowID(sheet.ID)]+1
		sheet.UpdatedBy, sheet.UpdatedByName, sheet.UpdatedAt = userID, username, now
		sheet.AssignedUserIDs = nil
		if current, exists := currentSheets[sheet.ID]; exists {
			sheet.OwnerUserID, sheet.OwnerUsername = current.OwnerUserID, current.OwnerUsername
			sheet.MemberPermissions, sheet.Visibility = current.MemberPermissions, current.Visibility
		} else {
			next := uuid.NewString()
			sheetIDs[sheet.ID] = next
			sheet.ID = next
			sheet.OwnerUserID, sheet.OwnerUsername = userID, username
			sheet.MemberPermissions, sheet.Visibility = nil, "owner_only"
		}
		if err := saveCharacterSheet(tx, sheet); err != nil {
			return err
		}
	}
	root, _ := campaignData.(map[string]any)
	sessions, _ := root["gameSessions"].([]any)
	for _, raw := range sessions {
		session, _ := raw.(map[string]any)
		refs, _ := session["resourceRefs"].([]any)
		for _, value := range refs {
			ref, _ := value.(map[string]any)
			if newID := sheetIDs[stringFromAny(ref["entityId"])]; ref["entityType"] == "characterSheets" && newID != "" {
				ref["entityId"] = newID
			}
		}
	}
	maps := defaultLocationMapDocument(campaignID, userID, username)
	maps.Maps = docs.LocationMaps
	maps.Version = versions[bundleDocumentID(campaignID, locationMapsDocumentType)] + 1
	if err := saveV2CampaignDocument(tx, campaignID, locationMapsDocumentType, maps, maps.Version); err != nil {
		return err
	}
	for _, drawing := range docs.MapDrawings {
		docType := locationMapDrawingDocumentType(drawing.MapID)
		drawing.CampaignID = campaignID
		drawing.Version = versions[bundleDocumentID(campaignID, docType)] + 1
		drawing.UpdatedBy, drawing.UpdatedByName, drawing.UpdatedAt = userID, username, now
		drawing.AppliedOperationIDs = nil
		if err := saveV2CampaignDocument(tx, campaignID, docType, drawing, drawing.Version); err != nil {
			return err
		}
	}
	return nil
}

func (docs *backupCampaignDocuments) restoreCollaboration(tx *gorm.DB, campaignID, userID, username string) error {
	current, err := loadShareIndex(tx, campaignID)
	if err != nil {
		return err
	}
	byID := make(map[string]SharedEntityRecord, len(current))
	for _, record := range current {
		byID[record.ID] = record
	}
	for i := range docs.Shares {
		share := &docs.Shares[i]
		share.CampaignID, share.ActiveLease = campaignID, nil
		local, ok := byID[share.ID]
		// Only an unchanged local grant may survive. A restored copy cannot reopen
		// access for a previous recipient or increase their permission.
		if ok && local.TargetUserID == share.TargetUserID && local.EntityID == share.EntityID &&
			local.EntityType == share.EntityType && local.Scope == share.Scope && local.ScopeID == share.ScopeID {
			share.TargetUsername, share.Permission = local.TargetUsername, local.Permission
			share.Version = local.Version + 1
		} else {
			share.TargetUserID, share.TargetUsername, share.Permission = userID, username, "read"
			share.SourceOwnerUserID, share.SourceOwnerUsername = userID, username
		}
	}
	for i := range docs.Versions {
		v := &docs.Versions[i]
		v.CampaignID = campaignID
		for _, snapshot := range []map[string]any{v.Snapshot, v.PreviousSnapshot} {
			if snapshot == nil {
				continue
			}
			snapshot["campaignId"] = campaignID
			delete(snapshot, "activeLease")
			if v.DocumentType == "shared_entity" {
				// Restoring a historical snapshot as a copy must not re-share it.
				snapshot["targetUserId"], snapshot["targetUsername"], snapshot["permission"] = userID, username, "read"
			}
		}
	}
	if err := saveShareIndex(tx, campaignID, docs.Shares); err != nil {
		return err
	}
	_, err = kvSaveJSON(tx, versionIndexKey(campaignID), docs.Versions)
	return err
}
