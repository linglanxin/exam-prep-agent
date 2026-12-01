package db

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

// Open initializes the SQLite database with WAL mode and runs schema migrations.
func Open(dbPath string) (*sql.DB, error) {
	if dbPath != ":memory:" && !strings.HasPrefix(dbPath, "file:") {
		if dir := filepath.Dir(dbPath); dir != "" && dir != "." {
			if err := os.MkdirAll(dir, 0o755); err != nil {
				return nil, fmt.Errorf("create db dir: %w", err)
			}
		}
	}

	conn, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}

	// Single open connection avoids SQLITE_BUSY under modernc.org/sqlite concurrent writes.
	conn.SetMaxOpenConns(1)

	pragmas := []string{
		"PRAGMA journal_mode=WAL;",
		"PRAGMA foreign_keys=ON;",
		"PRAGMA busy_timeout=5000;",
	}
	for _, p := range pragmas {
		if _, err := conn.Exec(p); err != nil {
			_ = conn.Close()
			return nil, fmt.Errorf("exec %s: %w", p, err)
		}
	}

	if err := Migrate(conn); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("migrate: %w", err)
	}
	return conn, nil
}

// Migrate creates all required tables and seeds default system_settings.
func Migrate(conn *sql.DB) error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS system_settings (
			key TEXT PRIMARY KEY,
			value TEXT NOT NULL,
			updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
		);`,
		`INSERT OR IGNORE INTO system_settings (key, value) VALUES ('require_invite_code', 'true');`,
		`CREATE TABLE IF NOT EXISTS users (
			id TEXT PRIMARY KEY,
			email TEXT NOT NULL UNIQUE,
			password_hash TEXT NOT NULL,
			role TEXT NOT NULL CHECK(role IN ('admin', 'student')),
			created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
		);`,
		`CREATE TABLE IF NOT EXISTS invite_codes (
			code TEXT PRIMARY KEY,
			created_by TEXT,
			used_by TEXT,
			revoked INTEGER NOT NULL DEFAULT 0,
			created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
			used_at DATETIME
		);`,
		`CREATE TABLE IF NOT EXISTS usage_quotas (
			user_id TEXT NOT NULL,
			quota_date TEXT NOT NULL,
			quota_kind TEXT NOT NULL CHECK(quota_kind IN ('embed', 'pdf')),
			used_count INTEGER NOT NULL DEFAULT 0,
			PRIMARY KEY (user_id, quota_date, quota_kind)
		);`,
	}

	for _, stmt := range stmts {
		if _, err := conn.Exec(stmt); err != nil {
			return err
		}
	}
	return nil
}

// GetRequireInviteCode reads the require_invite_code flag (defaults to true).
func GetRequireInviteCode(ctx context.Context, conn *sql.DB) (bool, error) {
	var raw string
	err := conn.QueryRowContext(ctx, `SELECT value FROM system_settings WHERE key = 'require_invite_code'`).Scan(&raw)
	if err == sql.ErrNoRows {
		return true, nil
	}
	if err != nil {
		return false, err
	}
	return strings.EqualFold(strings.TrimSpace(raw), "true"), nil
}

// SetRequireInviteCode updates the require_invite_code flag.
func SetRequireInviteCode(ctx context.Context, conn *sql.DB, enabled bool) error {
	val := "false"
	if enabled {
		val = "true"
	}
	_, err := conn.ExecContext(ctx, `
		INSERT INTO system_settings (key, value, updated_at)
		VALUES ('require_invite_code', ?, CURRENT_TIMESTAMP)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
	`, val)
	return err
}

// ConsumeQuota atomically increments a user's daily quota counter if under limit.
func ConsumeQuota(ctx context.Context, conn *sql.DB, userID, quotaKind string, limit int) (int, bool, error) {
	if limit <= 0 {
		return 0, false, nil
	}
	today := time.Now().UTC().Format("2006-01-02")

	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return 0, false, err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx, `
		INSERT OR IGNORE INTO usage_quotas (user_id, quota_date, quota_kind, used_count)
		VALUES (?, ?, ?, 0)
	`, userID, today, quotaKind); err != nil {
		return 0, false, err
	}

	res, err := tx.ExecContext(ctx, `
		UPDATE usage_quotas
		SET used_count = used_count + 1
		WHERE user_id = ? AND quota_date = ? AND quota_kind = ? AND used_count < ?
	`, userID, today, quotaKind, limit)
	if err != nil {
		return 0, false, err
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return 0, false, err
	}
	if affected == 0 {
		return 0, false, nil
	}

	var used int
	if err := tx.QueryRowContext(ctx, `
		SELECT used_count FROM usage_quotas
		WHERE user_id = ? AND quota_date = ? AND quota_kind = ?
	`, userID, today, quotaKind).Scan(&used); err != nil {
		return 0, false, err
	}
	if err := tx.Commit(); err != nil {
		return 0, false, err
	}

	remaining := limit - used
	if remaining < 0 {
		remaining = 0
	}
	return remaining, true, nil
}
