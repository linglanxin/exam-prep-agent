package auth

import (
	"crypto/rand"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"net/http"
	"strings"
	"time"

	"exam-prep-agent/cloud_helper/internal/config"
	"exam-prep-agent/cloud_helper/internal/db"
	"exam-prep-agent/cloud_helper/internal/httpx"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/bcrypt"
)

const (
	ctxUserIDKey = "user_id"
	ctxEmailKey  = "email"
	ctxRoleKey   = "role"
)

// Claims defines the signed JWT payload for cloud_helper users.
type Claims struct {
	UserID string `json:"user_id"`
	Email  string `json:"email"`
	Role   string `json:"role"`
	jwt.RegisteredClaims
}

// Service provides authentication handlers and JWT middleware.
type Service struct {
	DB  *sql.DB
	Cfg config.Config
}

type registerRequest struct {
	Email          string  `json:"email"`
	Password       string  `json:"password"`
	InviteCode     *string `json:"invite_code"`
	BootstrapToken *string `json:"bootstrap_token"`
}

type loginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

// RegisterConfig returns public registration flags for the desktop UI.
func (s *Service) RegisterConfig(c *gin.Context) {
	requireInvite, err := db.GetRequireInviteCode(c.Request.Context(), s.DB)
	if err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "读取注册配置失败", nil)
		return
	}

	var userCount int
	if err := s.DB.QueryRowContext(c.Request.Context(), `SELECT COUNT(*) FROM users`).Scan(&userCount); err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "查询用户状态失败", nil)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"require_invite_code": requireInvite,
		"has_admin":           userCount > 0,
	})
}

// Register handles first-admin bootstrap activation and invite-gated student registration.
func (s *Service) Register(c *gin.Context) {
	var req registerRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		httpx.JSONError(c, http.StatusBadRequest, "INVALID_REQUEST", "请求体格式错误", nil)
		return
	}

	email, ok := ValidateEmail(req.Email)
	if !ok {
		httpx.JSONError(c, http.StatusBadRequest, "INVALID_EMAIL_DOMAIN", "邮箱格式不合法或不在支持的主流/教育邮箱白名单内", nil)
		return
	}
	if len(req.Password) < 8 {
		httpx.JSONError(c, http.StatusBadRequest, "INVALID_REQUEST", "密码长度不能少于 8 位", gin.H{"field": "password"})
		return
	}

	bootstrapToken := derefTrimmed(req.BootstrapToken)
	inviteCode := derefTrimmed(req.InviteCode)

	tx, err := s.DB.BeginTx(c.Request.Context(), nil)
	if err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "创建事务失败", nil)
		return
	}
	defer func() { _ = tx.Rollback() }()

	var userCount int
	if err := tx.QueryRowContext(c.Request.Context(), `SELECT COUNT(*) FROM users`).Scan(&userCount); err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "查询用户数量失败", nil)
		return
	}

	role := "student"
	if userCount == 0 {
		if bootstrapToken == "" {
			httpx.JSONError(c, http.StatusForbidden, "ADMIN_NOT_BOOTSTRAPPED", "系统尚未激活首个管理员，请提供管理员引导令牌", nil)
			return
		}
		if s.Cfg.AdminBootstrapToken == "" || subtle.ConstantTimeCompare([]byte(bootstrapToken), []byte(s.Cfg.AdminBootstrapToken)) != 1 {
			httpx.JSONError(c, http.StatusForbidden, "INVALID_BOOTSTRAP_TOKEN", "管理员引导令牌无效", nil)
			return
		}
		role = "admin"
	} else {
		if bootstrapToken != "" {
			httpx.JSONError(c, http.StatusForbidden, "INVALID_BOOTSTRAP_TOKEN", "管理员已初始化，引导激活机制已关闭", nil)
			return
		}

		var existing string
		err := tx.QueryRowContext(c.Request.Context(), `SELECT id FROM users WHERE email = ?`, email).Scan(&existing)
		if err == nil {
			httpx.JSONError(c, http.StatusConflict, "EMAIL_ALREADY_EXISTS", "该邮箱已注册", nil)
			return
		}
		if err != sql.ErrNoRows {
			httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "校验邮箱失败", nil)
			return
		}

		var settingVal string
		requireInvite := true
		if err := tx.QueryRowContext(c.Request.Context(), `SELECT value FROM system_settings WHERE key = 'require_invite_code'`).Scan(&settingVal); err == nil {
			requireInvite = strings.EqualFold(strings.TrimSpace(settingVal), "true")
		} else if err != sql.ErrNoRows {
			httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "读取邀请码开关失败", nil)
			return
		}

		if requireInvite {
			if inviteCode == "" {
				httpx.JSONError(c, http.StatusForbidden, "INVITE_CODE_REQUIRED", "当前系统已开启邀请码注册，请输入有效邀请码", gin.H{"field": "invite_code"})
				return
			}
			res, err := tx.ExecContext(c.Request.Context(), `
				UPDATE invite_codes
				SET used_by = ?, used_at = CURRENT_TIMESTAMP
				WHERE code = ? AND used_by IS NULL AND revoked = 0
			`, email, inviteCode)
			if err != nil {
				httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "核销邀请码失败", nil)
				return
			}
			rows, _ := res.RowsAffected()
			if rows == 0 {
				httpx.JSONError(c, http.StatusForbidden, "INVALID_INVITE_CODE", "邀请码不存在、已被使用或已作废", nil)
				return
			}
		}
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "密码加密失败", nil)
		return
	}

	userID := NewID("usr")
	if _, err := tx.ExecContext(c.Request.Context(), `
		INSERT INTO users (id, email, password_hash, role) VALUES (?, ?, ?, ?)
	`, userID, email, string(hash), role); err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "写入用户失败", nil)
		return
	}

	if err := tx.Commit(); err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "提交注册事务失败", nil)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"user_id": userID,
		"email":   email,
		"role":    role,
	})
}

