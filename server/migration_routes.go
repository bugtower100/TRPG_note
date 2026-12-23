package main

import (
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func registerMigrationRoutes(systemAPI *apiGroup, db *gorm.DB, cfg Config) {
	systemAPI.GET("/health", func(c *gin.Context) {
		c.JSON(200, gin.H{"status": "ok"})
	})
	systemAPI.GET("/migration/status", func(c *gin.Context) {
		status, err := buildMigrationStatus(db)
		if err != nil {
			c.JSON(500, gin.H{"error": "migration_status_failed"})
			return
		}
		c.JSON(200, status)
	})
	systemAPI.POST("/migration/start", func(c *gin.Context) {
		result, err := startMigration(cfg, db)
		if err != nil {
			statusCode := 500
			if err.Error() == "migration_already_running" {
				statusCode = 409
			}
			c.JSON(statusCode, gin.H{"error": err.Error()})
			return
		}
		c.JSON(200, result)
	})
}
