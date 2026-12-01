package admin

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"net/http"
	"os/exec"
	"strings"

	"exam-prep-agent/cloud_helper/internal/config"
	"exam-prep-agent/cloud_helper/internal/db"
	"exam-prep-agent/cloud_helper/internal/httpx"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
)

// Service implements admin-only endpoints for invite management, user resets, and status.
type Service struct {
	DB  *sql.DB
	Cfg config.Config
}

type updateInviteSettingRequest struct {
	RequireInviteCode *bool `json:"require_invite_code"`
}

type batchInvitesRequest struct {
	Count  int    `json:"count"`
	Prefix string `json:"prefix"`
}

type resetPasswordRequest struct {
	NewPassword string `json:"new_password"`
}

// GetInviteSetting returns the current require_invite_code setting.
func (s *Service) GetInviteSetting(c *gin.Context) {
	enabled, err := db.GetRequireInviteCode(c.Request.Context(), s.DB)
	if err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "读取邀请码配置失败", nil)
		return
	}
	c.JSON(http.StatusOK, gin.H{"require_invite_code": enabled})
}

// UpdateInviteSetting toggles whether registration requires an invite code.
func (s *Service) UpdateInviteSetting(c *gin.Context) {
	var req updateInviteSettingRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.RequireInviteCode == nil {
		httpx.JSONError(c, http.StatusBadRequest, "INVALID_REQUEST", "请提供 require_invite_code 布尔值", nil)
		return
	}
	if err := db.SetRequireInviteCode(c.Request.Context(), s.DB, *req.RequireInviteCode); err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "更新邀请码配置失败", nil)
		return
	}
	c.JSON(http.StatusOK, gin.H{"require_invite_code": *req.RequireInviteCode})
}

// BatchCreateInvites generates a batch of one-time invite codes.
func (s *Service) BatchCreateInvites(c *gin.Context) {
	var req batchInvitesRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.Count <= 0 || req.Count > 100 {
		httpx.JSONError(c, http.StatusBadRequest, "INVALID_REQUEST", "count 必须在 1 到 100 之间", nil)
		return
	}

	prefix := strings.ToUpper(strings.TrimSpace(req.Prefix))
	if prefix == "" {
		prefix = "INV"
	}
	adminID := c.GetString("user_id")

	tx, err := s.DB.BeginTx(c.Request.Context(), nil)
	if err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "创建事务失败", nil)
		return
	}
	defer func() { _ = tx.Rollback() }()

	codes := make([]string, 0, req.Count)
	for i := 0; i < req.Count; i++ {
		code := prefix + "-" + randomHexUpper(4)
		if _, err := tx.ExecContext(c.Request.Context(), `
			INSERT INTO invite_codes (code, created_by) VALUES (?, ?)
		`, code, adminID); err != nil {
			httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "生成邀请码失败", nil)
			return
		}
		codes = append(codes, code)
	}

	if err := tx.Commit(); err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "保存邀请码失败", nil)
		return
	}
	c.JSON(http.StatusOK, gin.H{"codes": codes})
}

// RevokeInvite marks an invite code as revoked so it can no longer be used.
func (s *Service) RevokeInvite(c *gin.Context) {
	code := strings.TrimSpace(c.Param("code"))
	if code == "" {
		httpx.JSONError(c, http.StatusBadRequest, "INVALID_REQUEST", "邀请码不能为空", nil)
		return
	}

	res, err := s.DB.ExecContext(c.Request.Context(), `
		UPDATE invite_codes SET revoked = 1 WHERE code = ? AND revoked = 0
	`, code)
	if err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "作废邀请码失败", nil)
		return
	}
	rows, _ := res.RowsAffected()
	if rows == 0 {
		httpx.JSONError(c, http.StatusNotFound, "NOT_FOUND", "邀请码不存在或已作废", nil)
		return
	}
	c.JSON(http.StatusOK, gin.H{"deleted": true, "code": code})
}

// ResetUserPassword overwrites a user's bcrypt password hash by email.
func (s *Service) ResetUserPassword(c *gin.Context) {
	email := strings.ToLower(strings.TrimSpace(c.Param("email")))
	var req resetPasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil || len(req.NewPassword) < 8 {
		httpx.JSONError(c, http.StatusBadRequest, "INVALID_REQUEST", "新密码长度不能少于 8 位", nil)
		return
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.NewPassword), bcrypt.DefaultCost)
	if err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "密码加密失败", nil)
		return
	}

	res, err := s.DB.ExecContext(c.Request.Context(), `
		UPDATE users SET password_hash = ? WHERE email = ?
	`, string(hash), email)
	if err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "重置密码失败", nil)
		return
	}
	rows, _ := res.RowsAffected()
	if rows == 0 {
		httpx.JSONError(c, http.StatusNotFound, "NOT_FOUND", "目标用户不存在", nil)
		return
	}

	c.JSON(http.StatusOK, gin.H{"email": email, "reset": true})
}

// SystemStatus reports disk capacity, LibreOffice availability, user count, and settings.
func (s *Service) SystemStatus(c *gin.Context) {
	requireInvite, err := db.GetRequireInviteCode(c.Request.Context(), s.DB)
	if err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "读取系统配置失败", nil)
		return
	}

	var totalUsers int
	if err := s.DB.QueryRowContext(c.Request.Context(), `SELECT COUNT(*) FROM users`).Scan(&totalUsers); err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "统计用户失败", nil)
		return
	}

	_, loErr := exec.LookPath(s.Cfg.LibreOfficeBin)

	c.JSON(http.StatusOK, gin.H{
		"require_invite_code":   requireInvite,
		"libreoffice_available": loErr == nil,
		"disk_free_bytes":       DiskFreeBytes(s.Cfg.DBPath),
		"total_users":           totalUsers,
		"embedding_model":       s.Cfg.EmbeddingModel,
	})
}

func randomHexUpper(nBytes int) string {
	buf := make([]byte, nBytes)
	_, _ = rand.Read(buf)
	return strings.ToUpper(hex.EncodeToString(buf))
}
