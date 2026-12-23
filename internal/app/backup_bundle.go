package app

import (
	"archive/zip"
	"btr/internal/resource"
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/url"
	"os"
	pathpkg "path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

const (
	backupBundleFormat        = "trpg-note-backup"
	backupBundleSchemaVersion = 2
)

var resourceURLPattern = regexp.MustCompile(`(?:https?:\/\/[^/\s)"'<>]+)?\/api\/resources\/file\/([^\s)"'<>]+)`)

type storedCampaignSummary struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Description   string `json:"description"`
	LastModified  int64  `json:"lastModified"`
	OwnerID       string `json:"ownerId"`
	Visibility    string `json:"visibility,omitempty"`
	SchemaVersion int    `json:"schemaVersion,omitempty"`
}

type backupManifest struct {
	Format              string `json:"format"`
	BundleSchemaVersion int    `json:"bundleSchemaVersion"`
	AppVersion          string `json:"appVersion"`
	ExportType          string `json:"exportType"`
	ExportedAt          int64  `json:"exportedAt"`
	ExportedByUserID    string `json:"exportedByUserId"`
	ExportedByUsername  string `json:"exportedByUsername"`
	CampaignCount       int    `json:"campaignCount"`
	ContainsConfig      bool   `json:"containsConfig"`
	ContainsTeamNotes   bool   `json:"containsTeamNotes"`
	ContainsTaskBoard   bool   `json:"containsTaskBoard"`
	ContainsAssets      bool   `json:"containsAssets"`
}

type backupCampaignBundle struct {
	OriginalCampaignID string                   `json:"originalCampaignId"`
	CampaignData       any                      `json:"campaignData"`
	CampaignDocuments  *backupCampaignDocuments `json:"campaignDocuments,omitempty"`
	Config             *CampaignConfigDoc       `json:"config,omitempty"`
	TeamNotes          []TeamNoteDoc            `json:"teamNotes,omitempty"`
	TaskBoard          *SessionTaskBoardDoc     `json:"taskBoard,omitempty"`
	RecycleBin         *RecycleBinDocument      `json:"recycleBin,omitempty"`
	Documents          []packageDocument        `json:"documents,omitempty"`
}

type backupBundle struct {
	Campaigns []backupCampaignBundle `json:"campaigns"`
}

type backupPreviewCampaign struct {
	OriginalCampaignID   string            `json:"originalCampaignId"`
	Name                 string            `json:"name"`
	Description          string            `json:"description"`
	CollectionCounts     map[string]int    `json:"collectionCounts"`
	TeamNoteCount        int               `json:"teamNoteCount"`
	TaskCount            int               `json:"taskCount"`
	AssetCount           int               `json:"assetCount"`
	Documents            []packageDocument `json:"documents,omitempty"`
	MissingDocumentCount int               `json:"missingDocumentCount,omitempty"`
	MatchedCampaignID    string            `json:"matchedCampaignId,omitempty"`
	MatchedCampaignName  string            `json:"matchedCampaignName,omitempty"`
}

type backupPreviewResponse struct {
	PreviewToken string                  `json:"previewToken,omitempty"`
	PackageType  string                  `json:"packageType"`
	Manifest     backupManifest          `json:"manifest"`
	FileName     string                  `json:"fileName"`
	Campaigns    []backupPreviewCampaign `json:"campaigns"`
}

func userStoragePrefix(userID string) string {
	return "trpg_u_" + strings.TrimSpace(userID) + "_"
}

func userCampaignIndexKey(userID string) string {
	return userStoragePrefix(userID) + "campaign_index"
}

func userCampaignKey(userID, campaignID string) string {
	return userStoragePrefix(userID) + "campaign_" + strings.TrimSpace(campaignID)
}

func loadStoredCampaignSummaries(db *gorm.DB, userID string) ([]storedCampaignSummary, error) {
	var items []storedCampaignSummary
	ok, _, err := kvLoadJSON(db, userCampaignIndexKey(userID), &items)
	if err != nil {
		return nil, err
	}
	if !ok {
		return []storedCampaignSummary{}, nil
	}
	return items, nil
}

// A promotion to assistant GM updates the live configuration, not necessarily
// the campaign_members index. Use the same candidates for export and restore.
func backupCampaignIndex(db *gorm.DB, userID string) (map[string]storedCampaignSummary, error) {
	var configs []KV
	if err := db.Where("key LIKE ?", "campaign:%:config").Find(&configs).Error; err != nil {
		return nil, err
	}
	var managed []string
	for _, row := range configs {
		var cfg CampaignConfigDoc
		if json.Unmarshal([]byte(row.Value), &cfg) == nil && row.Key == campaignConfigKey(cfg.CampaignID) &&
			isCampaignManagerRole(memberRole(cfg, userID)) {
			managed = append(managed, cfg.CampaignID)
		}
	}
	membership := db.Model(&V2CampaignMember{}).Select("campaign_id").Where("user_id = ?", userID)
	var campaigns []V2Campaign
	if err := db.Where("owner_user_id = ? OR id IN (?) OR id IN ?", userID, membership, managed).Find(&campaigns).Error; err != nil {
		return nil, err
	}
	index := make(map[string]storedCampaignSummary, len(campaigns))
	for _, campaign := range campaigns {
		index[campaign.ID] = storedCampaignSummary(toCampaignSummary(campaign))
	}
	return index, nil
}

func loadExportableCampaignSummaries(db *gorm.DB, userID string) ([]storedCampaignSummary, error) {
	legacyItems, err := loadStoredCampaignSummaries(db, userID)
	if err != nil {
		return nil, err
	}
	index, err := backupCampaignIndex(db, userID)
	if err != nil {
		return nil, err
	}

	for _, item := range legacyItems {
		if _, exists := index[item.ID]; !exists && strings.TrimSpace(item.ID) != "" {
			index[item.ID] = item
		}
	}
	merged := make([]storedCampaignSummary, 0, len(index))
	for _, item := range index {
		merged = append(merged, item)
	}
	sort.SliceStable(merged, func(i, j int) bool {
		if merged[i].LastModified == merged[j].LastModified {
			return merged[i].ID < merged[j].ID
		}
		return merged[i].LastModified > merged[j].LastModified
	})
	return merged, nil
}

func saveStoredCampaignSummaries(db *gorm.DB, userID string, items []storedCampaignSummary) error {
	_, err := kvSaveJSON(db, userCampaignIndexKey(userID), items)
	return err
}

func loadUserCampaignPayload(db *gorm.DB, userID, campaignID string) (any, error) {
	var raw any
	ok, _, err := kvLoadJSON(db, userCampaignKey(userID, campaignID), &raw)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, gorm.ErrRecordNotFound
	}
	return raw, nil
}