// Login verifies email/password credentials and issues a signed JWT.
func (s *Service) Login(c *gin.Context) {
	var req loginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		httpx.JSONError(c, http.StatusBadRequest, "INVALID_REQUEST", "请求体格式错误", nil)
		return
	}

	email := strings.ToLower(strings.TrimSpace(req.Email))
	if email == "" || req.Password == "" {
		httpx.JSONError(c, http.StatusBadRequest, "INVALID_REQUEST", "邮箱和密码不能为空", nil)
		return
	}

	var userID, passwordHash, role string
	err := s.DB.QueryRowContext(c.Request.Context(), `
		SELECT id, password_hash, role FROM users WHERE email = ?
	`, email).Scan(&userID, &passwordHash, &role)
	if err == sql.ErrNoRows || bcrypt.CompareHashAndPassword([]byte(passwordHash), []byte(req.Password)) != nil {
		httpx.JSONError(c, http.StatusUnauthorized, "INVALID_CREDENTIALS", "邮箱或密码错误", nil)
		return
	}
	if err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "登录查询失败", nil)
		return
	}

	expiresAt := time.Now().UTC().Add(7 * 24 * time.Hour)
	claims := Claims{
		UserID: userID,
		Email:  email,
		Role:   role,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(expiresAt),
			IssuedAt:  jwt.NewNumericDate(time.Now().UTC()),
		},
	}

	tokenStr, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(s.Cfg.JWTSecret))
	if err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "签发令牌失败", nil)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"access_token": tokenStr,
		"token_type":   "bearer",
		"expires_at":   expiresAt.Format(time.RFC3339),
		"user": gin.H{
			"user_id": userID,
			"email":   email,
			"role":    role,
		},
	})
}

// AuthRequired validates Bearer JWT tokens and injects user identity into context.
func (s *Service) AuthRequired() gin.HandlerFunc {
	return func(c *gin.Context) {
		header := c.GetHeader("Authorization")
		if !strings.HasPrefix(header, "Bearer ") {
			httpx.JSONError(c, http.StatusUnauthorized, "UNAUTHORIZED", "缺少有效登录凭证", nil)
			return
		}
		rawToken := strings.TrimSpace(strings.TrimPrefix(header, "Bearer "))
		if rawToken == "" {
			httpx.JSONError(c, http.StatusUnauthorized, "UNAUTHORIZED", "缺少有效登录凭证", nil)
			return
		}

		claims := &Claims{}
		parsed, err := jwt.ParseWithClaims(rawToken, claims, func(token *jwt.Token) (any, error) {
			if _, ok := token.Method.(*jwt.SigningMethodHMAC); !ok {
				return nil, jwt.ErrTokenSignatureInvalid
			}
			return []byte(s.Cfg.JWTSecret), nil
		})
		if err != nil || !parsed.Valid || claims.UserID == "" {
			httpx.JSONError(c, http.StatusUnauthorized, "UNAUTHORIZED", "登录凭证无效或已过期", nil)
			return
		}

		c.Set(ctxUserIDKey, claims.UserID)
		c.Set(ctxEmailKey, claims.Email)
		c.Set(ctxRoleKey, claims.Role)
		c.Next()
	}
}

// AdminRequired restricts access to admin users only.
func (s *Service) AdminRequired() gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.GetString(ctxRoleKey) != "admin" {
			httpx.JSONError(c, http.StatusForbidden, "ADMIN_REQUIRED", "仅管理员可执行该操作", nil)
			return
		}
		c.Next()
	}
}

// NewID generates a collision-resistant prefixed random ID.
func NewID(prefix string) string {
	var buf [8]byte
	_, _ = rand.Read(buf[:])
	return prefix + "_" + hex.EncodeToString(buf[:])
}

func derefTrimmed(s *string) string {
	if s == nil {
		return ""
	}
	return strings.TrimSpace(*s)
}
