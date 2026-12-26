package main

import (
	"flag"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"btr/server/internal/auth"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/spf13/viper"
	"gorm.io/gorm"
)

// Portable test builds bind to loopback via -ldflags to keep bundled notes local.
var listenHost = "0.0.0.0"

type Config struct {
	Port       int    `mapstructure:"port"`
	DBPath     string `mapstructure:"db_path"`
	AuthMode   string `mapstructure:"auth_mode"`
	AdminToken string `mapstructure:"admin_token"`
	ModeLocked bool   `mapstructure:"-"`
}

func loadConfig() Config {
	viper.SetDefault("port", 8080)
	viper.SetDefault("db_path", "data/storage.db")
	viper.SetDefault("auth_mode", "")
	viper.SetDefault("admin_token", "")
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

func resolveMode(cfg *Config, db *gorm.DB, host string) (string, error) {
	cfg.AuthMode = strings.ToLower(strings.TrimSpace(cfg.AuthMode))
	forcedLocal := host == "127.0.0.1" || runtime.GOOS == "android"
	cfg.ModeLocked = cfg.AuthMode != "" || forcedLocal
	if forcedLocal {
		cfg.AuthMode = auth.Local
	} else if cfg.AuthMode == "" {
		mode, _, err := getAppMeta(db, auth.ModeKey)
		if err != nil {
			return "", err
		}
		cfg.AuthMode = mode
	}
	switch cfg.AuthMode {
	case auth.Shared:
		if cfg.AdminToken != "" && len(cfg.AdminToken) < 16 {
			return "", fmt.Errorf("BTR_ADMIN_TOKEN must be at least 16 bytes")
		}
		return "0.0.0.0", nil
	case "", auth.Local:
		cfg.AuthMode = auth.Local
		return "127.0.0.1", nil
	default:
		return "", fmt.Errorf("invalid auth_mode, use local or shared")
	}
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
	db := openDB(cfg)
	host, err := resolveMode(&cfg, db, listenHost)
	if err != nil {
		log.Fatalf("failed to configure authentication: %v", err)
	}
	listenHost = host
	if db.Migrator().HasTable(&Session{}) {
		if err := db.Where("mode <> ? OR expires_at <= ? OR admin = ?", cfg.AuthMode, time.Now().UnixMilli(), true).Delete(&Session{}).Error; err != nil {
			log.Fatalf("failed to expire sessions: %v", err)
		}
	}
	bundleTokenSigner, err := newBundleWriteTokenSigner()
	if err != nil {
		log.Fatalf("failed to initialize bundle write-token signer: %v", err)
	}
	assetDir := filepath.Join(filepath.Dir(cfg.DBPath), "graph_assets")
	if err := os.MkdirAll(assetDir, 0o755); err != nil {
		log.Fatalf("failed to create graph asset dir: %v", err)
	}

	automaticBackupManager, err := newAutomaticBackupManager(db, cfg)
	if err != nil {
		log.Fatalf("failed to initialize automatic backups: %v", err)
	}
	router := gin.Default()
	registerAPIRoutes(router, db, cfg, bundleTokenSigner, automaticBackupManager)
	if err := registerOpenAPISpecRoutes(router); err != nil {
		log.Fatalf("failed to register OpenAPI spec routes: %v", err)
	}
	webRouter := router.Group("/web")
	router.GET("/", func(c *gin.Context) {
		// 跳转到/web
		c.Redirect(302, "/web")
	})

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

func registerAPIRoutes(router *gin.Engine, db *gorm.DB, cfg Config, bundleTokenSigner *bundleWriteTokenSigner, manager *automaticBackupManager) {
	accounts := auth.Service{
		DB: db, Mode: cfg.AuthMode, ModeLocked: cfg.ModeLocked,
		AdminToken: cfg.AdminToken, AndroidOffline: runtime.GOOS == "android",
	}
	router.Use(accounts.Middleware())
	accounts.Register(router.Group("/api/auth"))
	systemAPI := router.Group("/api/system")
	systemAPI.GET("/health", func(c *gin.Context) {
		c.JSON(200, gin.H{"status": "ok"})
	})
	resourceAPI := router.Group("/api/resources")
	campaignAPI := router.Group("/api/campaigns")
	v2CampaignAPI := router.Group("/api/v2/campaigns")
	backupAPI := router.Group("/api/backups")
	prepPackageAPI := router.Group("/api/prep-packages")

	registerBackupRoutes(backupAPI, db, cfg)
	registerPrepPackageRoutes(prepPackageAPI, db, cfg)
	manager.registerRoutes(backupAPI)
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
	registerResourceRoutes(resourceAPI, db, cfg, filepath.Join(filepath.Dir(cfg.DBPath), "graph_assets"))
}
