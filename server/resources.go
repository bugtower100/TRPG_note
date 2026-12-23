package main

import (
	"fmt"
	"io/fs"
	"net/url"
	"os"
	pathpkg "path"
	"path/filepath"
	"sort"
	"strings"
	"unicode"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

const resourceRootRef = "graph_assets"

func normalizeResourceRef(ref string) (string, bool) {
	p, ok := normalizeResourceFolderPath(ref)
	if !ok || p == resourceRootRef {
		return "", false
	}
	return p, true
}

func normalizeResourceFolderPath(raw string) (string, bool) {
	p := strings.TrimSpace(strings.ReplaceAll(raw, "\\", "/"))
	p = strings.TrimPrefix(p, "/")
	if p == "" || p == "." {
		return resourceRootRef, true
	}
	cleaned := pathpkg.Clean("/" + p)
	cleaned = strings.TrimPrefix(cleaned, "/")
	if cleaned == "." || cleaned == "" {
		return resourceRootRef, true
	}
	if cleaned == ".." || strings.HasPrefix(cleaned, "../") {
		return "", false
	}
	if cleaned == resourceRootRef {
		return resourceRootRef, true
	}
	if !strings.HasPrefix(cleaned, resourceRootRef+"/") {
		cleaned = resourceRootRef + "/" + cleaned
	}
	if cleaned == resourceRootRef || strings.HasPrefix(cleaned, resourceRootRef+"/") {
		return cleaned, true
	}
	return "", false
}

func resourceRefToFullPath(baseDir, ref string) string {
	return filepath.Join(baseDir, filepath.FromSlash(ref))
}

func isSupportedResourceExt(name string) bool {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".png", ".jpg", ".jpeg", ".webp":
		return true
	default:
		return false
	}
}

func resourceParentPath(ref string) string {
	dir := pathpkg.Dir(ref)
	if dir == "." || dir == "/" {
		return resourceRootRef
	}
	return dir
}

func buildResourceURL(ref string) string {
	parts := strings.Split(ref, "/")
	for i := range parts {
		parts[i] = url.PathEscape(parts[i])
	}
	return "/api/resources/file/" + strings.Join(parts, "/")
}

func sanitizeFilenameBase(name string) string {
	base := strings.TrimSpace(name)
	base = strings.TrimSuffix(base, filepath.Ext(base))
	if base == "" {
		return "image"
	}
	var b strings.Builder
	lastUnderscore := false
	for _, r := range base {
		if r < 32 || strings.ContainsRune(`<>:"/\|?*`, r) {
			if !lastUnderscore {
				b.WriteRune('_')
				lastUnderscore = true
			}
			continue
		}
		if unicode.IsSpace(r) {
			if !lastUnderscore {
				b.WriteRune('_')
				lastUnderscore = true
			}
			continue
		}
		b.WriteRune(r)
		lastUnderscore = false
	}
	out := strings.Trim(b.String(), "._")
	if out == "" {
		return "image"
	}
	return out
}

func parseDisplayNameFromStored(filename string) string {
	ext := filepath.Ext(filename)
	stem := strings.TrimSuffix(filename, ext)
	if idx := strings.Index(stem, "__"); idx >= 0 && idx+2 < len(stem) {
		name := strings.TrimSpace(stem[idx+2:])
		name = strings.ReplaceAll(name, "_", " ")
		if name != "" {
			return name
		}
	}
	return stem
}

func findExistingResourceRefByHash(assetDir string, hash string) (string, bool) {
	prefix := hash + "__"
	var found string
	_ = filepath.WalkDir(assetDir, func(current string, d fs.DirEntry, err error) error {
		if err != nil || d == nil || d.IsDir() {
			return nil
		}
		name := d.Name()
		if !strings.HasPrefix(name, prefix) || !isSupportedResourceExt(name) {
			return nil
		}
		rel, relErr := filepath.Rel(filepath.Dir(assetDir), current)
		if relErr != nil {
			return nil
		}
		found = filepath.ToSlash(rel)
		return fs.SkipAll
	})
	return found, found != ""
}

