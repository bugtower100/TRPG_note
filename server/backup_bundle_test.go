package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func backupTestServer(t *testing.T) (string, *gorm.DB, *gin.Engine) {
	t.Helper()
	base := t.TempDir()
	cfg := Config{DBPath: filepath.Join(base, "storage.db")}
	db := openDB(cfg)
	sqlDB, _ := db.DB()
	t.Cleanup(func() { sqlDB.Close() })
	router := gin.New()
	router.Use(testIdentity)
	registerBackupRoutes(router.Group("/api/backups"), db, cfg)
	return base, db, router
}

func backupRequest(t *testing.T, router *gin.Engine, user, path string, archive []byte, mode string, status int) []byte {
	t.Helper()
	req := httptest.NewRequest("GET", "/api/backups"+path, nil)
	if archive != nil {
		var buf bytes.Buffer
		form := multipart.NewWriter(&buf)
		file, err := form.CreateFormFile("file", "test.trpgzip")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := file.Write(archive); err != nil {
			t.Fatal(err)
		}
		if err := form.WriteField("mode", mode); err != nil {
			t.Fatal(err)
		}
		if err := form.Close(); err != nil {
			t.Fatal(err)
		}
		req = httptest.NewRequest("POST", "/api/backups"+path, &buf)
		req.Header.Set("Content-Type", form.FormDataContentType())
	}
	req.Header.Set("X-TRPG-User-Id", user)
	req.Header.Set("X-TRPG-Username", user)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != status {
		t.Fatalf("%s: got %d, want %d: %.200s", path, rec.Code, status, rec.Body)
	}
	return rec.Body.Bytes()
}

