package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"unicode"

	"github.com/gin-gonic/gin"
)

func imageResourceInfo(ref string) gin.H {
	return gin.H{"ref": ref, "url": buildResourceURL(ref), "displayName": parseDisplayNameFromStored(filepath.Base(ref))}
}

func imageNames(dir string) (map[string]bool, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	names := make(map[string]bool)
	for _, entry := range entries {
		if !entry.IsDir() && isSupportedResourceExt(entry.Name()) {
			names[strings.ToLower(parseDisplayNameFromStored(entry.Name()))] = true
		}
	}
	return names, nil
}

func nextPasteName(dir, prefix string) (string, error) {
	names, err := imageNames(dir)
	if err != nil {
		return "", err
	}
	base := []rune(sanitizeFilenameBase(prefix + ".webp"))
	stem := string(base[:min(36, len(base))])
	for i := 1; ; i++ {
		name := fmt.Sprintf("%s-图片%02d", stem, i)
		if !names[strings.ToLower(strings.ReplaceAll(name, "_", " "))] {
			return name, nil
		}
	}
}

func registerResourceUploadRoutes(resourceAPI *gin.RouterGroup, assetDir string) {
	baseDir := filepath.Dir(assetDir)
	var mu sync.Mutex
	// The shared library deduplicates by content. Only the creator of a new
	// pasted file gets a rename token, never a later user pasting the same bytes.
	secret := []byte(rand.Text())
	tokenFor := func(ref string) string {
		mac := hmac.New(sha256.New, secret)
		mac.Write([]byte(ref))
		return fmt.Sprintf("%x", mac.Sum(nil))
	}
	resourceAPI.POST("/upload", func(c *gin.Context) {
		file, header, err := c.Request.FormFile("file")
		if err != nil {
			c.JSON(400, gin.H{"error": "file_required"})
			return
		}
		defer file.Close()
		if !isSupportedResourceExt(header.Filename) {
			c.JSON(400, gin.H{"error": "unsupported_file_type"})
			return
		}
		content, err := io.ReadAll(file)
		if err != nil {
			c.JSON(500, gin.H{"error": "read_file_failed"})
			return
		}
		hash := fmt.Sprintf("%x", sha256.Sum256(content))
		mu.Lock()
		defer mu.Unlock()
		if ref, ok := findExistingResourceRefByHash(assetDir, hash); ok {
			c.JSON(200, imageResourceInfo(ref))
			return
		}
		folder, ok := normalizeResourceFolderPath(c.PostForm("folderPath"))
		if !ok {
			c.JSON(400, gin.H{"error": "invalid_folder_path"})
			return
		}
		dir := resourceRefToFullPath(baseDir, folder)
		if err := os.MkdirAll(dir, 0755); err != nil {
			c.JSON(500, gin.H{"error": "create_folder_failed"})
			return
		}
		name := sanitizeFilenameBase(header.Filename)
		prefix := strings.TrimSpace(c.PostForm("pastePrefix"))
		if prefix != "" {
			name, err = nextPasteName(dir, prefix)
			if err != nil {
				c.JSON(500, gin.H{"error": "read_dir_failed"})
				return
			}
		}
		filename := hash + "__" + name + strings.ToLower(filepath.Ext(header.Filename))
		ref := folder + "/" + filename
		if err := os.WriteFile(resourceRefToFullPath(baseDir, ref), content, 0644); err != nil {
			c.JSON(500, gin.H{"error": "write_file_failed"})
			return
		}
		info := imageResourceInfo(ref)
		if prefix != "" {
			info["renameToken"] = tokenFor(ref)
		}
		c.JSON(200, info)
	})

	resourceAPI.POST("/rename", func(c *gin.Context) {
		var req struct{ Ref, Name, RenameToken string }
		if c.ShouldBindJSON(&req) != nil {
			c.JSON(400, gin.H{"error": "invalid_request"})
			return
		}
		if !hmac.Equal([]byte(req.RenameToken), []byte(tokenFor(req.Ref))) {
			c.JSON(403, gin.H{"error": "invalid_rename_token"})
			return
		}
		name := strings.TrimSpace(req.Name)
		ext := filepath.Ext(req.Ref)
		if strings.Trim(name, "._ ") == "" || strings.ContainsAny(name, `<>:"/\|?*`) || strings.IndexFunc(name, unicode.IsControl) >= 0 || len(name) > 160 {
			c.JSON(400, gin.H{"error": "invalid_image_name"})
			return
		}
		hash, _, _ := strings.Cut(filepath.Base(req.Ref), "__")
		ref := resourceParentPath(req.Ref) + "/" + hash + "__" + sanitizeFilenameBase(name+ext) + ext
		mu.Lock()
		defer mu.Unlock()
		src := resourceRefToFullPath(baseDir, req.Ref)
		if info, err := os.Lstat(src); err != nil || !info.Mode().IsRegular() {
			c.JSON(404, gin.H{"error": "image_not_found"})
			return
		}
		if ref != req.Ref {
			names, err := imageNames(filepath.Dir(src))
			if err != nil {
				c.JSON(500, gin.H{"error": "read_dir_failed"})
				return
			}
			next := parseDisplayNameFromStored(filepath.Base(ref))
			if names[strings.ToLower(next)] && !strings.EqualFold(next, parseDisplayNameFromStored(filepath.Base(req.Ref))) {
				c.JSON(409, gin.H{"error": "image_name_exists"})
				return
			}
			if err := os.Rename(src, resourceRefToFullPath(baseDir, ref)); err != nil {
				c.JSON(500, gin.H{"error": "rename_failed"})
				return
			}
		}
		c.JSON(200, imageResourceInfo(ref))
	})
}