func findResourceRefByBaseName(assetDir string, baseName string) (string, bool) {
	var found string
	_ = filepath.WalkDir(assetDir, func(current string, d fs.DirEntry, err error) error {
		if err != nil || d == nil || d.IsDir() || d.Name() != baseName {
			return nil
		}
		rel, relErr := filepath.Rel(filepath.Dir(assetDir), current)
		if relErr != nil {
			return nil
		}
		found = filepath.ToSlash(rel)
		return fs.SkipAll
	})
	return found, found != ""
}

func uniqueTargetPath(targetDir, fileName string) string {
	ext := filepath.Ext(fileName)
	base := strings.TrimSuffix(fileName, ext)
	candidate := filepath.Join(targetDir, fileName)
	index := 1
	for {
		if _, err := os.Stat(candidate); os.IsNotExist(err) {
			return candidate
		}
		candidate = filepath.Join(targetDir, fmt.Sprintf("%s__%d%s", base, index, ext))
		index++
	}
}

func scanResourceLibrary(assetDir string) ([]gin.H, []gin.H, error) {
	folders := []gin.H{}
	items := []gin.H{}
	err := filepath.WalkDir(assetDir, func(current string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if current == assetDir {
			return nil
		}
		rel, err := filepath.Rel(filepath.Dir(assetDir), current)
		if err != nil {
			return nil
		}
		refPath := filepath.ToSlash(rel)
		if d.IsDir() {
			info, infoErr := d.Info()
			if infoErr != nil {
				return nil
			}
			folders = append(folders, gin.H{
				"path":       refPath,
				"name":       pathpkg.Base(refPath),
				"parentPath": resourceParentPath(refPath),
				"updatedAt":  info.ModTime().UnixMilli(),
			})
			return nil
		}
		if !isSupportedResourceExt(d.Name()) {
			return nil
		}
		info, infoErr := d.Info()
		if infoErr != nil {
			return nil
		}
		items = append(items, gin.H{
			"ref":         refPath,
			"url":         buildResourceURL(refPath),
			"displayName": parseDisplayNameFromStored(d.Name()),
			"size":        info.Size(),
			"updatedAt":   info.ModTime().UnixMilli(),
			"parentPath":  resourceParentPath(refPath),
		})
		return nil
	})
	if err != nil {
		return nil, nil, err
	}
	sort.Slice(folders, func(i, j int) bool {
		left := fmt.Sprintf("%s/%s", folders[i]["parentPath"].(string), folders[i]["name"].(string))
		right := fmt.Sprintf("%s/%s", folders[j]["parentPath"].(string), folders[j]["name"].(string))
		return strings.ToLower(left) < strings.ToLower(right)
	})
	sort.Slice(items, func(i, j int) bool {
		leftParent := items[i]["parentPath"].(string)
		rightParent := items[j]["parentPath"].(string)
		if leftParent != rightParent {
			return strings.ToLower(leftParent) < strings.ToLower(rightParent)
		}
		leftTime := items[i]["updatedAt"].(int64)
		rightTime := items[j]["updatedAt"].(int64)
		if leftTime != rightTime {
			return leftTime > rightTime
		}
		return strings.ToLower(items[i]["displayName"].(string)) < strings.ToLower(items[j]["displayName"].(string))
	})
	return folders, items, nil
}