func TestBackupReportsMissingAssetsBeforeDownload(t *testing.T) {
	dir, db, router := backupTestServer(t)
	source, err := createV2Campaign(db, "gm", "gm", "Source", "")
	if err != nil {
		t.Fatal(err)
	}
	id := source.Summary.ID
	bundle := source.Bundle.Bundle
	// Cross the ZIP writer's buffer boundary before the missing image is encountered.
	if err := os.MkdirAll(filepath.Join(dir, "graph_assets"), 0700); err != nil {
		t.Fatal(err)
	}
	var image bytes.Buffer
	for i := 0; i < 512; i++ {
		fmt.Fprintf(&image, "%x", sha256.Sum256([]byte(fmt.Sprint(i))))
	}
	if err := os.WriteFile(filepath.Join(dir, "graph_assets", "first.png"), image.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	bundle.Characters = []map[string]any{
		{"id": "pc", "name": "Alice", "avatar": "graph_assets/missing.png"},
		{"id": "other", "name": "Bob", "avatar": "graph_assets/first.png"},
	}
	if _, err := saveV2CampaignBundle(db, id, V2CampaignBundleUpdateRequest{Bundle: bundle}); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest("GET", "/api/backups/campaigns/"+id+"/export", nil)
	req.Header.Set("X-TRPG-User-Id", "gm")
	req.Header.Set("X-TRPG-Username", "gm")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != 200 || rec.Result().Header.Get("X-TRPG-Backup-Warnings") != "missing_assets" {
		t.Fatalf("missing warning in HTTP response: %d %v", rec.Code, rec.Result().Header)
	}
	reader, err := zip.NewReader(bytes.NewReader(rec.Body.Bytes()), int64(rec.Body.Len()))
	if err != nil {
		t.Fatal(err)
	}
	warning, err := reader.Open("warnings.json")
	if err != nil {
		t.Fatal(err)
	}
	warning.Close()
}

func TestBackupRoundTripWithSheetsMapsAndDrawings(t *testing.T) {
	base, db, router := backupTestServer(t)
	source, err := createV2Campaign(db, "gm", "gm", "Source", "")
	if err != nil {
		t.Fatal(err)
	}
	id := source.Summary.ID
	image := []byte("map image")
	hash := fmt.Sprintf("%x", sha256.Sum256(image))
	putImage := func(dir, name string, content []byte) string {
		t.Helper()
		ref := "graph_assets/" + name + ".png"
		if err := os.MkdirAll(filepath.Join(dir, "graph_assets"), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, ref), content, 0600); err != nil {
			t.Fatal(err)
		}
		return ref
	}
	bg := putImage(base, hash+"__map", image)
	avatar := putImage(base, "avatar", []byte("avatar"))
	putImage(base, "unrelated", []byte("other campaign"))
	sheet := newCharacterSheetDocument(id, "player", "player", CharacterSheetCreateRequest{Name: "Alice", EntityID: "pc"})
	sheet.AvatarAssetPath = avatar
	sheet.MemberPermissions = []CharacterSheetMemberPermission{{UserID: "player", Permission: "edit"}}
	if err := saveCharacterSheet(db, sheet); err != nil {
		t.Fatal(err)
	}
	bundle := source.Bundle.Bundle
	bundle.Characters = []map[string]any{{"id": "pc", "name": "Alice"}}
	bundle.GameSessions = []map[string]any{{"id": "session", "resourceRefs": []any{
		map[string]any{"entityType": "characterSheets", "entityId": sheet.ID},
		map[string]any{"entityType": "locationMaps", "entityId": "map"},
	}}}
	if _, err := saveV2CampaignBundle(db, id, V2CampaignBundleUpdateRequest{Bundle: bundle}); err != nil {
		t.Fatal(err)
	}
	mapItem := LocationMap{ID: "map", Name: "City", ImageRef: bg, Points: []LocationMapPoint{
		{ID: "point", Kind: "character", CharacterID: "pc", AvatarRef: avatar, IconID: 1, X: 0.5, Y: 0.3},
	}}
	req := LocationMapUpdateRequest{Maps: []LocationMap{mapItem}, ExpectedVersion: 1}
	if _, err := updateLocationMapDocument(db, id, req, "gm", "gm"); err != nil {
		t.Fatal(err)
	}
	drawing := defaultLocationMapDrawingDocument(id, "map")
	drawing.Shapes = []LocationMapDrawingShape{{ID: "shape", Type: "rectangle", StrokeColor: "#112233", StrokeWidth: 2,
		Points: []LocationMapDrawingPoint{{X: 0, Y: 0}, {X: 1, Y: 1}}}}
	if err := saveV2CampaignDocument(db, id, locationMapDrawingDocumentType("map"), drawing, 1); err != nil {
		t.Fatal(err)
	}
	archive := backupRequest(t, router, "gm", "/campaigns/"+id+"/export", nil, "", 200)
	reader, err := zip.NewReader(bytes.NewReader(archive), int64(len(archive)))
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range reader.File {
		if strings.Contains(entry.Name, "unrelated") {
			t.Error("export included an unrelated image")
		}
	}
	target, restored, targetRouter := backupTestServer(t)
	existing := putImage(target, hash+"__existing", image)
	putImage(target, "avatar", []byte("keep original"))
	var preview backupPreviewResponse
	if err := json.Unmarshal(backupRequest(t, targetRouter, "owner", "/preview", archive, "", 200), &preview); err != nil {
		t.Fatal(err)
	}
	counts := preview.Campaigns[0].CollectionCounts
	if counts["characterSheets"] != 1 || counts["locationMaps"] != 1 || counts["mapDrawings"] != 1 || preview.Campaigns[0].AssetCount != 2 {
		t.Errorf("incomplete backup preview: %+v", preview.Campaigns)
	}
	backupRequest(t, targetRouter, "owner", "/import", archive, "add", 200)
	items, err := listV2Campaigns(restored, "owner")
	if err != nil || len(items) != 1 || items[0].ID == id {
		t.Fatalf("imported campaign: %+v %v", items, err)
	}
	importedID := items[0].ID
	sheets, err := loadAllCharacterSheets(restored, importedID)
	if err != nil || len(sheets) != 1 {
		t.Fatalf("imported sheets: %+v %v", sheets, err)
	}
	card := sheets[0]
	if card.CampaignID != importedID || card.ID == sheet.ID || card.OwnerUserID != "owner" || len(card.MemberPermissions) != 0 || card.LinkedEntityID != "pc" {
		t.Fatalf("imported card identities: %+v", card)
	}
	if data, err := os.ReadFile(filepath.Join(target, card.AvatarAssetPath)); err != nil || string(data) != "avatar" || card.AvatarAssetPath == avatar {
		t.Fatalf("remapped avatar: %q %v", card.AvatarAssetPath, err)
	}
	maps, err := loadLocationMapDocument(restored, importedID, "owner", "owner")
	if err != nil || len(maps.Maps) != 1 || maps.Maps[0].ImageRef != existing || len(maps.Maps[0].Points) != 1 {
		t.Fatalf("restored maps: %+v %v", maps, err)
	}
	point := maps.Maps[0].Points[0]
	if point.CharacterID != "pc" || point.X != 0.5 || point.AvatarRef != card.AvatarAssetPath {
		t.Fatalf("restored point: %+v", point)
	}
	art, err := loadLocationMapDrawingDocument(restored, importedID, maps.Maps[0].ID)
	if err != nil || art.CampaignID != importedID || len(art.Shapes) != 1 || art.Shapes[0].StrokeColor != "#112233" {
		t.Fatalf("restored drawing: %+v %v", art, err)
	}
	data, err := loadV2CampaignBundle(restored, importedID)
	if err != nil || len(data.Bundle.GameSessions) != 1 {
		t.Fatalf("sessions: %+v %v", data, err)
	}
	refs := toMapSlice(data.Bundle.GameSessions[0]["resourceRefs"])
	if len(refs) != 2 || refs[0]["entityId"] != card.ID || refs[1]["entityId"] != maps.Maps[0].ID {
		t.Fatalf("remapped session links: %+v", refs)
	}

	// A copy in the same database must not take over the original card's global primary key.
	backupRequest(t, router, "gm", "/import", archive, "add", 200)
	if _, found, err := loadCharacterSheet(db, id, sheet.ID); !found || err != nil {
		t.Fatalf("lost source card: %v", err)
	}
	if _, err := createCharacterSheet(db, id, "gm", "gm", CharacterSheetCreateRequest{Name: "Later"}); err != nil {
		t.Fatal(err)
	}
	backupRequest(t, router, "gm", "/import", archive, "overwrite", 200)
	if after, err := loadAllCharacterSheets(db, id); err != nil || len(after) != 1 || after[0].ID != sheet.ID ||
		after[0].OwnerUserID != "player" || characterSheetPermissionForUser(after[0], "player") != "edit" {
		t.Fatalf("overwrite did not replace cards: %+v %v", after, err)
	}
}

