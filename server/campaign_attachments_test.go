package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func attachmentTestServer(t *testing.T) (string, *gorm.DB, *gin.Engine) {
	t.Helper()
	base := t.TempDir()
	db := openDB(Config{DBPath: filepath.Join(base, "test.db")})
	sqlDB, _ := db.DB()
	t.Cleanup(func() { sqlDB.Close() })
	router := gin.New()
	router.Use(testIdentity)
	registerCampaignAttachmentRoutes(router.Group("/api/campaigns"), db, base)
	for _, id := range []string{"one", "two"} {
		cfg := CampaignConfigDoc{CampaignID: id, OwnerUserID: "gm", Members: []CampaignMember{
			{UserID: "gm", Role: campaignRoleGM},
			{UserID: "helper", Role: campaignRoleAssistantGM},
			{UserID: "player", Role: campaignRolePL},
		}}
		if _, err := kvSaveJSON(db, campaignConfigKey(id), cfg); err != nil {
			t.Fatal(err)
		}
	}
	return base, db, router
}

func TestCampaignAttachments(t *testing.T) {
	base, db, router := attachmentTestServer(t)
	request := func(user, method, campaign, suffix, body string, expected int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, "/api/campaigns/"+campaign+"/attachments"+suffix, strings.NewReader(body))
		req.Header.Set("X-TRPG-User-Id", user)
		req.Header.Set("X-TRPG-Username", user)
		if method == "GET" && suffix != "" {
			req.Header.Set("Range", "bytes=0-4")
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != expected {
			t.Fatalf("%s %s: got %d, want %d: %s", method, req.URL, rec.Code, expected, rec.Body)
		}
		return rec
	}
	const pdf = "%PDF-1.7\ncontents\n%%EOF"
	request("", "GET", "one", "", "", 400)
	request("gm", "GET", "unknown", "", "", 404)
	if cfg, err := loadCampaignConfigOptional(db, "unknown"); err != nil || cfg != nil {
		t.Fatal("attachment requests must not create a campaign")
	}
	for _, name := range []string{"../a.pdf", "x\\a.pdf", "a.exe", ".pdf", "a\r.pdf"} {
		request("gm", "POST", "one", "?name="+url.QueryEscape(name), pdf, 400)
	}
	for _, name := range []string{"a.pdf", "a.docx"} {
		request("gm", "POST", "one", "?name="+name, "<html></html>", 415)
	}
	result := request("helper", "POST", "one", "?name=module.pdf", pdf, 201)
	var doc campaignAttachment
	if err := json.Unmarshal(result.Body.Bytes(), &doc); err != nil || doc.ID == "" || doc.Size != int64(len(pdf)) {
		t.Fatalf("bad metadata: %s", result.Body)
	}
	path := "/" + doc.ID
	for _, method := range []string{"GET", "PATCH", "DELETE"} {
		request("player", method, "one", path, "", 403)
		request("gm", method, "two", path, "", 404)
	}
	request("player", "GET", "one", "", "", 403)
	request("player", "POST", "one", "?name=a.pdf", pdf, 403)
	request("gm", "PATCH", "one", path, `{"name":"changed.chm"}`, 400)
	request("gm", "PATCH", "one", path, `{"name":"模组原文.pdf"}`, 200)
	duplicate := request("gm", "POST", "one", "?name=other.pdf", pdf, 200)
	if !strings.Contains(duplicate.Body.String(), doc.ID) || !strings.Contains(duplicate.Body.String(), "模组原文.pdf") {
		t.Fatal("identical upload lost the original ID or name")
	}
	request("gm", "POST", "two", "?name=module.pdf", pdf, 201)
	files, err := os.ReadDir(campaignAttachmentDir(base, "one"))
	if err != nil || len(files) != 1 || files[0].Name() != doc.ID {
		t.Fatalf("unexpected stored files: %v, %v", files, err)
	}
	download := request("helper", "GET", "one", path, "", 206)
	if download.Body.String() != "%PDF-" || !strings.Contains(download.Header().Get("Content-Disposition"), url.PathEscape("模组原文.pdf")) {
		t.Fatalf("bad download: %v", download.Header())
	}
	if err := os.Remove(filepath.Join(campaignAttachmentDir(base, "one"), doc.ID)); err != nil {
		t.Fatal(err)
	}
	request("gm", "GET", "one", path, "", 404)
	request("gm", "POST", "one", "?name=recovered.pdf", pdf, 200)
	request("gm", "GET", "one", path, "", 206)
	request("gm", "DELETE", "one", path, "", 204)
	request("gm", "GET", "one", path, "", 404)
	if _, err := os.Stat(filepath.Join(campaignAttachmentDir(base, "one"), doc.ID)); !os.IsNotExist(err) {
		t.Fatal("deleted file remains")
	}
	if res := request("helper", "GET", "one", "", "", 200); res.Body.String() != "[]" {
		t.Fatal(res.Body)
	}
	var word bytes.Buffer
	zipper := zip.NewWriter(&word)
	if _, err := zipper.Create("word/document.xml"); err != nil {
		t.Fatal(err)
	}
	if err := zipper.Close(); err != nil {
		t.Fatal(err)
	}
	request("gm", "POST", "one", "?name=test.DOCX", word.String(), 201)
	request("gm", "POST", "one", "?name=test.chm", "ITSF\x03\x00\x00\x00", 400)
	if err := deleteV2Campaign(db, "one", base); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(campaignAttachmentDir(base, "one")); !os.IsNotExist(err) {
		t.Fatal("campaign files remain")
	}
	if res := request("gm", "GET", "two", "", "", 200); !strings.Contains(res.Body.String(), "module.pdf") {
		t.Fatal("other campaign was affected")
	}
}

