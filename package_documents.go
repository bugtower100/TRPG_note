package main

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/google/uuid"
	"gorm.io/gorm"
)

type packageDocument struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Type   string `json:"type"`
	Size   int64  `json:"size"`
	Digest string `json:"sha256"`
	entry  *zip.File
}

var sourceLinkPattern = regexp.MustCompile(`#trpg-(pdf|docx)/([\w-]{1,64})/[0-9]+:[0-9]+:[0-9]+`)
var errInvalidDocument = errors.New("invalid_document")

func missingDocumentCount(value any, docs []packageDocument) int {
	present := map[string]bool{}
	for _, doc := range docs {
		present[doc.ID] = true
	}
	count := 0
	for _, id := range citedDocumentIDs(value) {
		if !present[id] {
			count++
		}
	}
	return count
}

// A shelf link stores an attachment ID separately from Markdown excerpts.
func visitShelfDocuments(value any, visit func(map[string]any)) {
	switch item := value.(type) {
	case backupCampaignBundle:
		visitShelfDocuments(item.CampaignData, visit)
	case prepPackageContent:
		visitShelfDocuments(item.GameSessions, visit)
	case []map[string]any:
		for _, session := range item {
			visitShelfDocuments(session, visit)
		}
	case []any:
		for _, session := range item {
			visitShelfDocuments(session, visit)
		}
	case map[string]any:
		if sessions, ok := item["gameSessions"]; ok {
			visitShelfDocuments(sessions, visit)
		}
		refs, _ := item["resourceRefs"].([]any)
		for _, raw := range refs {
			if ref, ok := raw.(map[string]any); ok && ref["entityType"] == "documents" {
				visit(ref)
			}
		}
	}
}

func citedDocumentIDs(value any) []string {
	data, _ := json.Marshal(value)
	var ids []string
	seen := map[string]bool{}
	for _, match := range sourceLinkPattern.FindAllSubmatch(data, -1) {
		id := string(match[2])
		if !seen[id] {
			ids = append(ids, id)
			seen[id] = true
		}
	}
	visitShelfDocuments(value, func(ref map[string]any) {
		if id := stringFromAny(ref["entityId"]); id != "" && !seen[id] {
			ids = append(ids, id)
			seen[id] = true
		}
	})
	return ids
}

// Only use records belonging to the exporting manager's campaigns. Never take paths from a client bundle.
func selectPackageDocuments(db *gorm.DB, dir, userID string, campaigns, ids []string) (map[string][]packageDocument, error) {
	selected := map[string][]packageDocument{}
	if len(ids) == 0 {
		return selected, nil
	}
	var docs []campaignAttachment
	if err := db.Where("campaign_id IN ? AND id IN ? AND type IN ?", campaigns, ids, []string{"pdf", "docx"}).Find(&docs).Error; err != nil {
		return nil, err
	}
	if len(docs) != len(ids) {
		return nil, gorm.ErrRecordNotFound
	}
	for _, doc := range docs {
		if selected[doc.CampaignID] == nil {
			if err := checkAttachmentAccess(db, doc.CampaignID, userID); err != nil {
				return nil, err
			}
		}
		info, err := os.Stat(filepath.Join(campaignAttachmentDir(dir, doc.CampaignID), doc.ID))
		if err != nil || !info.Mode().IsRegular() || info.Size() != doc.Size {
			return nil, gorm.ErrRecordNotFound
		}
		selected[doc.CampaignID] = append(selected[doc.CampaignID], packageDocument{
			ID: doc.ID, Name: doc.Name, Type: doc.Type, Size: doc.Size, Digest: doc.Digest,
		})
	}
	return selected, nil
}

func writePackageDocuments(zw *zip.Writer, dir, campaignID string, docs []packageDocument) error {
	for _, doc := range docs {
		file, err := os.Open(filepath.Join(campaignAttachmentDir(dir, campaignID), doc.ID))
		if err != nil {
			return err
		}
		out, err := zw.CreateHeader(&zip.FileHeader{Name: "documents/" + doc.ID, Method: zip.Store})
		if err == nil {
			_, err = io.CopyN(out, file, doc.Size)
		}
		_ = file.Close()
		if err != nil {
			return err
		}
	}
	return nil
}

