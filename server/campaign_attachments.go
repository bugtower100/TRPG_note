package main

import (
	"archive/zip"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

const maxAttachmentSize = 512 << 20

// Originals are private to the campaign managers, separate from shared images and bundle saves.
type campaignAttachment struct {
	ID         string `gorm:"primaryKey" json:"id"`
	CampaignID string `gorm:"uniqueIndex:idx_campaign_digest" json:"campaignId"`
	Digest     string `gorm:"uniqueIndex:idx_campaign_digest" json:"-"`
	Name       string `json:"name"`
	Type       string `json:"type"`
	Size       int64  `json:"size"`
	CreatedAt  int64  `gorm:"autoCreateTime:milli" json:"createdAt"`
}

func campaignAttachmentDir(baseDir, campaignID string) string {
	return filepath.Join(baseDir, "campaign_documents", fmt.Sprintf("%x", sha256.Sum256([]byte(campaignID))))
}

func attachmentType(name string) string {
	if !utf8.ValidString(name) || len(name) > 255 || strings.ContainsAny(name, `/\:*?"<>|`) ||
		strings.IndexFunc(name, unicode.IsControl) >= 0 {
		return ""
	}
	ext := filepath.Ext(name)
	if strings.Trim(strings.TrimSuffix(name, ext), " .") == "" {
		return ""
	}
	switch strings.ToLower(ext) {
	case ".pdf", ".docx":
		return strings.ToLower(ext[1:])
	}
	return ""
}

func matchesAttachmentType(f *os.File, size int64, kind string) bool {
	var header [5]byte
	if _, err := f.ReadAt(header[:], 0); err != nil {
		return false
	}
	switch kind {
	case "pdf":
		return string(header[:]) == "%PDF-"
	case "docx":
		archive, err := zip.NewReader(f, size)
		if err == nil {
			for _, part := range archive.File {
				if part.Name == "word/document.xml" {
					return true
				}
			}
		}
	}
	return false
}

func checkAttachmentAccess(db *gorm.DB, campaignID, userID string) error {
	cfg, err := loadCampaignConfigOptional(db, campaignID)
	if err != nil {
		return err
	}
	if cfg == nil {
		return gorm.ErrRecordNotFound
	}
	if !isCampaignManagerRole(memberRole(*cfg, userID)) {
		return errCampaignForbidden
	}
	return nil
}

func attachmentError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, errCampaignForbidden):
		c.AbortWithStatusJSON(403, gin.H{"error": "forbidden"})
	case errors.Is(err, gorm.ErrRecordNotFound), errors.Is(err, os.ErrNotExist):
		c.AbortWithStatusJSON(404, gin.H{"error": "not_found"})
	default:
		c.AbortWithStatusJSON(500, gin.H{"error": "attachment_storage_error"})
	}
}

func registerCampaignAttachmentRoutes(api *gin.RouterGroup, db *gorm.DB, baseDir string) {
	group := api.Group("/:campaignId/attachments", func(c *gin.Context) {
		userID, username := requestUser(c)
		if userID == "" || username == "" {
			c.AbortWithStatusJSON(400, gin.H{"error": "missing_identity"})
			return
		}
		c.Header("Cache-Control", "private, no-store")
		if err := checkAttachmentAccess(db, c.Param("campaignId"), userID); err != nil {
			attachmentError(c, err)
		}
	})
	group.GET("", func(c *gin.Context) {
		var docs []campaignAttachment
		if err := db.Where("campaign_id = ?", c.Param("campaignId")).Order("created_at DESC").Find(&docs).Error; err != nil {
			attachmentError(c, err)
			return
		}
		c.JSON(200, docs)
	})
	group.POST("", func(c *gin.Context) {
		uploadCampaignAttachment(c, db, baseDir)
	})
	registerAttachmentUploadRoutes(group, db, baseDir)

	item := group.Group("/:attachmentId", func(c *gin.Context) {
		var doc campaignAttachment
		if err := db.Where("campaign_id = ? AND id = ?", c.Param("campaignId"), c.Param("attachmentId")).Take(&doc).Error; err != nil {
			attachmentError(c, err)
			return
		}
		c.Set("attachment", doc)
	})
	item.GET("", func(c *gin.Context) {
		doc := c.MustGet("attachment").(campaignAttachment)
		file, err := os.Open(filepath.Join(campaignAttachmentDir(baseDir, doc.CampaignID), doc.ID))
		if err != nil {
			attachmentError(c, err)
			return
		}
		defer file.Close()
		c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": doc.Name}))
		c.Header("Content-Type", "application/octet-stream")
		c.Header("X-Content-Type-Options", "nosniff")
		http.ServeContent(c.Writer, c.Request, doc.Name, time.UnixMilli(doc.CreatedAt), file)
	})
	item.PATCH("", func(c *gin.Context) {
		doc := c.MustGet("attachment").(campaignAttachment)
		var req struct {
			Name string `json:"name"`
		}
		if c.ShouldBindJSON(&req) != nil || attachmentType(strings.TrimSpace(req.Name)) != doc.Type {
			c.JSON(400, gin.H{"error": "invalid_attachment_name"})
			return
		}
		doc.Name = strings.TrimSpace(req.Name)
		result := db.Model(&doc).Update("name", doc.Name)
		if result.Error != nil {
			attachmentError(c, result.Error)
			return
		}
		if result.RowsAffected == 0 {
			attachmentError(c, gorm.ErrRecordNotFound)
			return
		}
		c.JSON(200, doc)
	})
	item.DELETE("", func(c *gin.Context) {
		doc := c.MustGet("attachment").(campaignAttachment)
		err := db.Transaction(func(tx *gorm.DB) error {
			if err := tx.Delete(&doc).Error; err != nil {
				return err
			}
			err := os.Remove(filepath.Join(campaignAttachmentDir(baseDir, doc.CampaignID), doc.ID))
			if os.IsNotExist(err) {
				return nil
			}
			return err
		})
		if err != nil {
			attachmentError(c, err)
			return
		}
		c.Status(204)
	})
}

