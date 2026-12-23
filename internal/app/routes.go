package app

import (
	"path/filepath"

	"btr/internal/auth"
	"btr/internal/resource"

	"gorm.io/gorm"
)

func RegisterAllRoutes(h *HumaRouter, db *gorm.DB, cfg Config, bundleTokenSigner *BundleWriteTokenSigner, automaticBackupManager *AutomaticBackupManager) {
	systemAPI := h.Group("/api/system")
	resourceAPI := h.Group("/api/resources")
	campaignAPI := h.Group("/api/campaigns")
	v2CampaignAPI := h.Group("/api/v2/campaigns")
	backupAPI := h.Group("/api/backups")
	prepPackageAPI := h.Group("/api/prep-packages")
	authAPI := h.Group("/api/auth")
	assetDir := filepath.Join(filepath.Dir(cfg.DBPath), "graph_assets")

	auth.RegisterAuthRoutes(authAPI, db, cfg.AuthMode)

	registerBackupRoutes(backupAPI, db, cfg)
	registerPrepPackageRoutes(prepPackageAPI, db, cfg)
	if automaticBackupManager != nil {
		registerAutomaticBackupRoutes(backupAPI, automaticBackupManager)
	} else {
		registerAutomaticBackupRoutes(backupAPI, nil)
	}
	registerLocationMapRoutes(campaignAPI, db)
	registerCampaignAttachmentRoutes(campaignAPI, db, filepath.Dir(cfg.DBPath))
	registerRecycleBinRoutes(campaignAPI, db)
	registerLocationMapDrawingRoutes(campaignAPI, db)
	registerMigrationRoutes(systemAPI, db, cfg)
	registerCampaignConfigRoutes(campaignAPI, db)
	registerCharacterSheetRoutes(campaignAPI, db)
	registerCampaignShareRoutes(campaignAPI, db)
	registerCampaignVersionRoutes(campaignAPI, db)
	registerTeamNoteRoutes(campaignAPI, db)
	registerSessionTaskRoutes(campaignAPI, db)
	registerV2CampaignRoutes(v2CampaignAPI, db, cfg, bundleTokenSigner)
	resource.RegisterResourceRoutes(resourceAPI, db, filepath.Dir(cfg.DBPath), assetDir)
}