// Bind each declared original to one stored ZIP entry, without expanding the document into memory.
func bindPackageDocuments(reader *zip.Reader, docs []packageDocument) error {
	if len(docs) == 0 {
		return nil
	}
	entries := map[string]*zip.File{}
	for _, f := range reader.File {
		if strings.HasPrefix(f.Name, "documents/") {
			if entries[f.Name] != nil {
				return errInvalidDocument
			}
			entries[f.Name] = f
		}
	}
	for i := range docs {
		doc := &docs[i]
		id, err := uuid.Parse(doc.ID)
		entry := entries["documents/"+doc.ID]
		if err != nil || id.String() != doc.ID || doc.Type == "" || attachmentType(doc.Name) != doc.Type ||
			doc.Size <= 0 || doc.Size > maxAttachmentSize || len(doc.Digest) != sha256.Size*2 ||
			entry == nil || entry.Method != zip.Store || entry.UncompressedSize64 != uint64(doc.Size) || entry.CompressedSize64 != uint64(doc.Size) {
			return errInvalidDocument
		}
		doc.entry = entry
		delete(entries, entry.Name)
	}
	return nil
}

func extractDocument(doc packageDocument, target string) error {
	in, err := doc.entry.Open()
	if err != nil {
		return errInvalidDocument
	}
	defer in.Close()
	out, err := os.OpenFile(target, os.O_RDWR|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	hash := sha256.New()
	size, err := io.Copy(io.MultiWriter(out, hash), in)
	valid := err == nil && size == doc.Size && fmt.Sprintf("%x", hash.Sum(nil)) == doc.Digest && matchesAttachmentType(out, size, doc.Type)
	closeErr := out.Close()
	if !valid || closeErr != nil {
		_ = os.Remove(target)
		return errInvalidDocument
	}
	return nil
}

// Commit the restored attachments and the references in their notes together.
func importWithDocuments[T any](db *gorm.DB, baseDir, campaignID string, docs []packageDocument, value *T, save func(*gorm.DB) error) error {
	if len(docs) == 0 {
		return db.Transaction(save)
	}
	dir := campaignAttachmentDir(baseDir, campaignID)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	var created []string
	err := db.Transaction(func(tx *gorm.DB) error {
		ids := map[string]string{}
		for _, doc := range docs {
			var target campaignAttachment
			result := tx.Where("campaign_id = ? AND digest = ?", campaignID, doc.Digest).Limit(1).Find(&target)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected == 0 {
				target = campaignAttachment{ID: uuid.NewString(), CampaignID: campaignID, Digest: doc.Digest, Name: doc.Name, Type: doc.Type, Size: doc.Size}
				if err := tx.Create(&target).Error; err != nil {
					return err
				}
			} else if target.Type != doc.Type || target.Size != doc.Size {
				return errInvalidDocument
			}
			ids[doc.Type+"/"+doc.ID] = target.ID
			path := filepath.Join(dir, target.ID)
			if result.RowsAffected > 0 {
				if info, err := os.Stat(path); err == nil && info.Size() == doc.Size {
					continue
				}
			}
			if err := extractDocument(doc, path); err != nil {
				return err
			}
			created = append(created, path)
		}
		data, err := json.Marshal(value)
		if err != nil {
			return err
		}
		data = sourceLinkPattern.ReplaceAllFunc(data, func(link []byte) []byte {
			parts := strings.Split(string(link), "/")
			if id := ids[strings.TrimPrefix(parts[0], "#trpg-")+"/"+parts[1]]; id != "" {
				return []byte(parts[0] + "/" + id + "/" + parts[2])
			}
			return link
		})
		var updated T
		if err := json.Unmarshal(data, &updated); err != nil {
			return err
		}
		visitShelfDocuments(updated, func(ref map[string]any) {
			if next := ids[stringFromAny(ref["format"])+"/"+stringFromAny(ref["entityId"])]; next != "" {
				ref["entityId"] = next
			}
		})
		*value = updated
		return save(tx)
	})
	if err != nil {
		for _, path := range created {
			_ = os.Remove(path)
		}
	}
	return err
}
