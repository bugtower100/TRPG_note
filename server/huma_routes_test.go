package main

import (
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
	"testing"
)

func TestOpenAPISpecCoversAllBusinessDomains(t *testing.T) {
	data, err := buildOpenAPISpec()
	if err != nil {
		t.Fatalf("build OpenAPI failed: %v", err)
	}
	var doc struct {
		Info struct {
			Version string `json:"version"`
		} `json:"info"`
		Paths map[string]map[string]struct {
			OperationID string `json:"operationId"`
		} `json:"paths"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatalf("invalid OpenAPI JSON: %v", err)
	}
	if doc.Info.Version != appVersion {
		t.Fatalf("spec version %q != appVersion %q", doc.Info.Version, appVersion)
	}
	required := []string{
		"post /api/campaigns/{campaignId}/team-notes/{noteId}/lease/start",
		"put /api/campaigns/{campaignId}/team-notes/{noteId}",
		"put /api/campaigns/{campaignId}/shares/{shareId}/content",
		"post /api/campaigns/{campaignId}/session-tasks/lease/refresh",
		"post /api/campaigns/{campaignId}/attachments/uploads/{digest}",
		"put /api/campaigns/{campaignId}/attachments/uploads/{digest}",
		"post /api/backups/import",
		"post /api/resources/upload",
		"post /api/prep-packages/campaigns/{campaignId}/export",
		"get /api/v2/campaigns/{campaignId}/bundle",
	}
	for _, key := range required {
		var method, path string
		for i := 0; i < len(key); i++ {
			if key[i] == ' ' {
				method, path = key[:i], key[i+1:]
				break
			}
		}
		op, ok := doc.Paths[path][method]
		if !ok || op.OperationID == "" {
			t.Fatalf("missing operation %s", key)
		}
	}
	seen := map[string]string{}
	ops := 0
	for path, methods := range doc.Paths {
		for method, op := range methods {
			ops++
			if prev, dup := seen[op.OperationID]; dup {
				t.Fatalf("duplicate operationId %q for %s %s and %s", op.OperationID, method, path, prev)
			}
			seen[op.OperationID] = method + " " + path
		}
	}
	if ops < 78 {
		t.Fatalf("expected at least 78 operations, got %d", ops)
	}
}

func TestHumaBridgePreservesLegacyErrorShape(t *testing.T) {
	db := openDB(Config{DBPath: filepath.Join(t.TempDir(), "test.db")})
	sqlDB, _ := db.DB()
	t.Cleanup(func() { sqlDB.Close() })
	router, group := newTestHumaGroup(t)
	registerCampaignConfigRoutes(group("/api/campaigns"), db)
	req := httptest.NewRequest("GET", "/api/campaigns/c/config", nil)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != 400 {
		t.Fatalf("expected 400, got %d: %s", rec.Code, rec.Body.String())
	}
	var payload map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("invalid error JSON: %v", err)
	}
	if payload["error"] != "missing_identity" {
		t.Fatalf("unexpected error payload: %s", rec.Body.String())
	}
}