func TestBackupRestoresCollaborationWithoutRegrantingAccess(t *testing.T) {
	_, db, router := backupTestServer(t)
	campaign, err := createV2Campaign(db, "gm", "gm", "Source", "")
	if err != nil {
		t.Fatal(err)
	}
	id := campaign.Summary.ID
	share := SharedEntityRecord{ID: "share", CampaignID: id, EntityID: "pc", EntityType: "characters",
		TargetUserID: "player", TargetUsername: "Player", Permission: "edit", Version: 2,
		ActiveLease: &TeamNoteLease{UserID: "player", StartedAt: time.Now().UnixMilli()}}
	if err := saveShareIndex(db, id, []SharedEntityRecord{share}); err != nil {
		t.Fatal(err)
	}
	if err := appendVersionRecord(db, id, VersionRecord{ID: "version", CampaignID: id, DocumentID: share.ID,
		DocumentType: "shared_entity", Snapshot: toGenericMap(share), PreviousSnapshot: toGenericMap(share)}); err != nil {
		t.Fatal(err)
	}
	archive := backupRequest(t, router, "gm", "/export-all?includeAssets=0", nil, "", 200)
	var result struct{ Campaigns []struct{ ID string } }
	if err := json.Unmarshal(backupRequest(t, router, "gm", "/import", archive, "add", 200), &result); err != nil {
		t.Fatal(err)
	}
	copyID := result.Campaigns[0].ID
	shares, err := loadShareIndex(db, copyID)
	if err != nil || len(shares) != 1 || shares[0].CampaignID != copyID || shares[0].TargetUserID != "gm" || shares[0].ActiveLease != nil {
		t.Fatalf("unexpected copied shares: %+v %v", shares, err)
	}
	history, err := loadVersionIndex(db, copyID)
	if err != nil || len(history) != 1 || history[0].CampaignID != copyID {
		t.Fatalf("unexpected copied versions: %+v %v", history, err)
	}
	for _, snapshot := range []map[string]any{history[0].Snapshot, history[0].PreviousSnapshot} {
		if snapshot["targetUserId"] != "gm" || snapshot["campaignId"] != copyID || snapshot["activeLease"] != nil {
			t.Fatalf("stale version permissions: %+v", snapshot)
		}
	}
	share.Permission = "read"
	if err := saveShareIndex(db, id, []SharedEntityRecord{share}); err != nil {
		t.Fatal(err)
	}
	backupRequest(t, router, "gm", "/import", archive, "overwrite", 200)
	shares, err = loadShareIndex(db, id)
	if err != nil || len(shares) != 1 || shares[0].TargetUserID != "player" || shares[0].Permission != "read" || shares[0].ActiveLease != nil {
		t.Fatalf("overwrite changed local access: %+v %v", shares, err)
	}
}

