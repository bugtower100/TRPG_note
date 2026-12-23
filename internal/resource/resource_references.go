package resource

import (
	"encoding/hex"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"btr/internal/store"

	"gorm.io/gorm"
)

type V2CampaignDocument = store.V2CampaignDocument
type KV = store.KV

var resourceRefURLPattern = regexp.MustCompile(`/api/resources/file/([^"\s)]+)`)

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
		if ref, ok := normalizeResourceRef(typed); ok {
			refs[ref] = struct{}{}
		}
		for _, match := range resourceRefURLPattern.FindAllStringSubmatch(typed, -1) {
			if len(match) < 2 {
				continue
			}
			decoded, err := url.PathUnescape(match[1])
			if err == nil {
				if ref, ok := normalizeResourceRef(decoded); ok {
					refs[ref] = struct{}{}
				}
			}
		}
	}
}

// Resolve old references after a resource has been moved or its folder renamed.
func ResolveResourceRef(baseDir, raw string) (string, bool) {
	ref, ok := normalizeResourceRef(raw)
	if !ok {
		return "", false
	}
	if info, err := os.Stat(ResourceRefToFullPath(baseDir, ref)); err == nil && !info.IsDir() {
		return ref, true
	}
	assetDir := filepath.Join(baseDir, ResourceRootRef)
	name := filepath.Base(ref)
	if found, ok := findResourceRefByBaseName(assetDir, name); ok {
		return found, true
	}
	hash, _, _ := strings.Cut(name, "__")
	if decoded, err := hex.DecodeString(hash); err == nil && len(decoded) == 32 {
		return FindExistingResourceRefByHash(assetDir, hash)
	}
	return "", false
}

func referencedResourcePaths(db *gorm.DB, baseDir string) (map[string]bool, error) {
	var documents []string
	if err := db.Model(&V2CampaignDocument{}).Pluck("content_json", &documents).Error; err != nil {
		return nil, err
	}
	var collaborationDocuments []string
	if err := db.Model(&KV{}).Where("key LIKE ? OR key LIKE ? OR key LIKE ?", "campaign:%:team:%", "campaign:%:shares", "campaign:%:task_board").Pluck("value", &collaborationDocuments).Error; err != nil {
		return nil, err
	}
	documents = append(documents, collaborationDocuments...)
	refs := make(map[string]struct{})
	for _, document := range documents {
		var value any
		if err := json.Unmarshal([]byte(document), &value); err != nil {
			return nil, err
		}
		collectResourceRefsFromValue(value, refs)
	}
	paths := make(map[string]bool)
	for ref := range refs {
		if resolved, ok := ResolveResourceRef(baseDir, ref); ok {
			paths[resolved] = true
		}
	}
	return paths, nil
}
