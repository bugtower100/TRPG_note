package main

import (
	"flag"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/spf13/viper"
	"gorm.io/gorm"
)

// Portable test builds bind to loopback via -ldflags to keep bundled notes local.
var listenHost = "0.0.0.0"

type Config struct {
	Port     int    `mapstructure:"port"`
	DBPath   string `mapstructure:"db_path"`
	Host     string `mapstructure:"host"`
	AuthMode string `mapstructure:"auth_mode"`
}

func loadConfig() Config {
	viper.SetDefault("port", 8080)
	viper.SetDefault("db_path", "data/storage.db")
	viper.SetDefault("host", "")
	viper.SetDefault("auth_mode", authModeLocal)
	viper.SetEnvPrefix("BTR")
	viper.AutomaticEnv()
	viper.SetConfigName("config")
	viper.SetConfigType("yaml")
	viper.AddConfigPath(".")
	viper.AddConfigPath("server")
	_ = viper.ReadInConfig()

	var cfg Config
	if err := viper.Unmarshal(&cfg); err != nil {
		log.Fatalf("failed to unmarshal config: %v", err)
	}
	return cfg
}

func ensureDir(path string) {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		log.Fatalf("failed to create dir %s: %v", dir, err)
	}
}

func openDB(cfg Config) *gorm.DB {
	ensureDir(cfg.DBPath)
	db, err := gorm.Open(sqlite.Open(cfg.DBPath), &gorm.Config{})
	if err != nil {
		log.Fatalf("failed to open database: %v", err)
	}
	// SQLite has one writer. Sharing one connection prevents a history write
	// from racing a bundle transaction that is upgrading its read lock.
	sqlDB, err := db.DB()
	if err != nil {
		log.Fatalf("failed to get database connection: %v", err)
	}
	sqlDB.SetMaxOpenConns(1)
	if err := db.AutoMigrate(&KV{}, &AppMeta{}, &SchemaMigration{}); err != nil {
		log.Fatalf("failed to migrate database: %v", err)
	}
	if err := ensureMigrationFoundation(db); err != nil {
		log.Fatalf("failed to initialize migration foundation: %v", err)
	}
	if err := ensureReadyV2SchemaTables(db); err != nil {
		log.Fatalf("failed to ensure ready v2 schema tables: %v", err)
	}
	return db
}

func main() {
	// flags
	showConsole := flag.Bool("show-console", false, "Windows上显示控制台界面")
	hideUI := flag.Bool("hide-ui", false, "启动时不弹出UI")
	exportOpenAPI := flag.String("export-openapi", "", "导出 OpenAPI JSON 到指定文件后退出")
	// multi-instance flag is ignored to enforce single instance
	_ = flag.Bool("multi-instance", false, "允许在Windows上运行多个实例（已禁用）")
	_ = flag.Bool("m", false, "multi-instance 的短旗（已禁用）")
	flag.Parse()

	if strings.TrimSpace(*exportOpenAPI) != "" {
		openAPIBytes, err := buildOpenAPISpec()
		if err != nil {
			log.Fatalf("failed to build OpenAPI spec: %v", err)
		}
		targetPath := filepath.Clean(strings.TrimSpace(*exportOpenAPI))
		if err := os.MkdirAll(filepath.Dir(targetPath), 0o755); err != nil {
			log.Fatalf("failed to create OpenAPI output dir: %v", err)
		}
		if err := os.WriteFile(targetPath, openAPIBytes, 0o644); err != nil {
			log.Fatalf("failed to export OpenAPI spec: %v", err)
		}
		log.Printf("OpenAPI spec exported to %s", targetPath)
		return
	}
	if !checkStartupDirectory() {
		return
	}

	cfg := loadConfig()
	cfg.AuthMode = normalizeAuthMode(cfg.AuthMode)
	if cfg.Host == "" {
		if cfg.AuthMode == authModeShared {
			cfg.Host = "0.0.0.0"
		} else {
			cfg.Host = "127.0.0.1"
		}
	}
	if listenHost != "" && listenHost != "0.0.0.0" {
		cfg.Host = listenHost
	}
	listenHost = cfg.Host
	db := openDB(cfg)
	bundleTokenSigner, err := newBundleWriteTokenSigner()
	if err != nil {
		log.Fatalf("failed to initialize bundle write-token signer: %v", err)
	}
	assetDir := filepath.Join(filepath.Dir(cfg.DBPath), "graph_assets")
	if err := os.MkdirAll(assetDir, 0o755); err != nil {
		log.Fatalf("failed to create graph asset dir: %v", err)
	}

	router := gin.Default()
	installSecurityMiddleware(router, db, cfg)
	humaRouter := newHumaRouter(router)
	webRouter := router.Group("/web")
	router.GET("/", func(c *gin.Context) {
		// 跳转到/web
		c.Redirect(302, "/web")
	})

	automaticBackupManager, err := newAutomaticBackupManager(db, cfg)
	if err != nil {
		log.Fatalf("failed to initialize automatic backups: %v", err)
	}
	registerAllRoutes(humaRouter, db, cfg, bundleTokenSigner, automaticBackupManager)
	registerOpenAPIJSONRoutes(router, humaRouter.api)
	registerWebRoutes(router, webRouter)
	automaticBackupManager.start()
	go func() {
		cleanupRecycleBins(db)
		cleanupAttachmentUploads(filepath.Dir(cfg.DBPath))
		ticker := time.NewTicker(time.Hour)
		defer ticker.Stop()
		for range ticker.C {
			cleanupRecycleBins(db)
			cleanupAttachmentUploads(filepath.Dir(cfg.DBPath))
		}
	}()

	addr := fmt.Sprintf("%s:%d", listenHost, cfg.Port)
	startPlatformApp(router, addr, *showConsole, *hideUI)
}

func registerAllRoutes(h *humaRouter, db *gorm.DB, cfg Config, bundleTokenSigner *bundleWriteTokenSigner, automaticBackupManager *automaticBackupManager) {
	storageAPI := h.Group("/api/storage")
	systemAPI := h.Group("/api/system")
	resourceAPI := h.Group("/api/resources")
	campaignAPI := h.Group("/api/campaigns")
	v2CampaignAPI := h.Group("/api/v2/campaigns")
	backupAPI := h.Group("/api/backups")
	prepPackageAPI := h.Group("/api/prep-packages")
	authAPI := h.Group("/api/auth")
	assetDir := filepath.Join(filepath.Dir(cfg.DBPath), "graph_assets")

	registerAuthRoutes(authAPI, db, cfg)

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
	registerStorageRoutes(storageAPI, db)
	registerResourceRoutes(resourceAPI, db, cfg, assetDir)
}