func buildLegacyCampaignDataFromV2(bundle V2CampaignBundle) map[string]any {
	return map[string]any{
		"id":             bundle.ID,
		"meta":           bundle.Meta,
		"notes":          bundle.Notes,
		"characters":     bundle.Characters,
		"locations":      bundle.Locations,
		"organizations":  bundle.Organizations,
		"events":         bundle.Events,
		"clues":          bundle.Clues,
		"timelines":      bundle.Timelines,
		"monsters":       bundle.Monsters,
		"sessionTasks":   bundle.SessionTasks,
		"gameSessions":   bundle.GameSessions,
		"relationGraphs": bundle.RelationGraphs,
		"mindMaps":       bundle.MindMaps,
	}
}

func loadCampaignPayloadForBackup(db *gorm.DB, userID, campaignID string) (any, error) {
	var campaign V2Campaign
	if err := db.First(&campaign, "id = ?", campaignID).Error; err == nil {
		bundle, loadErr := loadV2CampaignBundle(db, campaignID)
		if loadErr != nil {
			return nil, loadErr
		}
		return buildLegacyCampaignDataFromV2(bundle.Bundle), nil
	} else if err != gorm.ErrRecordNotFound {
		return nil, err
	}

	return loadUserCampaignPayload(db, userID, campaignID)
}

func loadCampaignConfigOptional(db *gorm.DB, campaignID string) (*CampaignConfigDoc, error) {
	var cfg CampaignConfigDoc
	ok, _, err := kvLoadJSON(db, campaignConfigKey(campaignID), &cfg)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, nil
	}
	return &cfg, nil
}

func backupManagerConfig(db *gorm.DB, userID, campaignID string) (*CampaignConfigDoc, error) {
	cfg, err := loadCampaignConfigOptional(db, campaignID)
	if err != nil {
		return nil, err
	}
	if cfg != nil {
		if cfg.OwnerUserID != userID && !isCampaignManagerRole(memberRole(*cfg, userID)) {
			return nil, errCampaignForbidden
		}
		return cfg, nil
	}
	// Older personal storage has no config. V2 campaigns without a config
	// still have an owner and must not fall back to membership alone.
	var campaign V2Campaign
	if err := db.First(&campaign, "id = ?", campaignID).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, nil
		}
		return nil, err
	}
	if campaign.OwnerUserID != userID {
		return nil, errCampaignForbidden
	}
	return nil, nil
}

func loadTeamNotesOptional(db *gorm.DB, campaignID string) ([]TeamNoteDoc, error) {
	var items []KV
	if err := db.Where("instr(key, ?) = 1", teamNoteKey(campaignID, "")).Find(&items).Error; err != nil {
		return nil, err
	}
	notes := make([]TeamNoteDoc, 0, len(items))
	for _, item := range items {
		var note TeamNoteDoc
		if err := json.Unmarshal([]byte(item.Value), &note); err != nil {
			return nil, err
		}
		note.ActiveLease = nil
		notes = append(notes, note)
	}
	sort.Slice(notes, func(i, j int) bool { return notes[i].UpdatedAt < notes[j].UpdatedAt })
	return notes, nil
}

func loadTaskBoardOptional(db *gorm.DB, campaignID string) (*SessionTaskBoardDoc, error) {
	var doc SessionTaskBoardDoc
	ok, _, err := kvLoadJSON(db, taskBoardKey(campaignID), &doc)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, nil
	}
	doc.ActiveLease = nil
	ensureTaskBoardPermissions(&doc)
	return &doc, nil
}

func buildBackupCampaignBundle(db *gorm.DB, userID, campaignID string) (backupCampaignBundle, error) {
	defer lockCollaboration(campaignID)()
	config, err := backupManagerConfig(db, userID, campaignID)
	if err != nil {
		return backupCampaignBundle{}, err
	}
	campaignData, err := loadCampaignPayloadForBackup(db, userID, campaignID)
	if err != nil {
		return backupCampaignBundle{}, err
	}
	documents, err := loadBackupCampaignDocuments(db, campaignID)
	if err != nil {
		return backupCampaignBundle{}, err
	}
	teamNotes, err := loadTeamNotesOptional(db, campaignID)
	if err != nil {
		return backupCampaignBundle{}, err
	}
	taskBoard, err := loadTaskBoardOptional(db, campaignID)
	if err != nil {
		return backupCampaignBundle{}, err
	}
	recycleBin, err := loadRecycleBin(db, campaignID)
	if err != nil {
		return backupCampaignBundle{}, err
	}
	pruneRecycleBin(&recycleBin)
	return backupCampaignBundle{
		OriginalCampaignID: campaignID,
		CampaignData:       campaignData,
		CampaignDocuments:  documents,
		Config:             config,
		TeamNotes:          teamNotes,
		TaskBoard:          taskBoard,
		RecycleBin:         &recycleBin,
	}, nil
}

func normalizeBackupResourceRef(raw string) (string, bool) {
	value := strings.TrimSpace(strings.ReplaceAll(raw, "\\", "/"))
	value = strings.TrimPrefix(value, "/")
	if value == "" {
		return "", false
	}
	cleaned := pathpkg.Clean(value)
	if cleaned == "." || cleaned == "" {
		return "", false
	}
	if cleaned != "graph_assets" && !strings.HasPrefix(cleaned, "graph_assets/") {
		return "", false
	}
	return cleaned, true
}

func decodeResourceURLPath(raw string) (string, bool) {
	trimmed := strings.Trim(strings.TrimSpace(raw), "`\"'")
	trimmed = strings.TrimPrefix(trimmed, "/")
	if trimmed == "" {
		return "", false
	}
	parts := strings.Split(trimmed, "/")
	decodedParts := make([]string, 0, len(parts))
	for _, part := range parts {
		if part == "" {
			continue
		}
		value, err := url.PathUnescape(part)
		if err != nil {
			value = part
		}
		decodedParts = append(decodedParts, value)
	}
	return normalizeBackupResourceRef(strings.Join(decodedParts, "/"))
}

func collectResourceRefsFromString(text string, refs map[string]struct{}) {
	if ref, ok := normalizeBackupResourceRef(text); ok {
		refs[ref] = struct{}{}
	}
	matches := resourceURLPattern.FindAllStringSubmatch(text, -1)
	for _, match := range matches {
		if len(match) < 2 {
			continue
		}
		if ref, ok := decodeResourceURLPath(match[1]); ok {
			refs[ref] = struct{}{}
		}
	}
}

func collectResourceRefsFromValue(value any, refs map[string]struct{}) {
	switch typed := value.(type) {
	case map[string]any:
		for _, item := range typed {
			collectResourceRefsFromValue(item, refs)
		}
	case []any:
		for _, item := range typed {
			collectResourceRefsFromValue(item, refs)
		}
	case string:
		collectResourceRefsFromString(typed, refs)
	}
}

