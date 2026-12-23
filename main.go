package main

import (
	"flag"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	"btr/internal/app"

	"github.com/gin-gonic/gin"
)

// Portable test builds bind to loopback via -ldflags to keep bundled notes local.
var listenHost = "0.0.0.0"

func main() {
	app.SetAppVersion(embeddedAppVersion())

	// flags
	showConsole := flag.Bool("show-console", false, "Windows上显示控制台界面")
	hideUI := flag.Bool("hide-ui", false, "启动时不弹出UI")
	exportOpenAPI := flag.String("export-openapi", "", "导出 OpenAPI JSON 到指定文件后退出")
	// multi-instance flag is ignored to enforce single instance
	_ = flag.Bool("multi-instance", false, "允许在Windows上运行多个实例（已禁用）")
	_ = flag.Bool("m", false, "multi-instance 的短旗（已禁用）")
	flag.Parse()

	if strings.TrimSpace(*exportOpenAPI) != "" {
		openAPIBytes, err := app.BuildOpenAPISpec()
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

	cfg := app.LoadConfig()
	cfg.AuthMode = app.NormalizeAuthMode(cfg.AuthMode)
	if cfg.Host == "" {
		if cfg.AuthMode == app.AuthModeShared {
			cfg.Host = "0.0.0.0"
		} else {
			cfg.Host = "127.0.0.1"
		}
	}
	if listenHost != "" && listenHost != "0.0.0.0" {
		cfg.Host = listenHost
	}
	listenHost = cfg.Host
	db := app.OpenDB(cfg)
	bundleTokenSigner, err := app.NewBundleWriteTokenSigner()
	if err != nil {
		log.Fatalf("failed to initialize bundle write-token signer: %v", err)
	}
	assetDir := filepath.Join(filepath.Dir(cfg.DBPath), "graph_assets")
	if err := os.MkdirAll(assetDir, 0o755); err != nil {
		log.Fatalf("failed to create graph asset dir: %v", err)
	}

	router := gin.Default()
	app.InstallSecurityMiddleware(router, db, cfg)
	humaRouter := app.NewHumaRouter(router)
	webRouter := router.Group("/web")
	router.GET("/", func(c *gin.Context) {
		// 跳转到/web
		c.Redirect(302, "/web")
	})

	automaticBackupManager, err := app.NewAutomaticBackupManager(db, cfg)
	if err != nil {
		log.Fatalf("failed to initialize automatic backups: %v", err)
	}
	app.RegisterAllRoutes(humaRouter, db, cfg, bundleTokenSigner, automaticBackupManager)
	app.RegisterOpenAPIJSONRoutes(router, humaRouter.API())
	registerWebRoutes(router, webRouter)
	automaticBackupManager.Start()
	go func() {
		app.CleanupRecycleBins(db)
		app.CleanupAttachmentUploads(filepath.Dir(cfg.DBPath))
		ticker := time.NewTicker(time.Hour)
		defer ticker.Stop()
		for range ticker.C {
			app.CleanupRecycleBins(db)
			app.CleanupAttachmentUploads(filepath.Dir(cfg.DBPath))
		}
	}()

	addr := fmt.Sprintf("%s:%d", listenHost, cfg.Port)
	startPlatformApp(router, addr, *showConsole, *hideUI)
}
