package app

import (
	"log"
	"os"
	"path/filepath"

	"github.com/glebarez/sqlite"
	"github.com/spf13/viper"
	"gorm.io/gorm"
)

// Portable test builds bind to loopback via -ldflags to keep bundled notes local.

type Config struct {
	Port     int    `mapstructure:"port"`
	DBPath   string `mapstructure:"db_path"`
	Host     string `mapstructure:"host"`
	AuthMode string `mapstructure:"auth_mode"`
}

func LoadConfig() Config {
	viper.SetDefault("port", 8080)
	viper.SetDefault("db_path", "data/storage.db")
	viper.SetDefault("host", "")
	viper.SetDefault("auth_mode", AuthModeLocal)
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

func OpenDB(cfg Config) *gorm.DB {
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