func collectResourceRefsFromBundle(bundle backupBundle) ([]string, error) {
	payload, err := json.Marshal(bundle)
	if err != nil {
		return nil, err
	}
	var generic any
	if err := json.Unmarshal(payload, &generic); err != nil {
		return nil, err
	}
	refs := make(map[string]struct{})
	collectResourceRefsFromValue(generic, refs)
	result := make([]string, 0, len(refs))
	for ref := range refs {
		result = append(result, ref)
	}
	sort.Strings(result)
	return result, nil
}

func writeJSONZipEntry(zw *zip.Writer, name string, value any) error {
	writer, err := zw.Create(name)
	if err != nil {
		return err
	}
	encoder := json.NewEncoder(writer)
	encoder.SetIndent("", "  ")
	return encoder.Encode(value)
}

func writeTextZipEntry(zw *zip.Writer, name string, content string) error {
	writer, err := zw.Create(name)
	if err != nil {
		return err
	}
	_, err = writer.Write([]byte(content))
	return err
}

func writeAssetZipEntry(zw *zip.Writer, assetBaseDir string, ref string) (bool, error) {
	resolved, found := resource.ResolveResourceRef(assetBaseDir, ref)
	if !found {
		return false, nil
	}
	fullPath := resource.ResourceRefToFullPath(assetBaseDir, resolved)
	file, err := os.Open(fullPath)
	if err != nil {
		if os.IsNotExist(err) {
			return false, nil
		}
		return false, err
	}
	defer file.Close()
	writer, err := zw.Create(pathpkg.Join("assets", ref))
	if err != nil {
		return false, err
	}
	_, err = io.Copy(writer, file)
	if err != nil {
		return false, err
	}
	return true, nil
}

