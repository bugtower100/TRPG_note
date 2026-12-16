package main

import (
	"archive/zip"
	"mime/multipart"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

// Keep at most one preview per user. Multipart spills large files to disk, so the
// preview and the import can share a ReaderAt without uploading the archive twice.
type packagePreview struct {
	form  *multipart.Form
	token string
}

type packagePreviews struct {
	pending sync.Map
}

func (p *packagePreviews) take(userID, token string) *multipart.Form {
	v, ok := p.pending.Load(userID)
	if !ok || v.(*packagePreview).token != token || !p.pending.CompareAndDelete(userID, v) {
		return nil
	}
	return v.(*packagePreview).form
}

func (p *packagePreviews) keep(userID string, form *multipart.Form) string {
	token := uuid.NewString()
	if old, ok := p.pending.Swap(userID, &packagePreview{form, token}); ok {
		_ = old.(*packagePreview).form.RemoveAll()
	}
	time.AfterFunc(15*time.Minute, func() {
		if expired := p.take(userID, token); expired != nil {
			_ = expired.RemoveAll()
		}
	})
	return token
}

func openPackage(c *gin.Context, form *multipart.Form) (*zip.Reader, multipart.File, string) {
	if len(form.File["file"]) != 1 {
		c.JSON(400, gin.H{"error": "file_required"})
		return nil, nil, ""
	}
	header := form.File["file"][0]
	file, err := header.Open()
	if err != nil {
		c.JSON(500, gin.H{"error": "read_failed"})
		return nil, nil, ""
	}
	reader, err := zip.NewReader(file, header.Size)
	if err != nil {
		_ = file.Close()
		c.JSON(400, gin.H{"error": "invalid_zip"})
		return nil, nil, ""
	}
	return reader, file, header.Filename
}