func TestBackupLegacyOverwritePreservesSeparateDocuments(t *testing.T) {
	_, db, router := backupTestServer(t)
	campaign, err := createV2Campaign(db, "gm", "gm", "Source", "")
	if err != nil {
		t.Fatal(err)
	}
	id := campaign.Summary.ID
	empty := backupRequest(t, router, "gm", "/export-all?includeAssets=0", nil, "", 200)
	card, err := createCharacterSheet(db, id, "gm", "gm", CharacterSheetCreateRequest{Name: "Alice"})
	if err != nil {
		t.Fatal(err)
	}
	maps := defaultLocationMapDocument(id, "gm", "gm")
	maps.Maps = []LocationMap{{ID: "map", Name: "City"}}
	if err := saveV2CampaignDocument(db, id, locationMapsDocumentType, maps, 1); err != nil {
		t.Fatal(err)
	}
	if _, err := loadLocationMapDrawingDocument(db, id, "map"); err != nil {
		t.Fatal(err)
	}
	withoutDocuments := func(version int) []byte {
		t.Helper()
		var archive bytes.Buffer
		zw := zip.NewWriter(&archive)
		if err := writeJSONZipEntry(zw, "manifest.json", backupManifest{Format: backupBundleFormat, BundleSchemaVersion: version, CampaignCount: 1}); err != nil {
			t.Fatal(err)
		}
		old := backupCampaignBundle{OriginalCampaignID: id, CampaignData: buildLegacyCampaignDataFromV2(campaign.Bundle.Bundle)}
		if err := writeJSONZipEntry(zw, "bundle.json", backupBundle{Campaigns: []backupCampaignBundle{old}}); err != nil {
			t.Fatal(err)
		}
		if err := zw.Close(); err != nil {
			t.Fatal(err)
		}
		return archive.Bytes()
	}
	if err := saveShareIndex(db, id, []SharedEntityRecord{{ID: "existing", CampaignID: id}}); err != nil {
		t.Fatal(err)
	}
	if err := appendVersionRecord(db, id, VersionRecord{ID: "version", CampaignID: id}); err != nil {
		t.Fatal(err)
	}
	backupRequest(t, router, "gm", "/import", withoutDocuments(2), "overwrite", 400)
	backupRequest(t, router, "gm", "/import", withoutDocuments(1), "overwrite", 200)
	if shares, err := loadShareIndex(db, id); err != nil || len(shares) != 1 {
		t.Fatalf("legacy overwrite removed shares: %+v %v", shares, err)
	}
	if history, err := loadVersionIndex(db, id); err != nil || len(history) != 1 {
		t.Fatalf("legacy overwrite removed history: %+v %v", history, err)
	}
	if _, found, err := loadCharacterSheet(db, id, card.ID); err != nil || !found {
		t.Fatalf("legacy overwrite removed card: %v", err)
	}
	if doc, err := loadLocationMapDocument(db, id, "gm", "gm"); err != nil || len(doc.Maps) != 1 {
		t.Fatalf("legacy overwrite removed maps: %+v %v", doc, err)
	}
	// Simulate a failed save after the previous rows have been removed.
	if err := db.Exec(`CREATE TRIGGER deny_map BEFORE INSERT ON campaign_documents
		WHEN NEW.document_type = 'location_maps' BEGIN SELECT RAISE(ABORT, 'disk error'); END`).Error; err != nil {
		t.Fatal(err)
	}
	backupRequest(t, router, "gm", "/import", empty, "overwrite", 500)
	if _, found, err := loadCharacterSheet(db, id, card.ID); err != nil || !found {
		t.Fatalf("failed overwrite removed card: %v", err)
	}
	if err := db.Exec("DROP TRIGGER deny_map").Error; err != nil {
		t.Fatal(err)
	}
	backupRequest(t, router, "gm", "/import", empty, "overwrite", 200)
	if cards, err := loadAllCharacterSheets(db, id); err != nil || len(cards) != 0 {
		t.Errorf("explicit empty card list ignored: %+v %v", cards, err)
	}
	if doc, err := loadLocationMapDocument(db, id, "gm", "gm"); err != nil || len(doc.Maps) != 0 {
		t.Errorf("explicit empty map list ignored: %+v %v", doc, err)
	}
	var drawing LocationMapDrawingDocument
	if row, err := loadDocumentJSON(db, id, locationMapDrawingDocumentType("map"), &drawing); err != nil || row != nil {
		t.Errorf("stale drawing: %+v %v", row, err)
	}
}