func uploadCampaignAttachment(c *gin.Context, db *gorm.DB, baseDir string) {
	name := strings.TrimSpace(c.Query("name"))
	doc := campaignAttachment{ID: uuid.NewString(), CampaignID: c.Param("campaignId"), Name: name, Type: attachmentType(name)}
	if doc.Type == "" {
		c.JSON(400, gin.H{"error": "invalid_attachment_name"})
		return
	}
	if c.Request.ContentLength > maxAttachmentSize {
		c.JSON(413, gin.H{"error": "attachment_too_large"})
		return
	}
	dir := campaignAttachmentDir(baseDir, doc.CampaignID)
	if err := os.MkdirAll(dir, 0700); err != nil {
		attachmentError(c, err)
		return
	}
	file, err := os.CreateTemp(dir, ".upload-*")
	if err != nil {
		attachmentError(c, err)
		return
	}
	defer os.Remove(file.Name())
	defer file.Close()

	hash := sha256.New()
	doc.Size, err = io.Copy(io.MultiWriter(file, hash), http.MaxBytesReader(c.Writer, c.Request.Body, maxAttachmentSize))
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			c.JSON(413, gin.H{"error": "attachment_too_large"})
		} else {
			attachmentError(c, err)
		}
		return
	}
	if !matchesAttachmentType(file, doc.Size, doc.Type) {
		c.JSON(415, gin.H{"error": "invalid_attachment_format"})
		return
	}
	if err := file.Close(); err != nil {
		attachmentError(c, err)
		return
	}
	doc.Digest = fmt.Sprintf("%x", hash.Sum(nil))
	saved, status, err := publishAttachment(c, db, dir, file.Name(), doc)
	if err != nil {
		attachmentError(c, err)
		return
	}
	c.JSON(status, saved)
}

func publishAttachment(c *gin.Context, db *gorm.DB, dir, staged string, doc campaignAttachment) (campaignAttachment, int, error) {
	userID, _ := requestUser(c)
	status := http.StatusCreated
	// The campaign or role can change during a long upload. Only publish a complete file.
	err := db.Transaction(func(tx *gorm.DB) error {
		if err := checkAttachmentAccess(tx, doc.CampaignID, userID); err != nil {
			return err
		}
		var existing campaignAttachment
		result := tx.Where("campaign_id = ? AND digest = ?", doc.CampaignID, doc.Digest).Limit(1).Find(&existing)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected > 0 {
			doc = existing
			status = http.StatusOK
			// A database restored without its file directory still has the original ID.
			original := filepath.Join(dir, existing.ID)
			if _, err := os.Stat(original); os.IsNotExist(err) {
				return os.Rename(staged, original)
			} else {
				return err
			}
		}
		if err := tx.Create(&doc).Error; err != nil {
			return err
		}
		return os.Rename(staged, filepath.Join(dir, doc.ID))
	})
	return doc, status, err
}