func registerResourceRoutes(resourceAPI *gin.RouterGroup, db *gorm.DB, cfg Config, assetDir string) {
	registerResourceUploadRoutes(resourceAPI, assetDir)

	resourceAPI.GET("/list", func(c *gin.Context) {
		folders, items, err := scanResourceLibrary(assetDir)
		if err != nil {
			c.JSON(500, gin.H{"error": "read_dir_failed"})
			return
		}
		c.JSON(200, gin.H{"folders": folders, "items": items})
	})

	resourceAPI.POST("/folders", func(c *gin.Context) {
		var body struct {
			Path string `json:"path"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		folderPath, ok := normalizeResourceFolderPath(body.Path)
		if !ok || folderPath == resourceRootRef {
			c.JSON(400, gin.H{"error": "invalid_folder_path"})
			return
		}
		full := resourceRefToFullPath(filepath.Dir(cfg.DBPath), folderPath)
		if err := os.MkdirAll(full, 0o755); err != nil {
			c.JSON(500, gin.H{"error": "create_folder_failed"})
			return
		}
		c.JSON(200, gin.H{"path": folderPath})
	})

	resourceAPI.POST("/folders/rename", func(c *gin.Context) {
		var body struct {
			Path    string `json:"path"`
			NewName string `json:"newName"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		sourcePath, ok := normalizeResourceFolderPath(body.Path)
		if !ok || sourcePath == resourceRootRef {
			c.JSON(400, gin.H{"error": "invalid_folder_path"})
			return
		}
		newName := sanitizeFilenameBase(body.NewName)
		if newName == "" || newName == "image" {
			c.JSON(400, gin.H{"error": "invalid_folder_name"})
			return
		}
		targetPath := pathpkg.Join(resourceParentPath(sourcePath), newName)
		if normalized, valid := normalizeResourceFolderPath(targetPath); !valid || normalized == sourcePath {
			c.JSON(400, gin.H{"error": "invalid_folder_name"})
			return
		} else {
			targetPath = normalized
		}
		sourceFull := resourceRefToFullPath(filepath.Dir(cfg.DBPath), sourcePath)
		targetFull := resourceRefToFullPath(filepath.Dir(cfg.DBPath), targetPath)
		if _, err := os.Stat(sourceFull); err != nil {
			c.JSON(404, gin.H{"error": "folder_not_found"})
			return
		}
		if _, err := os.Stat(targetFull); err == nil {
			c.JSON(409, gin.H{"error": "folder_exists"})
			return
		}
		if err := os.Rename(sourceFull, targetFull); err != nil {
			c.JSON(500, gin.H{"error": "rename_folder_failed"})
			return
		}
		c.JSON(200, gin.H{"path": targetPath})
	})

	resourceAPI.DELETE("/folders/*filepath", func(c *gin.Context) {
		raw := strings.TrimPrefix(c.Param("filepath"), "/")
		folderPath, ok := normalizeResourceFolderPath(raw)
		if !ok || folderPath == resourceRootRef {
			c.JSON(400, gin.H{"error": "invalid_folder_path"})
			return
		}
		full := resourceRefToFullPath(filepath.Dir(cfg.DBPath), folderPath)
		used, err := referencedResourcePaths(db, filepath.Dir(cfg.DBPath))
		if err != nil {
			c.JSON(500, gin.H{"error": "无法检查资源引用，未执行删除"})
			return
		}
		for ref := range used {
			if strings.HasPrefix(ref, folderPath+"/") {
				c.JSON(409, gin.H{"error": "分类中仍有被资料引用的图片，请先移除引用"})
				return
			}
		}
		if !strings.HasPrefix(filepath.Clean(full), filepath.Clean(filepath.Dir(cfg.DBPath))) {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		if err := os.RemoveAll(full); err != nil {
			c.JSON(500, gin.H{"error": "delete_folder_failed"})
			return
		}
		c.Status(204)
	})

	resourceAPI.POST("/move", func(c *gin.Context) {
		var body struct {
			Refs         []string `json:"refs"`
			TargetFolder string   `json:"targetFolder"`
		}
		if err := c.ShouldBindJSON(&body); err != nil || len(body.Refs) == 0 {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		targetFolder, ok := normalizeResourceFolderPath(body.TargetFolder)
		if !ok {
			c.JSON(400, gin.H{"error": "invalid_target_folder"})
			return
		}
		targetDir := resourceRefToFullPath(filepath.Dir(cfg.DBPath), targetFolder)
		if err := os.MkdirAll(targetDir, 0o755); err != nil {
			c.JSON(500, gin.H{"error": "create_folder_failed"})
			return
		}
		failed := make([]string, 0)
		moved := make([]gin.H, 0, len(body.Refs))
		for _, raw := range body.Refs {
			ref, ok := resolveResourceRef(filepath.Dir(cfg.DBPath), raw)
			if !ok {
				failed = append(failed, raw)
				continue
			}
			sourceFull := resourceRefToFullPath(filepath.Dir(cfg.DBPath), ref)
			if resourceParentPath(ref) == targetFolder {
				moved = append(moved, gin.H{"from": raw, "to": ref})
				continue
			}
			targetFull := filepath.Join(targetDir, filepath.Base(ref))
			if filepath.Clean(targetFull) == filepath.Clean(sourceFull) {
				moved = append(moved, gin.H{"from": raw, "to": ref})
				continue
			}
			if _, err := os.Stat(targetFull); err == nil {
				targetFull = uniqueTargetPath(targetDir, filepath.Base(ref))
			}
			if err := os.Rename(sourceFull, targetFull); err != nil {
				failed = append(failed, raw)
				continue
			}
			rel, err := filepath.Rel(filepath.Dir(cfg.DBPath), targetFull)
			if err != nil {
				failed = append(failed, raw)
				continue
			}
			moved = append(moved, gin.H{"from": raw, "to": filepath.ToSlash(rel)})
		}
		status := 200
		if len(failed) > 0 {
			status = 207
		}
		c.JSON(status, gin.H{"moved": moved, "failed": failed})
	})

	resourceAPI.DELETE("/file/*filepath", func(c *gin.Context) {
		raw := strings.TrimPrefix(c.Param("filepath"), "/")
		ref, ok := normalizeResourceRef(raw)
		if !ok {
			c.JSON(400, gin.H{"error": "invalid_ref"})
			return
		}
		if resolved, found := resolveResourceRef(filepath.Dir(cfg.DBPath), ref); found {
			ref = resolved
		}
		used, err := referencedResourcePaths(db, filepath.Dir(cfg.DBPath))
		if err != nil {
			c.JSON(500, gin.H{"error": "无法检查资源引用，未执行删除"})
			return
		}
		if used[ref] {
			c.JSON(409, gin.H{"error": "图片仍被资料引用，请先移除引用"})
			return
		}
		full := filepath.Join(filepath.Dir(cfg.DBPath), ref)
		if !strings.HasPrefix(filepath.Clean(full), filepath.Clean(filepath.Dir(cfg.DBPath))) {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		if err := os.Remove(full); err != nil {
			if os.IsNotExist(err) {
				c.Status(204)
				return
			}
			c.JSON(500, gin.H{"error": "delete_failed"})
			return
		}
		c.Status(204)
	})

	resourceAPI.POST("/delete-batch", func(c *gin.Context) {
		var body struct {
			Refs []string `json:"refs"`
		}
		if err := c.ShouldBindJSON(&body); err != nil || len(body.Refs) == 0 {
			c.JSON(400, gin.H{"error": "invalid_payload"})
			return
		}
		used, err := referencedResourcePaths(db, filepath.Dir(cfg.DBPath))
		if err != nil {
			c.JSON(500, gin.H{"error": "无法检查资源引用，未执行删除"})
			return
		}
		failed := make([]string, 0)
		blocked := make([]string, 0)
		for _, raw := range body.Refs {
			ref, ok := normalizeResourceRef(raw)
			if !ok {
				failed = append(failed, raw)
				continue
			}
			if resolved, found := resolveResourceRef(filepath.Dir(cfg.DBPath), ref); found {
				ref = resolved
			}
			if used[ref] {
				blocked = append(blocked, raw)
				continue
			}
			full := filepath.Join(filepath.Dir(cfg.DBPath), ref)
			if !strings.HasPrefix(filepath.Clean(full), filepath.Clean(filepath.Dir(cfg.DBPath))) {
				failed = append(failed, raw)
				continue
			}
			if err := os.Remove(full); err != nil && !os.IsNotExist(err) {
				failed = append(failed, raw)
			}
		}
		if len(failed) > 0 || len(blocked) > 0 {
			c.JSON(207, gin.H{"failed": failed, "blocked": blocked})
			return
		}
		c.Status(204)
	})

	resourceAPI.GET("/file/*filepath", func(c *gin.Context) {
		raw := strings.TrimPrefix(c.Param("filepath"), "/")
		p, ok := normalizeResourceRef(raw)
		if !ok {
			c.Status(404)
			return
		}
		resolved, found := resolveResourceRef(filepath.Dir(cfg.DBPath), p)
		if !found {
			c.Status(404)
			return
		}
		full := resourceRefToFullPath(filepath.Dir(cfg.DBPath), resolved)
		if !strings.HasPrefix(filepath.Clean(full), filepath.Clean(filepath.Dir(cfg.DBPath))) {
			c.Status(403)
			return
		}
		c.Header("Cache-Control", "public, max-age=31536000")
		c.File(full)
	})
}