func TestBackupExportAllRejectsUnreadableCampaign(t *testing.T) {
	_, db, router := backupTestServer(t)
	if _, err := createV2Campaign(db, "gm", "gm", "Good", ""); err != nil {
		t.Fatal(err)
	}
	bad, err := createV2Campaign(db, "gm", "gm", "Broken", "")
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&KV{Key: teamNoteKey(bad.Summary.ID, "broken"), Value: "{"}).Error; err != nil {
		t.Fatal(err)
	}
	issue := backupRequest(t, router, "gm", "/export-all?includeAssets=0", nil, "", 500)
	if !bytes.Contains(issue, []byte(bad.Summary.ID)) || !bytes.Contains(issue, []byte("backup_campaign_failed")) {
		t.Fatalf("missing failed campaign: %s", issue)
	}
}

func TestBackupManagerAccessAndOverwriteMembership(t *testing.T) {
	_, db, router := backupTestServer(t)
	source, err := createV2Campaign(db, "gm", "gm", "Source", "")
	if err != nil {
		t.Fatal(err)
	}
	id := source.Summary.ID
	path := "/campaigns/" + id + "/export?includeAssets=0"
	archive := backupRequest(t, router, "gm", path, nil, "", 200)
	cfg, err := loadCampaignConfigOptional(db, id)
	if err != nil || cfg == nil {
		t.Fatal("missing config", err)
	}
	cfg.Visibility, cfg.JoinPasswordHash = "public", "current"
	cfg.Members = append(cfg.Members, CampaignMember{UserID: "helper", Role: campaignRoleAssistantGM},
		CampaignMember{UserID: "player", Role: campaignRolePL})
	if err := saveCampaignConfigDoc(db, *cfg); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&V2CampaignMember{CampaignID: id, UserID: "player", Role: "member"}).Error; err != nil {
		t.Fatal(err)
	}
	backupRequest(t, router, "player", path, nil, "", 403)
	backupRequest(t, router, "player", "/export-all", nil, "", 404)
	backupRequest(t, router, "player", "/import", archive, "overwrite", 403)
	// A newly promoted assistant exists in the live config, not in the legacy membership index.
	backupRequest(t, router, "helper", path, nil, "", 200)
	backupRequest(t, router, "helper", "/export-all", nil, "", 200)
	result := backupRequest(t, router, "helper", "/import", archive, "overwrite", 200)
	if !bytes.Contains(result, []byte(`"overwrittenCount":1`)) {
		t.Fatalf("assistant could not restore campaign: %s", result)
	}
	actual, err := loadCampaignConfigOptional(db, id)
	if err != nil || actual == nil || actual.OwnerUserID != "gm" || actual.JoinPasswordHash != "current" ||
		actual.Visibility != "public" || len(actual.Members) != 3 || memberRole(*actual, "helper") != campaignRoleAssistantGM {
		t.Fatalf("changed local access: %+v %v", actual, err)
	}
	if list, err := listV2Campaigns(db, "gm"); err != nil || len(list) != 1 || list[0].OwnerID != "gm" {
		t.Fatalf("lost GM membership: %+v %v", list, err)
	}
}