func exportBackupBundle(c *gin.Context, db *gorm.DB, assetBaseDir string, exportType string, userID string, username string, bundle backupBundle, includeAssets bool) {
	campaignIDs := make([]string, len(bundle.Campaigns))
	schemaVersion := backupBundleSchemaVersion
	for i := range bundle.Campaigns {
		campaignIDs[i] = bundle.Campaigns[i].OriginalCampaignID
		bundle.Campaigns[i].Documents = nil
		if bundle.Campaigns[i].CampaignDocuments == nil {
			schemaVersion = 1 // Client-supplied legacy bundles do not contain the separate documents.
		}
	}
	if ids := c.Query("documentIds"); ids != "" {
		selected, err := selectPackageDocuments(db, assetBaseDir, userID, campaignIDs, strings.Split(ids, ","))
		if err != nil {
			attachmentError(c, err)
			return
		}
		for i, id := range campaignIDs {
			bundle.Campaigns[i].Documents = selected[id]
		}
	}
	refs := make([]string, 0)
	if includeAssets {
		var err error
		refs, err = collectResourceRefsFromBundle(bundle)
		if err != nil {
			c.JSON(500, gin.H{"error": "bundle_collect_failed"})
			return
		}
	}
	manifest := backupManifest{
		Format:              backupBundleFormat,
		BundleSchemaVersion: schemaVersion,
		AppVersion:          appVersion,
		ExportType:          exportType,
		ExportedAt:          time.Now().UnixMilli(),
		ExportedByUserID:    userID,
		ExportedByUsername:  username,
		CampaignCount:       len(bundle.Campaigns),
		ContainsConfig:      true,
		ContainsTeamNotes:   true,
		ContainsTaskBoard:   true,
		ContainsAssets:      includeAssets && len(refs) > 0,
	}

	// Finish the archive before committing HTTP headers. Large ZIPs otherwise send
	// a 200 response before attachment errors and missing images are known.
	file, err := os.CreateTemp("", "trpg-backup-*.zip")
	if err != nil {
		c.JSON(500, gin.H{"error": "backup_write_failed"})
		return
	}
	defer os.Remove(file.Name())
	defer file.Close()
	missing, err := writeBackupArchive(file, manifest, bundle, assetBaseDir, refs)
	if err != nil {
		_ = c.Error(err)
		c.JSON(500, gin.H{"error": "backup_write_failed"})
		return
	}
	size, err := file.Seek(0, io.SeekCurrent)
	if err != nil {
		c.JSON(500, gin.H{"error": "backup_write_failed"})
		return
	}
	if missing {
		c.Header("X-TRPG-Backup-Warnings", "missing_assets")
	}
	fileName := fmt.Sprintf("TRPG模组笔记-%s-%s.trpgzip", exportType, time.Now().Format("20060102-150405"))
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename*=UTF-8''%s`, url.QueryEscape(fileName)))
	c.DataFromReader(200, size, "application/zip", io.NewSectionReader(file, 0, size), nil)
}

func writeBackupArchive(out io.Writer, manifest backupManifest, bundle backupBundle, assetBaseDir string, refs []string) (bool, error) {
	zw := zip.NewWriter(out)
	if err := writeJSONZipEntry(zw, "manifest.json", manifest); err != nil {
		return false, err
	}
	if err := writeJSONZipEntry(zw, "bundle.json", bundle); err != nil {
		return false, err
	}
	for _, item := range bundle.Campaigns {
		if err := writePackageDocuments(zw, assetBaseDir, item.OriginalCampaignID, item.Documents); err != nil {
			return false, err
		}
	}
	missingRefs := make([]string, 0)
	for _, ref := range refs {
		written, err := writeAssetZipEntry(zw, assetBaseDir, ref)
		if err != nil {
			return false, err
		}
		if !written {
			missingRefs = append(missingRefs, ref)
		}
	}
	if len(missingRefs) > 0 {
		warningPayload := map[string]any{
			"type":              "missing_assets",
			"message":           "部分资源文件在当前设备上不存在，已跳过这些资源，但备份中的模组数据仍已成功导出。",
			"missingAssetCount": len(missingRefs),
			"missingAssets":     missingRefs,
		}
		if err := writeJSONZipEntry(zw, "warnings.json", warningPayload); err != nil {
			return false, err
		}
	}
	return len(missingRefs) > 0, zw.Close()
}

func requestIncludeAssets(c *gin.Context) bool {
	raw := strings.TrimSpace(strings.ToLower(c.Query("includeAssets")))
	if raw == "" {
		return true
	}
	switch raw {
	case "0", "false", "no", "off":
		return false
	default:
		return true
	}
}

func makeImportedCampaignID() string {
	return fmt.Sprintf("cmp_%d", time.Now().UnixNano())
}

func intMax(left int, right int) int {
	if left > right {
		return left
	}
	return right
}

func stringFromAny(value any) string {
	text, _ := value.(string)
	return text
}

func setImportedCampaignData(raw any, campaignID string, importedAt int64) (any, string, string, error) {
	root, ok := raw.(map[string]any)
	if !ok {
		return nil, "", "", fmt.Errorf("invalid_campaign_payload")
	}
	root["id"] = campaignID
	meta, _ := root["meta"].(map[string]any)
	if meta == nil {
		meta = map[string]any{}
		root["meta"] = meta
	}
	name := strings.TrimSpace(stringFromAny(meta["projectName"]))
	if name == "" {
		name = "导入模组"
	}
	description := strings.TrimSpace(stringFromAny(meta["description"]))
	meta["projectName"] = name
	meta["description"] = description
	meta["lastModified"] = importedAt
	if _, ok := meta["formatVersion"]; !ok {
		meta["formatVersion"] = "1.0"
	}
	if _, ok := meta["schemaVersion"]; !ok {
		meta["schemaVersion"] = 2
	}
	return root, name, description, nil
}

func buildImportedV2Bundle(campaignID string, raw any) (V2CampaignBundle, error) {
	root, ok := raw.(map[string]any)
	if !ok {
		return V2CampaignBundle{}, fmt.Errorf("invalid_campaign_payload")
	}
	meta, _ := root["meta"].(map[string]any)
	if meta == nil {
		meta = map[string]any{}
	}
	return V2CampaignBundle{
		ID:             campaignID,
		Meta:           meta,
		Notes:          stringFromAny(root["notes"]),
		Characters:     toMapSlice(root["characters"]),
		Locations:      toMapSlice(root["locations"]),
		Organizations:  toMapSlice(root["organizations"]),
		Events:         toMapSlice(root["events"]),
		Clues:          toMapSlice(root["clues"]),
		Timelines:      toMapSlice(root["timelines"]),
		Monsters:       toMapSlice(root["monsters"]),
		SessionTasks:   toMapSlice(root["sessionTasks"]),
		GameSessions:   toMapSlice(root["gameSessions"]),
		RelationGraphs: toMapSlice(root["relationGraphs"]),
		MindMaps:       toMapSlice(root["mindMaps"]),
	}, nil
}

func upsertImportedV2Campaign(tx *gorm.DB, campaignID, userID, projectName, description string, updatedAt time.Time) error {
	var existing V2Campaign
	err := tx.First(&existing, "id = ?", campaignID).Error
	if err != nil && err != gorm.ErrRecordNotFound {
		return err
	}
	if err == nil {
		existing.Name, existing.Description, existing.UpdatedAt = projectName, description, updatedAt
		return tx.Save(&existing).Error
	}

	campaign := V2Campaign{
		ID:               campaignID,
		Name:             strings.TrimSpace(projectName),
		Description:      strings.TrimSpace(description),
		OwnerUserID:      userID,
		Visibility:       "private",
		JoinPasswordHash: "",
		CreatedAt:        updatedAt,
		UpdatedAt:        updatedAt,
	}
	if campaign.Name == "" {
		campaign.Name = "导入模组"
	}
	if err := tx.Save(&campaign).Error; err != nil {
		return err
	}

	member := V2CampaignMember{
		CampaignID: campaignID,
		UserID:     userID,
		Role:       "owner",
		CreatedAt:  updatedAt,
		UpdatedAt:  updatedAt,
	}
	joinedAt := updatedAt
	member.JoinedAt = &joinedAt
	member.LastActiveAt = &joinedAt
	return tx.Save(&member).Error
}

func rewriteResourceRefsInString(text string, refMap map[string]string) string {
	if directRef, ok := normalizeBackupResourceRef(text); ok {
		if nextRef, exists := refMap[directRef]; exists {
			return nextRef
		}
	}
	return resourceURLPattern.ReplaceAllStringFunc(text, func(match string) string {
		sub := resourceURLPattern.FindStringSubmatch(match)
		if len(sub) < 2 {
			return match
		}
		ref, ok := decodeResourceURLPath(sub[1])
		if !ok {
			return match
		}
		nextRef, exists := refMap[ref]
		if !exists {
			return match
		}
		return resource.BuildResourceURL(nextRef)
	})
}

func applyResourceRefMapToValue(value any, refMap map[string]string) any {
	switch typed := value.(type) {
	case map[string]any:
		for key, item := range typed {
			typed[key] = applyResourceRefMapToValue(item, refMap)
		}
		return typed
	case []any:
		for index, item := range typed {
			typed[index] = applyResourceRefMapToValue(item, refMap)
		}
		return typed
	case string:
		return rewriteResourceRefsInString(typed, refMap)
	default:
		return value
	}
}

func remapResourceRefsForTypedValue[T any](input T, refMap map[string]string) (T, error) {
	if len(refMap) == 0 {
		return input, nil
	}
	var zero T
	payload, err := json.Marshal(input)
	if err != nil {
		return zero, err
	}
	var generic any
	if err := json.Unmarshal(payload, &generic); err != nil {
		return zero, err
	}
	generic = applyResourceRefMapToValue(generic, refMap)
	updated, err := json.Marshal(generic)
	if err != nil {
		return zero, err
	}
	var result T
	if err := json.Unmarshal(updated, &result); err != nil {
		return zero, err
	}
	return result, nil
}

func safeStoredAssetName(ref string, hash string) string {
	base := filepath.Base(ref)
	ext := filepath.Ext(base)
	name := strings.TrimSuffix(base, ext)
	if name == "" {
		name = "resource"
	}
	shortHash := hash
	if len(shortHash) > 10 {
		shortHash = shortHash[:10]
	}
	return fmt.Sprintf("%s-imported-%s%s", name, shortHash, ext)
}

func ensureImportedAsset(assetBaseDir string, oldRef string, content []byte) (string, error) {
	sum := sha256.Sum256(content)
	hash := fmt.Sprintf("%x", sum[:])
	if existingRef, ok := resource.FindExistingResourceRefByHash(filepath.Join(assetBaseDir, resource.ResourceRootRef), hash); ok {
		return existingRef, nil
	}

	normalizedRef, ok := normalizeBackupResourceRef(oldRef)
	if !ok {
		return "", fmt.Errorf("invalid_resource_ref")
	}
	desiredFullPath := resource.ResourceRefToFullPath(assetBaseDir, normalizedRef)
	if err := os.MkdirAll(filepath.Dir(desiredFullPath), 0o755); err != nil {
		return "", err
	}
	if current, err := os.ReadFile(desiredFullPath); err == nil {
		currentHash := sha256.Sum256(current)
		if fmt.Sprintf("%x", currentHash[:]) == hash {
			return normalizedRef, nil
		}
		parentRef := resource.ResourceParentPath(normalizedRef)
		fileName := safeStoredAssetName(normalizedRef, hash)
		normalizedRef = pathpkg.Join(parentRef, fileName)
		desiredFullPath = resource.ResourceRefToFullPath(assetBaseDir, normalizedRef)
		if err := os.MkdirAll(filepath.Dir(desiredFullPath), 0o755); err != nil {
			return "", err
		}
	}
	if err := os.WriteFile(desiredFullPath, content, 0o644); err != nil {
		return "", err
	}
	return normalizedRef, nil
}

func importBundleAssetMap(campaign backupCampaignBundle) (map[string]struct{}, error) {
	payload, err := json.Marshal(campaign)
	if err != nil {
		return nil, err
	}
	var generic any
	if err := json.Unmarshal(payload, &generic); err != nil {
		return nil, err
	}
	result := make(map[string]struct{})
	collectResourceRefsFromValue(generic, result)
	return result, nil
}

func readBackupAsset(entry *zip.File) ([]byte, error) {
	rc, err := entry.Open()
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	return io.ReadAll(rc)
}

func parseBackupArchive(reader *zip.Reader, loadAssets bool) (backupManifest, backupBundle, map[string]*zip.File, error) {
	var manifest backupManifest
	var bundle backupBundle
	assetEntries := make(map[string]*zip.File)
	for _, item := range reader.File {
		switch item.Name {
		case "manifest.json":
			rc, err := item.Open()
			if err != nil {
				return backupManifest{}, backupBundle{}, nil, fmt.Errorf("invalid_manifest")
			}
			data, err := io.ReadAll(rc)
			_ = rc.Close()
			if err != nil || json.Unmarshal(data, &manifest) != nil {
				return backupManifest{}, backupBundle{}, nil, fmt.Errorf("invalid_manifest")
			}
		case "bundle.json":
			rc, err := item.Open()
			if err != nil {
				return backupManifest{}, backupBundle{}, nil, fmt.Errorf("invalid_bundle")
			}
			data, err := io.ReadAll(rc)
			_ = rc.Close()
			if err != nil || json.Unmarshal(data, &bundle) != nil {
				return backupManifest{}, backupBundle{}, nil, fmt.Errorf("invalid_bundle")
			}
		default:
			if !loadAssets || !strings.HasPrefix(item.Name, "assets/") {
				continue
			}
			ref, ok := normalizeBackupResourceRef(strings.TrimPrefix(item.Name, "assets/"))
			if !ok {
				continue
			}
			assetEntries[ref] = item
		}
	}

	if manifest.Format != backupBundleFormat || (manifest.BundleSchemaVersion != 1 && manifest.BundleSchemaVersion != backupBundleSchemaVersion) {
		return backupManifest{}, backupBundle{}, nil, fmt.Errorf("unsupported_bundle")
	}
	if len(bundle.Campaigns) == 0 {
		return backupManifest{}, backupBundle{}, nil, fmt.Errorf("empty_bundle")
	}

	for i := range bundle.Campaigns {
		campaign := &bundle.Campaigns[i]
		if manifest.BundleSchemaVersion == 1 {
			campaign.CampaignDocuments = nil
		} else if !campaign.CampaignDocuments.valid() {
			return backupManifest{}, backupBundle{}, nil, fmt.Errorf("invalid_bundle")
		}
		if err := bindPackageDocuments(reader, campaign.Documents); err != nil {
			return backupManifest{}, backupBundle{}, nil, err
		}
	}
	return manifest, bundle, assetEntries, nil
}

func readTRPGPackageFormat(content []byte) (string, error) {
	reader, err := zip.NewReader(bytes.NewReader(content), int64(len(content)))
	if err != nil {
		return "", fmt.Errorf("invalid_zip")
	}
	return packageFormatFromReader(reader)
}

func packageFormatFromReader(reader *zip.Reader) (string, error) {
	for _, item := range reader.File {
		if pathpkg.Clean(strings.ReplaceAll(item.Name, "\\", "/")) != "manifest.json" {
			continue
		}
		rc, err := item.Open()
		if err != nil {
			return "", fmt.Errorf("invalid_manifest")
		}
		data, readErr := io.ReadAll(rc)
		_ = rc.Close()
		if readErr != nil {
			return "", fmt.Errorf("invalid_manifest")
		}
		var manifest struct {
			Format string `json:"format"`
		}
		if json.Unmarshal(data, &manifest) != nil || strings.TrimSpace(manifest.Format) == "" {
			return "", fmt.Errorf("invalid_manifest")
		}
		return manifest.Format, nil
	}
	return "", fmt.Errorf("invalid_manifest")
}

func extractCampaignMeta(raw any) (string, string) {
	root, _ := raw.(map[string]any)
	meta, _ := root["meta"].(map[string]any)
	name := strings.TrimSpace(stringFromAny(meta["projectName"]))
	if name == "" {
		name = "未命名模组"
	}
	description := strings.TrimSpace(stringFromAny(meta["description"]))
	return name, description
}

func extractCollectionCounts(raw any) map[string]int {
	keys := []string{"characters", "monsters", "locations", "organizations", "events", "clues", "timelines", "sessionTasks", "gameSessions", "relationGraphs", "mindMaps"}
	root, _ := raw.(map[string]any)
	counts := make(map[string]int, len(keys))
	for _, key := range keys {
		counts[key] = len(toMapSlice(root[key]))
	}
	return counts
}

func buildBackupPreview(fileName string, manifest backupManifest, bundle backupBundle, existing map[string]storedCampaignSummary) (backupPreviewResponse, error) {
	campaigns := make([]backupPreviewCampaign, 0, len(bundle.Campaigns))
	for _, item := range bundle.Campaigns {
		refSet, err := importBundleAssetMap(item)
		if err != nil {
			return backupPreviewResponse{}, err
		}
		name, description := extractCampaignMeta(item.CampaignData)
		preview := backupPreviewCampaign{
			OriginalCampaignID:   item.OriginalCampaignID,
			Name:                 name,
			Description:          description,
			CollectionCounts:     extractCollectionCounts(item.CampaignData),
			TeamNoteCount:        len(item.TeamNotes),
			AssetCount:           len(refSet),
			Documents:            item.Documents,
			MissingDocumentCount: missingDocumentCount(item, item.Documents),
		}
		if item.TaskBoard != nil {
			preview.TaskCount = len(item.TaskBoard.Tasks)
		}
		if docs := item.CampaignDocuments; docs != nil {
			preview.CollectionCounts["characterSheets"] = len(docs.CharacterSheets)
			preview.CollectionCounts["locationMaps"] = len(docs.LocationMaps)
			preview.CollectionCounts["mapDrawings"] = len(docs.MapDrawings)
			preview.CollectionCounts["shares"] = len(docs.Shares)
			preview.CollectionCounts["versions"] = len(docs.Versions)
		}
		if matched, ok := existing[item.OriginalCampaignID]; ok {
			preview.MatchedCampaignID = matched.ID
			preview.MatchedCampaignName = matched.Name
		}
		campaigns = append(campaigns, preview)
	}
	return backupPreviewResponse{
		PackageType: "backup",
		Manifest:    manifest,
		FileName:    fileName,
		Campaigns:   campaigns,
	}, nil
}

func deleteCampaignDocuments(db *gorm.DB, campaignID string) error {
	if err := db.Where("instr(key, ?) = 1", teamNoteKey(campaignID, "")).Delete(&KV{}).Error; err != nil {
		return err
	}
	return db.Where("key = ?", taskBoardKey(campaignID)).Delete(&KV{}).Error
}

func upsertStoredCampaignSummary(items []storedCampaignSummary, next storedCampaignSummary) []storedCampaignSummary {
	for index := range items {
		if items[index].ID == next.ID {
			items[index] = next
			return items
		}
	}
	return append(items, next)
}

func registerBackupRoutes(group *apiGroup, db *gorm.DB, cfg Config) {
	assetBaseDir := filepath.Dir(cfg.DBPath)
	var previews packagePreviews

	group.GET("/documents", func(c *gin.Context) {
		userID, username := requestUser(c)
		if userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		summaries, err := loadExportableCampaignSummaries(db, userID)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		var ids []string
		for _, summary := range summaries {
			if err := checkAttachmentAccess(db, summary.ID, userID); err == nil {
				ids = append(ids, summary.ID)
			} else if err != errCampaignForbidden && err != gorm.ErrRecordNotFound {
				attachmentError(c, err)
				return
			}
		}
		var docs []campaignAttachment
		if err := db.Where("campaign_id IN ? AND type IN ?", ids, []string{"pdf", "docx"}).Order("campaign_id, created_at DESC").Find(&docs).Error; err != nil {
			attachmentError(c, err)
			return
		}
		c.Header("Cache-Control", "private, no-store")
		c.JSON(200, docs)
	})

	group.GET("/campaigns/:campaignId/export", func(c *gin.Context) {
		campaignID := strings.TrimSpace(c.Param("campaignId"))
		userID, username := requestUser(c)
		includeAssets := requestIncludeAssets(c)
		if campaignID == "" || userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		bundleItem, err := buildBackupCampaignBundle(db, userID, campaignID)
		if err != nil {
			if err == errCampaignForbidden {
				c.JSON(403, gin.H{"error": "forbidden"})
				return
			}
			if err == gorm.ErrRecordNotFound {
				c.JSON(404, gin.H{"error": "not_found"})
				return
			}
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		exportBackupBundle(c, db, assetBaseDir, "campaign", userID, username, backupBundle{
			Campaigns: []backupCampaignBundle{bundleItem},
		}, includeAssets)
	})

	group.GET("/export-all", func(c *gin.Context) {
		userID, username := requestUser(c)
		includeAssets := requestIncludeAssets(c)
		if userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		summaries, err := loadExportableCampaignSummaries(db, userID)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		if len(summaries) == 0 {
			c.JSON(404, gin.H{"error": "no_campaigns"})
			return
		}
		items := make([]backupCampaignBundle, 0, len(summaries))
		for _, summary := range summaries {
			item, err := buildBackupCampaignBundle(db, userID, summary.ID)
			if err == errCampaignForbidden {
				continue
			}
			if err != nil {
				c.JSON(500, gin.H{"error": "backup_campaign_failed", "campaignId": summary.ID, "campaignName": summary.Name})
				return
			}
			items = append(items, item)
		}
		if len(items) == 0 {
			c.JSON(404, gin.H{"error": "no_campaigns"})
			return
		}
		exportBackupBundle(c, db, assetBaseDir, "all", userID, username, backupBundle{Campaigns: items}, includeAssets)
	})

	group.POST("/export-client", func(c *gin.Context) {
		userID, username := requestUser(c)
		if userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		var payload struct {
			ExportType    string                 `json:"exportType"`
			IncludeAssets *bool                  `json:"includeAssets"`
			Campaigns     []backupCampaignBundle `json:"campaigns"`
		}
		if err := c.ShouldBindJSON(&payload); err != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		exportType := strings.TrimSpace(strings.ToLower(payload.ExportType))
		if exportType != "campaign" && exportType != "all" {
			exportType = "client"
		}
		includeAssets := true
		if payload.IncludeAssets != nil {
			includeAssets = *payload.IncludeAssets
		}
		items := make([]backupCampaignBundle, 0, len(payload.Campaigns))
		for _, item := range payload.Campaigns {
			if item.CampaignData == nil {
				continue
			}
			item.CampaignDocuments = nil
			if strings.TrimSpace(item.OriginalCampaignID) == "" {
				root, _ := item.CampaignData.(map[string]any)
				item.OriginalCampaignID = strings.TrimSpace(stringFromAny(root["id"]))
			}
			items = append(items, item)
		}
		if len(items) == 0 {
			c.JSON(400, gin.H{"error": "empty_bundle"})
			return
		}
		exportBackupBundle(c, db, assetBaseDir, exportType, userID, username, backupBundle{Campaigns: items}, includeAssets)
	})

	group.POST("/preview", func(c *gin.Context) {
		userID, username := requestUser(c)
		if userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		multipartReader, err := c.Request.MultipartReader()
		if err != nil {
			c.JSON(400, gin.H{"error": "file_required"})
			return
		}
		form, err := multipartReader.ReadForm(1 << 20)
		if err != nil {
			c.JSON(400, gin.H{"error": "read_failed"})
			return
		}
		defer func() {
			if form != nil {
				_ = form.RemoveAll()
			}
		}()
		reader, file, filename := openPackage(c, form)
		if reader == nil {
			return
		}
		defer file.Close()
		sendPreview := func(preview backupPreviewResponse) {
			preview.PreviewToken = previews.keep(userID, form)
			form = nil
			c.Header("Cache-Control", "private, no-store")
			c.JSON(200, preview)
		}
		packageFormat, err := packageFormatFromReader(reader)
		if err != nil {
			c.JSON(400, gin.H{"error": err.Error()})
			return
		}
		if packageFormat == prepPackageFormat {
			manifest, content, _, err := readPrepPackage(reader, false)
			if err != nil {
				c.JSON(400, gin.H{"error": err.Error()})
				return
			}
			sendPreview(backupPreviewResponse{
				PackageType: "selective",
				Manifest: backupManifest{
					Format: manifest.Format, AppVersion: manifest.AppVersion, ExportType: "selective",
					ExportedAt: manifest.ExportedAt, CampaignCount: 1, ContainsAssets: manifest.AssetCount > 0,
				},
				FileName: filename,
				Campaigns: []backupPreviewCampaign{{
					OriginalCampaignID: manifest.SourceCampaignID, Name: manifest.Name,
					Description: "选择性模组内容", CollectionCounts: manifest.Counts, AssetCount: manifest.AssetCount,
					Documents: content.Documents, MissingDocumentCount: missingDocumentCount(content, content.Documents),
				}},
			})
			return
		}
		if packageFormat != backupBundleFormat {
			c.JSON(400, gin.H{"error": "unsupported_bundle"})
			return
		}
		manifest, bundle, _, err := parseBackupArchive(reader, false)
		if err != nil {
			c.JSON(400, gin.H{"error": err.Error()})
			return
		}
		existing, err := backupCampaignIndex(db, userID)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}
		preview, err := buildBackupPreview(filename, manifest, bundle, existing)
		if err != nil {
			c.JSON(400, gin.H{"error": "invalid_bundle"})
			return
		}
		sendPreview(preview)
	})

	group.POST("/import", func(c *gin.Context) {
		userID, username := requestUser(c)
		if userID == "" || username == "" {
			c.JSON(400, gin.H{"error": "missing_identity"})
			return
		}
		form, err := c.MultipartForm()
		if err != nil {
			c.JSON(400, gin.H{"error": "file_required"})
			return
		}
		if token := c.PostForm("previewToken"); token != "" {
			form = previews.take(userID, token)
			if form == nil {
				c.JSON(410, gin.H{"error": "preview_expired"})
				return
			}
			defer form.RemoveAll()
		}
		reader, file, filename := openPackage(c, form)
		if reader == nil {
			return
		}
		defer file.Close()
		packageFormat, err := packageFormatFromReader(reader)
		if err != nil {
			c.JSON(400, gin.H{"error": err.Error()})
			return
		}
		mode := strings.TrimSpace(strings.ToLower(c.PostForm("mode")))
		if mode == "" {
			mode = "add"
		}
		if mode != "add" && mode != "overwrite" {
			c.JSON(400, gin.H{"error": "invalid_mode"})
			return
		}
		if packageFormat == prepPackageFormat {
			manifest, prepContent, assets, err := readPrepPackage(reader, true)
			if err != nil {
				c.JSON(400, gin.H{"error": err.Error()})
				return
			}
			targetCampaignID := strings.TrimSpace(c.PostForm("targetCampaignId"))
			campaignName := ""
			resultMode := "merged"
			importMode := mode
			if targetCampaignID == "" {
				newCampaignName := strings.TrimSpace(manifest.Name)
				if newCampaignName == "" {
					newCampaignName = strings.TrimSpace(manifest.SourceName)
				}
				if newCampaignName == "" {
					newCampaignName = "导入模组"
				}
				created, err := createV2Campaign(db, userID, username, newCampaignName, "")
				if err != nil {
					c.JSON(500, gin.H{"error": "database_error"})
					return
				}
				targetCampaignID = created.Summary.ID
				campaignName = created.Summary.Name
				resultMode = "added"
				importMode = prepImportModeNewCampaign
			} else {
				campaignCfg, ok := loadCampaignConfigForRequest(c, db, targetCampaignID, userID, username)
				if !ok {
					return
				}
				if !isCampaignManagerRole(memberRole(campaignCfg, userID)) {
					c.JSON(403, gin.H{"error": "forbidden"})
					return
				}
				campaignName = campaignCfg.Name
			}
			result, err := importPrepContent(db, assetBaseDir, targetCampaignID, userID, username, prepContent, assets, importMode)
			if err != nil {
				if resultMode == "added" {
					_ = deleteV2Campaign(db, targetCampaignID, assetBaseDir)
				}
				c.JSON(500, gin.H{"error": err.Error()})
				return
			}
			importedCount := 0
			for _, count := range result.ImportedCounts {
				importedCount += count
			}
			c.JSON(200, gin.H{
				"packageType": "selective", "importedCount": importedCount,
				"addedCount": result.AddedCount, "overwrittenCount": result.OverwrittenCount, "skippedCount": 0,
				"campaigns":      []gin.H{{"id": targetCampaignID, "name": campaignName, "mode": resultMode}},
				"importedCounts": result.ImportedCounts, "importedAssetCount": result.ImportedAssetCount,
				"missingAssetCount": result.MissingAssetCount, "missingAssets": []string{},
			})
			return
		}
		if packageFormat != backupBundleFormat {
			c.JSON(400, gin.H{"error": "unsupported_bundle"})
			return
		}
		_, bundle, assetEntries, err := parseBackupArchive(reader, true)
		if err != nil {
			c.JSON(400, gin.H{"error": err.Error()})
			return
		}

		existing, err := backupCampaignIndex(db, userID)
		if err != nil {
			c.JSON(500, gin.H{"error": "database_error"})
			return
		}

		if mode == "overwrite" {
			for _, item := range bundle.Campaigns {
				if _, ok := existing[item.OriginalCampaignID]; !ok {
					continue
				}
				if _, err := backupManagerConfig(db, userID, item.OriginalCampaignID); err != nil {
					attachmentError(c, err)
					return
				}
			}
		}
		now := time.Now().UnixMilli()
		imported := make([]gin.H, 0, len(bundle.Campaigns))
		skipped := make([]gin.H, 0)
		addedCount := 0
		overwrittenCount := 0
		skippedCount := 0
		importedAssetMap := make(map[string]string)
		missingAssetSet := make(map[string]struct{})
		for _, item := range bundle.Campaigns {
			itemName, _ := extractCampaignMeta(item.CampaignData)
			if mode == "overwrite" {
				if _, ok := existing[item.OriginalCampaignID]; !ok {
					skippedCount += 1
					skipped = append(skipped, gin.H{
						"originalCampaignId": item.OriginalCampaignID,
						"name":               itemName,
						"reason":             "no_match",
					})
					continue
				}
			}
			refSet, err := importBundleAssetMap(item)
			if err != nil {
				c.JSON(400, gin.H{"error": "invalid_bundle"})
				return
			}
			refMap := make(map[string]string, len(refSet))
			for oldRef := range refSet {
				if mapped, ok := importedAssetMap[oldRef]; ok {
					refMap[oldRef] = mapped
					continue
				}
				entry, ok := assetEntries[oldRef]
				if !ok {
					missingAssetSet[oldRef] = struct{}{}
					continue
				}
				rawAsset, err := readBackupAsset(entry)
				if err != nil {
					c.JSON(400, gin.H{"error": "invalid_asset", "ref": oldRef})
					return
				}
				nextRef, err := ensureImportedAsset(assetBaseDir, oldRef, rawAsset)
				if err != nil {
					c.JSON(500, gin.H{"error": "asset_import_failed", "ref": oldRef})
					return
				}
				importedAssetMap[oldRef] = nextRef
				refMap[oldRef] = nextRef
			}

			targetCampaignID := makeImportedCampaignID()
			resultMode := "added"
			if mode == "overwrite" {
				if matched, ok := existing[item.OriginalCampaignID]; ok {
					targetCampaignID = matched.ID
					resultMode = "overwritten"
				}
			}
			if resultMode == "overwritten" && len(item.Documents) > 0 {
				if err := checkAttachmentAccess(db, targetCampaignID, userID); err != nil {
					attachmentError(c, err)
					return
				}
			}
			var projectName, description string
			unlock := lockCollaboration(targetCampaignID)
			importErr := importWithDocuments(db, assetBaseDir, targetCampaignID, item.Documents, &item, func(tx *gorm.DB) error {
				campaignDataValue := applyResourceRefMapToValue(item.CampaignData, refMap)
				var err error
				campaignDataValue, projectName, description, err = setImportedCampaignData(campaignDataValue, targetCampaignID, now)
				if err != nil {
					return fmt.Errorf("invalid_campaign_payload")
				}
				importedConfig := CampaignConfigDoc{
					CampaignID:             targetCampaignID,
					Name:                   projectName,
					Description:            description,
					LastModified:           now,
					Visibility:             "private",
					JoinPasswordHash:       "",
					JoinPasswordConfigured: false,
					OwnerUserID:            userID,
					SchemaVersion:          2,
					Members: []CampaignMember{{
						UserID:       userID,
						Username:     username,
						Role:         "GM",
						JoinedAt:     now,
						LastActiveAt: now,
					}},
					CreatedAt: now,
					UpdatedAt: now,
				}
				if item.Config != nil {
					importedConfig.SchemaVersion = intMax(item.Config.SchemaVersion, 2)
					if item.Config.CreatedAt > 0 {
						importedConfig.CreatedAt = item.Config.CreatedAt
					}
				}
				updatedAt := time.UnixMilli(now)
				if resultMode == "overwritten" {
					current, err := backupManagerConfig(tx, userID, targetCampaignID)
					if err != nil {
						return err
					}
					if current != nil {
						importedConfig = *current
						importedConfig.Name, importedConfig.Description = projectName, description
						importedConfig.LastModified, importedConfig.UpdatedAt = now, now
					}
					if err := deleteCampaignDocuments(tx, targetCampaignID); err != nil {
						return err
					}
					if err := tx.Where("campaign_id = ?", targetCampaignID).Delete(&V2TeamNote{}).Error; err != nil {
						return err
					}
				}
				if err := upsertImportedV2Campaign(tx, targetCampaignID, userID, projectName, description, updatedAt); err != nil {
					return err
				}
				if item.CampaignDocuments != nil {
					if resultMode == "overwritten" {
						if err := tx.Where("campaign_id = ?", targetCampaignID).Delete(&V2Share{}).Error; err != nil {
							return err
						}
						if err := tx.Where("campaign_id = ?", targetCampaignID).Delete(&V2DocumentVersion{}).Error; err != nil {
							return err
						}
					}
					docs, err := remapResourceRefsForTypedValue(*item.CampaignDocuments, refMap)
					if err != nil {
						return fmt.Errorf("invalid_campaign_payload")
					}
					if err := docs.restore(tx, targetCampaignID, userID, username, now, campaignDataValue); err != nil {
						return err
					}
				}
				importedBundle, err := buildImportedV2Bundle(targetCampaignID, campaignDataValue)
				if err != nil {
					return fmt.Errorf("invalid_campaign_payload")
				}
				if _, err := kvSaveJSON(tx, userCampaignKey(importedConfig.OwnerUserID, targetCampaignID), campaignDataValue); err != nil {
					return err
				}
				if _, err := saveV2CampaignBundle(tx, targetCampaignID, V2CampaignBundleUpdateRequest{
					ExpectedVersion: 0,
					Bundle:          importedBundle,
				}); err != nil {
					return err
				}
				if err := saveCampaignConfigDoc(tx, importedConfig); err != nil {
					return err
				}
				if item.RecycleBin != nil {
					recycleBin, err := remapResourceRefsForTypedValue(*item.RecycleBin, refMap)
					if err != nil {
						return fmt.Errorf("invalid_recycle_bin")
					}
					if recycleBin.RetentionDays < 1 || recycleBin.RetentionDays > 3650 {
						recycleBin.RetentionDays = 3
					}
					recycleBin.Version = 0
					pruneRecycleBin(&recycleBin)
					if err := saveRecycleBin(tx, targetCampaignID, &recycleBin); err != nil {
						return err
					}
				}
				for _, note := range item.TeamNotes {
					remappedNote, err := remapResourceRefsForTypedValue(note, refMap)
					if err != nil {
						return fmt.Errorf("invalid_team_note")
					}
					remappedNote.CampaignID = targetCampaignID
					remappedNote.ActiveLease = nil
					if strings.TrimSpace(remappedNote.ID) == "" {
						remappedNote.ID = fmt.Sprintf("tn_%d", time.Now().UnixNano())
					}
					if remappedNote.CreatedAt == 0 {
						remappedNote.CreatedAt = now
					}
					if remappedNote.UpdatedAt == 0 {
						remappedNote.UpdatedAt = now
					}
					if remappedNote.Version <= 0 {
						remappedNote.Version = 1
					}
					if _, err := kvSaveJSON(tx, teamNoteKey(targetCampaignID, remappedNote.ID), remappedNote); err != nil {
						return err
					}
				}
				if item.TaskBoard != nil {
					remappedBoard, err := remapResourceRefsForTypedValue(*item.TaskBoard, refMap)
					if err != nil {
						return fmt.Errorf("invalid_task_board")
					}
					remappedBoard.CampaignID = targetCampaignID
					remappedBoard.ActiveLease = nil
					remappedBoard.UpdatedAt = now
					if remappedBoard.Version <= 0 {
						remappedBoard.Version = 1
					}
					ensureTaskBoardPermissions(&remappedBoard)
					if _, err := kvSaveJSON(tx, taskBoardKey(targetCampaignID), remappedBoard); err != nil {
						return err
					}
				}
				return nil
			})
			unlock()
			if err := importErr; err != nil {
				if err == errCampaignForbidden {
					c.JSON(403, gin.H{"error": "forbidden"})
					return
				}
				switch err.Error() {
				case "invalid_team_note", "invalid_task_board", "invalid_recycle_bin", "invalid_document", "invalid_campaign_payload":
					c.JSON(400, gin.H{"error": err.Error()})
				default:
					c.JSON(500, gin.H{"error": "database_error"})
				}
				return
			}

			existing[targetCampaignID] = storedCampaignSummary{
				ID:            targetCampaignID,
				Name:          projectName,
				Description:   description,
				LastModified:  now,
				OwnerID:       userID,
				Visibility:    "private",
				SchemaVersion: 2,
			}
			imported = append(imported, gin.H{
				"id":          targetCampaignID,
				"name":        projectName,
				"description": description,
				"sourceName":  filename,
				"originalId":  item.OriginalCampaignID,
				"mode":        resultMode,
			})
			if resultMode == "overwritten" {
				overwrittenCount++
			} else {
				addedCount++
			}
		}

		missingAssets := make([]string, 0, len(missingAssetSet))
		for ref := range missingAssetSet {
			missingAssets = append(missingAssets, ref)
		}
		sort.Strings(missingAssets)

		c.JSON(200, gin.H{
			"packageType":       "backup",
			"importedCount":     len(imported),
			"addedCount":        addedCount,
			"overwrittenCount":  overwrittenCount,
			"skippedCount":      skippedCount,
			"campaigns":         imported,
			"skippedCampaigns":  skipped,
			"missingAssetCount": len(missingAssets),
			"missingAssets":     missingAssets,
		})
	})
}
