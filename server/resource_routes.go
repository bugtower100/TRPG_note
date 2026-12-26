package main

import (
	"path/filepath"

	"btr/server/internal/auth"
	"btr/server/internal/resource"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func registerResourceRoutes(group *gin.RouterGroup, db *gorm.DB, cfg Config, assetDir string) {
	resource.RegisterRoutes(group, db, filepath.Dir(cfg.DBPath), assetDir, auth.RequireAdmin)
}
