package config

import (
	"os"
	"strconv"
	"strings"
	"time"
)

// Config holds runtime settings for cloud_helper loaded from environment variables.
type Config struct {
	Port                string
	DBPath              string
	JWTSecret           string
	AdminBootstrapToken string
	SiliconFlowAPIKey   string
	SiliconFlowBaseURL  string
	EmbeddingModel      string
	MaxUploadMB         int64
	DailyEmbedQuota     int
	DailyPDFQuota       int
	LibreOfficeBin      string
	PDFTimeout          time.Duration
}

// Load reads configuration from environment variables with safe defaults.
func Load() Config {
	return Config{
		Port:                getEnv("CLOUD_HELPER_PORT", "8080"),
		DBPath:              getEnv("CLOUD_HELPER_DB_PATH", "/data/cloud_helper.db"),
		JWTSecret:           getEnv("JWT_SECRET", "dev-insecure-jwt-secret-change-me"),
		AdminBootstrapToken: strings.TrimSpace(os.Getenv("ADMIN_BOOTSTRAP_TOKEN")),
		SiliconFlowAPIKey:   strings.TrimSpace(os.Getenv("SILICONFLOW_API_KEY")),
		SiliconFlowBaseURL:  strings.TrimRight(getEnv("SILICONFLOW_BASE_URL", "https://api.siliconflow.cn"), "/"),
		EmbeddingModel:      getEnv("EMBEDDING_MODEL", "BAAI/bge-m3"),
		MaxUploadMB:         getEnvInt64("MAX_UPLOAD_MB", 50),
		DailyEmbedQuota:     getEnvInt("DAILY_EMBED_QUOTA", 500),
		DailyPDFQuota:       getEnvInt("DAILY_PDF_QUOTA", 30),
		LibreOfficeBin:      getEnv("LIBREOFFICE_BIN", "libreoffice"),
		PDFTimeout:          time.Duration(getEnvInt("PDF_TIMEOUT_SEC", 45)) * time.Second,
	}
}

func getEnv(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func getEnvInt(key string, fallback int) int {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if parsed, err := strconv.Atoi(v); err == nil && parsed > 0 {
			return parsed
		}
	}
	return fallback
}

func getEnvInt64(key string, fallback int64) int64 {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if parsed, err := strconv.ParseInt(v, 10, 64); err == nil && parsed > 0 {
			return parsed
		}
	}
	return fallback
}
