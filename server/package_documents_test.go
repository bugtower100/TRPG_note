package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/uuid"
	"gorm.io/gorm"
)

func TestPackageDocumentRoundTrip(t *testing.T) {
	base, db, _ := attachmentTestServer(t)
	raw := []byte("%PDF-1.7\nexample\n%%EOF")
	doc := campaignAttachment{ID: uuid.NewString(), CampaignID: "one", Name: "样本.pdf", Type: "pdf",
		Size: int64(len(raw)), Digest: fmt.Sprintf("%x", sha256.Sum256(raw))}
	if err := db.Create(&doc).Error; err != nil {
		t.Fatal(err)
	}
	dir := campaignAttachmentDir(base, "one")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, doc.ID), raw, 0600); err != nil {
		t.Fatal(err)
	}
	ids := []string{doc.ID}
	if _, err := selectPackageDocuments(db, base, "player", []string{"one"}, ids); err != errCampaignForbidden {
		t.Fatalf("player export: %v", err)
	}
	if _, err := selectPackageDocuments(db, base, "gm", []string{"two"}, ids); err != gorm.ErrRecordNotFound {
		t.Fatalf("wrong campaign: %v", err)
	}
	selected, err := selectPackageDocuments(db, base, "helper", []string{"one"}, ids)
	if err != nil {
		t.Fatal(err)
	}
	docs := selected["one"]
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	if err := writePackageDocuments(zw, base, "one", docs); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	reader, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if err != nil {
		t.Fatal(err)
	}
	if err := bindPackageDocuments(reader, docs); err != nil {
		t.Fatal(err)
	}
	original := "[样本](#trpg-pdf/" + doc.ID + "/1:1:8,2:0:5)"
	if missingDocumentCount(original, docs) != 0 || missingDocumentCount(original+original, nil) != 1 {
		t.Fatal("wrong citation count")
	}
	save := func(*gorm.DB) error { return nil }
	corrupt := docs[0]
	corrupt.Digest = strings.Repeat("0", 64)
	value := original
	if err := importWithDocuments(db, base, "two", []packageDocument{corrupt}, &value, save); err != errInvalidDocument {
		t.Fatalf("corrupt original: %v", err)
	}
	fail := func(*gorm.DB) error { return gorm.ErrInvalidData }
	if err := importWithDocuments(db, base, "two", docs, &value, fail); err != gorm.ErrInvalidData {
		t.Fatalf("failed save: %v", err)
	}
	target := campaignAttachmentDir(base, "two")
	if files, err := os.ReadDir(target); err != nil || len(files) != 0 {
		t.Fatalf("rollback left files: %v, %v", files, err)
	}
	var count int64
	if err := db.Model(&campaignAttachment{}).Where("campaign_id = ?", "two").Count(&count).Error; err != nil || count != 0 {
		t.Fatal("rollback left records")
	}
	for range 2 {
		value = original
		if err := importWithDocuments(db, base, "two", docs, &value, save); err != nil {
			t.Fatal(err)
		}
		files, err := os.ReadDir(target)
		if err != nil || len(files) != 1 || files[0].Name() == doc.ID || value != strings.Replace(original, doc.ID, files[0].Name(), 1) {
			t.Fatalf("unexpected files or reference: %v, %s, %v", files, value, err)
		}
	}
	session := map[string]any{"resourceRefs": []any{map[string]any{
		"entityType": "documents", "entityId": doc.ID, "format": "pdf", "page": 12,
	}}}
	backup := backupCampaignBundle{CampaignData: map[string]any{"gameSessions": []any{session}}}
	prep := prepPackageContent{GameSessions: []map[string]any{session}}
	for _, item := range []any{session, backup, prep} {
		if missingDocumentCount(item, nil) != 1 || missingDocumentCount(item, docs) != 0 {
			t.Fatal("shelf reference missing in document preview")
		}
	}
	if err := importWithDocuments(db, base, "two", docs, &backup, save); err != nil {
		t.Fatal(err)
	}
	if err := importWithDocuments(db, base, "two", docs, &prep, save); err != nil {
		t.Fatal(err)
	}
	files, _ := os.ReadDir(target)
	for _, item := range []any{backup, prep} {
		if ids := citedDocumentIDs(item); len(ids) != 1 || ids[0] != files[0].Name() {
			t.Fatalf("shelf points to stale attachment: %v", ids)
		}
	}
}
