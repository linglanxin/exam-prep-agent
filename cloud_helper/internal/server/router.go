package server

import (
	"database/sql"
	"net/http"

	"exam-prep-agent/cloud_helper/internal/admin"
	"exam-prep-agent/cloud_helper/internal/auth"
	"exam-prep-agent/cloud_helper/internal/config"
	"exam-prep-agent/cloud_helper/internal/converter"
	"exam-prep-agent/cloud_helper/internal/proxy"

	"github.com/gin-gonic/gin"
)

// Dependencies groups runtime services wired into the HTTP router.
type Dependencies struct {
	DB               *sql.DB
	Cfg              config.Config
	EmbeddingHandler *proxy.EmbeddingHandler
	PDFHandler       *converter.PDFHandler
}

// NewRouter constructs the Gin engine for cloud_helper.
func NewRouter(deps Dependencies) *gin.Engine {
	r := gin.New()
	r.Use(gin.Recovery())

	authSvc := &auth.Service{DB: deps.DB, Cfg: deps.Cfg}
	adminSvc := &admin.Service{DB: deps.DB, Cfg: deps.Cfg}

	embedHandler := deps.EmbeddingHandler
	if embedHandler == nil {
		embedHandler = proxy.NewEmbeddingHandler(deps.DB, deps.Cfg)
	}
	pdfHandler := deps.PDFHandler
	if pdfHandler == nil {
		pdfHandler = converter.NewPDFHandler(deps.DB, deps.Cfg)
	}

	// Strictly minimal public health check.
	r.GET("/health", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"status": "ok"})
	})

	api := r.Group("/api")
	{
		api.GET("/auth/register-config", authSvc.RegisterConfig)
		api.POST("/auth/register", authSvc.Register)
		api.POST("/auth/login", authSvc.Login)

		adminGroup := api.Group("/admin")
		adminGroup.Use(authSvc.AuthRequired(), authSvc.AdminRequired())
		{
			adminGroup.GET("/settings/invite", adminSvc.GetInviteSetting)
			adminGroup.PUT("/settings/invite", adminSvc.UpdateInviteSetting)
			adminGroup.POST("/invites/batch", adminSvc.BatchCreateInvites)
			adminGroup.DELETE("/invites/:code", adminSvc.RevokeInvite)
			adminGroup.POST("/users/:email/reset-password", adminSvc.ResetUserPassword)
			adminGroup.GET("/system-status", adminSvc.SystemStatus)
		}

		api.POST("/proxy/embeddings", authSvc.AuthRequired(), embedHandler.Handle)
		api.POST("/tools/convert-to-pdf", authSvc.AuthRequired(), pdfHandler.Handle)
	}

	return r
}
