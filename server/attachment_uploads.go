package main

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

const attachmentChunkSize = 512 << 10
const uploadRetention = 7 * 24 * time.Hour

// Serialize writes to a partial file without holding a lock while receiving network data.
var uploadLocks [64]sync.Mutex

func lockUpload(path string) func() {
	key := sha256.Sum256([]byte(path))
	mu := &uploadLocks[int(key[0])%len(uploadLocks)]
	mu.Lock()
	return mu.Unlock
}

func registerAttachmentUploadRoutes(group *gin.RouterGroup, db *gorm.DB, baseDir string) {
	upload := group.Group("/uploads/:digest", func(c *gin.Context) {
		digest := c.Param("digest")
		if raw, err := hex.DecodeString(digest); err != nil || len(raw) != sha256.Size || digest != strings.ToLower(digest) {
			c.AbortWithStatusJSON(400, gin.H{"error": "invalid_digest"})
			return
		}
		userID, _ := requestUser(c)
		dir := campaignAttachmentDir(baseDir, c.Param("campaignId"))
		key := sha256.Sum256([]byte(userID + ":" + digest))
		c.Set("partial", filepath.Join(dir, ".uploads", fmt.Sprintf("%x.part", key)))
	})
	upload.POST("", func(c *gin.Context) {
		syncAttachmentUpload(c, db, campaignAttachmentDir(baseDir, c.Param("campaignId")))
	})
	upload.PUT("", appendAttachmentChunk)
	upload.DELETE("", func(c *gin.Context) {
		path := c.MustGet("partial").(string)
		defer lockUpload(path)()
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
			attachmentError(c, err)
			return
		}
		c.Status(204)
	})
}

// Both start and resume use the server's length. A completed upload can be
// acknowledged again after the client loses the final response.
func syncAttachmentUpload(c *gin.Context, db *gorm.DB, dir string) {
	var req struct {
		Name string `json:"name"`
		Size int64  `json:"size"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	if c.ShouldBindJSON(&req) != nil || req.Size <= 0 || attachmentType(strings.TrimSpace(req.Name)) == "" {
		c.JSON(400, gin.H{"error": "invalid_attachment_name"})
		return
	}
	if req.Size > maxAttachmentSize {
		c.JSON(413, gin.H{"error": "attachment_too_large"})
		return
	}
	name := strings.TrimSpace(req.Name)
	doc := campaignAttachment{CampaignID: c.Param("campaignId"), Digest: c.Param("digest"), Size: req.Size, Name: name, Type: attachmentType(name)}
	path := c.MustGet("partial").(string)
	defer lockUpload(path)()

	var existing campaignAttachment
	result := db.Where("campaign_id = ? AND digest = ?", doc.CampaignID, doc.Digest).Limit(1).Find(&existing)
	if result.Error != nil {
		attachmentError(c, result.Error)
		return
	}
	if result.RowsAffected > 0 {
		if existing.Size != doc.Size || existing.Type != doc.Type {
			c.JSON(415, gin.H{"error": "invalid_attachment_format"})
			return
		}
		if _, err := os.Stat(filepath.Join(dir, existing.ID)); err == nil {
			os.Remove(path)
			c.JSON(200, gin.H{"offset": existing.Size, "document": existing})
			return
		} else if !os.IsNotExist(err) {
			attachmentError(c, err)
			return
		}
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		attachmentError(c, err)
		return
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		attachmentError(c, err)
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		attachmentError(c, err)
		return
	}
	offset := info.Size()
	if offset != req.Size {
		// A crash mid-write can leave a short tail. Only acknowledge whole chunks.
		if offset > req.Size || time.Since(info.ModTime()) > uploadRetention {
			offset = 0
		}
		offset -= offset % attachmentChunkSize
		if offset != info.Size() {
			if err := file.Truncate(offset); err != nil {
				attachmentError(c, err)
				return
			}
		}
		c.JSON(200, gin.H{"offset": offset, "chunkSize": attachmentChunkSize})
		return
	}

	hash := sha256.New()
	if _, err := io.Copy(hash, file); err != nil {
		attachmentError(c, err)
		return
	}
	valid := matchesAttachmentType(file, req.Size, doc.Type)
	if err := file.Close(); err != nil {
		attachmentError(c, err)
		return
	}
	if hex.EncodeToString(hash.Sum(nil)) != doc.Digest {
		os.Remove(path)
		c.JSON(422, gin.H{"error": "digest_mismatch"})
		return
	}
	if !valid {
		os.Remove(path)
		c.JSON(415, gin.H{"error": "invalid_attachment_format"})
		return
	}
	doc.ID = uuid.NewString()
	saved, status, err := publishAttachment(c, db, dir, path, doc)
	if err != nil {
		attachmentError(c, err)
		return
	}
	os.Remove(path)
	c.JSON(status, gin.H{"offset": saved.Size, "document": saved})
}

func appendAttachmentChunk(c *gin.Context) {
	offset, errOffset := strconv.ParseInt(c.Query("offset"), 10, 64)
	size, errSize := strconv.ParseInt(c.Query("size"), 10, 64)
	if errOffset != nil || errSize != nil || offset < 0 || offset%attachmentChunkSize != 0 || size <= offset || size > maxAttachmentSize {
		c.JSON(400, gin.H{"error": "invalid_chunk"})
		return
	}
	length := min(int64(attachmentChunkSize), size-offset)
	chunk, err := io.ReadAll(io.LimitReader(c.Request.Body, length+1))
	if err != nil || int64(len(chunk)) != length {
		c.JSON(400, gin.H{"error": "invalid_chunk"})
		return
	}
	path := c.MustGet("partial").(string)
	defer lockUpload(path)()
	file, err := os.OpenFile(path, os.O_WRONLY, 0600)
	if os.IsNotExist(err) {
		c.JSON(409, gin.H{"error": "upload_missing"})
		return
	}
	if err != nil {
		attachmentError(c, err)
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		attachmentError(c, err)
		return
	}
	if info.Size() >= offset+length && info.Size() <= size {
		c.JSON(200, gin.H{"offset": info.Size()})
		return
	}
	if info.Size() != offset {
		c.JSON(409, gin.H{"error": "offset_mismatch"})
		return
	}
	if _, err := file.WriteAt(chunk, offset); err != nil {
		file.Truncate(offset)
		attachmentError(c, err)
		return
	}
	if err := file.Sync(); err != nil {
		attachmentError(c, err)
		return
	}
	c.JSON(200, gin.H{"offset": offset + length})
}

func cleanupAttachmentUploads(baseDir string) {
	root := filepath.Join(baseDir, "campaign_documents")
	campaigns, _ := os.ReadDir(root)
	for _, campaign := range campaigns {
		if !campaign.IsDir() {
			continue
		}
		dir := filepath.Join(root, campaign.Name(), ".uploads")
		parts, _ := os.ReadDir(dir)
		for _, part := range parts {
			if !strings.HasSuffix(part.Name(), ".part") {
				continue
			}
			path := filepath.Join(dir, part.Name())
			unlock := lockUpload(path)
			if info, err := os.Stat(path); err == nil && time.Since(info.ModTime()) > uploadRetention {
				os.Remove(path)
			}
			unlock()
		}
	}
}