func TestResumableCampaignAttachments(t *testing.T) {
	base, db, router := attachmentTestServer(t)
	file := "%PDF-" + strings.Repeat("a", attachmentChunkSize) + "%%EOF"
	digest := fmt.Sprintf("%x", sha256.Sum256([]byte(file)))
	meta := fmt.Sprintf(`{"name":"原文.pdf","size":%d}`, len(file))
	check := func(user, method, campaign, path, body string, status int, offset int64) {
		t.Helper()
		req := httptest.NewRequest(method, "/api/campaigns/"+campaign+"/attachments"+path, strings.NewReader(body))
		req.Header.Set("X-TRPG-User-Id", user)
		req.Header.Set("X-TRPG-Username", user)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("%s %s expected %d got %d: %s", method, path, status, rec.Code, rec.Body)
		}
		if offset >= 0 {
			var reply struct {
				Offset *int64 `json:"offset"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &reply); err != nil || reply.Offset == nil || *reply.Offset != offset {
				t.Fatalf("expected offset %d, got %s", offset, rec.Body)
			}
		}
	}
	start := "/uploads/" + digest
	chunk := func(offset int) string { return fmt.Sprintf("%s?offset=%d&size=%d", start, offset, len(file)) }
	first, last := file[:attachmentChunkSize], file[attachmentChunkSize:]
	check("player", "POST", "one", start, meta, 403, -1)
	check("gm", "POST", "one", "/uploads/invalid", meta, 400, -1)
	check("gm", "POST", "one", start, `{"name":"big.pdf","size":536870913}`, 413, -1)
	check("gm", "POST", "one", start, meta, 200, 0)
	check("gm", "PUT", "one", chunk(attachmentChunkSize), last, 409, -1)
	check("gm", "PUT", "one", chunk(0), first[:40], 400, -1)
	check("gm", "PUT", "one", chunk(0), first, 200, attachmentChunkSize)
	check("gm", "PUT", "one", chunk(0), first, 200, attachmentChunkSize)
	check("helper", "POST", "one", start, meta, 200, 0)
	check("gm", "POST", "two", start, meta, 200, 0)
	var count int64
	if err := db.Model(&campaignAttachment{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatal("partial upload was published")
	}
	// Restart the router with no in-memory state.
	router = gin.New()
	router.Use(testIdentity)
	registerCampaignAttachmentRoutes(router.Group("/api/campaigns"), db, base)
	check("gm", "POST", "one", start, meta, 200, attachmentChunkSize)
	check("player", "PUT", "one", chunk(attachmentChunkSize), last, 403, -1)
	check("gm", "PUT", "one", chunk(attachmentChunkSize), last, 200, int64(len(file)))
	check("gm", "POST", "one", start, meta, 201, int64(len(file)))
	check("gm", "POST", "one", start, meta, 200, int64(len(file)))
	var doc campaignAttachment
	if err := db.Take(&doc).Error; err != nil {
		t.Fatal(err)
	}
	content, err := os.ReadFile(filepath.Join(campaignAttachmentDir(base, "one"), doc.ID))
	if err != nil || string(content) != file || doc.Digest != digest {
		t.Fatal("resumed content mismatch")
	}

	check("gm", "PUT", "two", chunk(0), first, 200, attachmentChunkSize)
	check("gm", "PUT", "two", chunk(attachmentChunkSize), strings.Repeat("x", len(last)), 200, int64(len(file)))
	check("gm", "POST", "two", start, meta, 422, -1)
	check("gm", "POST", "two", start, meta, 200, 0)
	check("gm", "PUT", "two", chunk(0), first, 200, attachmentChunkSize)
	check("gm", "DELETE", "two", start, "", 204, -1)
	check("gm", "PUT", "two", chunk(0), first, 409, -1)
	check("gm", "POST", "two", start, meta, 200, 0)
	check("gm", "PUT", "two", chunk(0), first, 200, attachmentChunkSize)
	parts, err := filepath.Glob(filepath.Join(campaignAttachmentDir(base, "two"), ".uploads", "*.part"))
	if err != nil || len(parts) != 1 {
		t.Fatalf("bad partial files %v %v", parts, err)
	}
	old := time.Now().Add(-8 * 24 * time.Hour)
	if err := os.Chtimes(parts[0], old, old); err != nil {
		t.Fatal(err)
	}
	cleanupAttachmentUploads(base)
	check("gm", "POST", "two", start, meta, 200, 0)
}