func TestLoadExportableCampaignSummariesFallsBackToV2Campaigns(t *testing.T) {
	db := openMigrationTestDB(t)
	now := time.Now()

	campaign := V2Campaign{
		ID:          "cmp-v2-only",
		Name:        "V2 Only Campaign",
		Description: "from v2 tables",
		OwnerUserID: "user-1",
		Visibility:  "private",
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	member := V2CampaignMember{
		CampaignID: campaign.ID,
		UserID:     "user-1",
		Role:       "owner",
		CreatedAt:  now,
		UpdatedAt:  now,
	}
	joinedAt := now
	member.JoinedAt = &joinedAt
	member.LastActiveAt = &joinedAt

	if err := db.Save(&campaign).Error; err != nil {
		t.Fatalf("save campaign: %v", err)
	}
	if err := db.Save(&member).Error; err != nil {
		t.Fatalf("save member: %v", err)
	}

	summaries, err := loadExportableCampaignSummaries(db, "user-1")
	if err != nil {
		t.Fatalf("load exportable summaries: %v", err)
	}
	if len(summaries) != 1 {
		t.Fatalf("expected 1 summary, got %d", len(summaries))
	}
	if summaries[0].ID != campaign.ID || summaries[0].Name != campaign.Name {
		t.Fatalf("unexpected summary: %#v", summaries[0])
	}
}

func TestBuildBackupCampaignBundleFallsBackToV2Bundle(t *testing.T) {
	db := openMigrationTestDB(t)
	now := time.Now()

	campaign := V2Campaign{
		ID:          "cmp-v2-export",
		Name:        "Export From V2",
		Description: "bundle backed only",
		OwnerUserID: "user-1",
		Visibility:  "private",
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	member := V2CampaignMember{
		CampaignID: campaign.ID,
		UserID:     "user-1",
		Role:       "owner",
		CreatedAt:  now,
		UpdatedAt:  now,
	}
	joinedAt := now
	member.JoinedAt = &joinedAt
	member.LastActiveAt = &joinedAt

	if err := db.Save(&campaign).Error; err != nil {
		t.Fatalf("save campaign: %v", err)
	}
	if err := db.Save(&member).Error; err != nil {
		t.Fatalf("save member: %v", err)
	}

	bundle := defaultV2Bundle(campaign.ID)
	bundle.Meta["projectName"] = campaign.Name
	bundle.Meta["description"] = campaign.Description
	bundle.Characters = []map[string]any{{"id": "char-1", "name": "Alice"}}
	bundle.RelationGraphs = []map[string]any{{"id": "graph-1"}}
	if _, err := saveV2CampaignBundle(db, campaign.ID, V2CampaignBundleUpdateRequest{
		ExpectedVersion: 0,
		Bundle:          bundle,
	}); err != nil {
		t.Fatalf("save v2 bundle: %v", err)
	}

	backupItem, err := buildBackupCampaignBundle(db, "user-1", campaign.ID)
	if err != nil {
		t.Fatalf("build backup bundle: %v", err)
	}

	payload, ok := backupItem.CampaignData.(map[string]any)
	if !ok {
		t.Fatalf("expected backup payload map, got %#v", backupItem.CampaignData)
	}
	if payload["id"] != campaign.ID {
		t.Fatalf("expected id %s, got %#v", campaign.ID, payload["id"])
	}
	meta, _ := payload["meta"].(map[string]any)
	if meta["projectName"] != campaign.Name {
		t.Fatalf("expected projectName %q, got %#v", campaign.Name, meta["projectName"])
	}
	characters, _ := payload["characters"].([]map[string]any)
	if len(characters) != 1 {
		t.Fatalf("expected 1 character, got %#v", payload["characters"])
	}
}
