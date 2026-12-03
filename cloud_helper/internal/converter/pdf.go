package converter

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"exam-prep-agent/cloud_helper/internal/config"
	"exam-prep-agent/cloud_helper/internal/db"
	"exam-prep-agent/cloud_helper/internal/httpx"

	"github.com/gin-gonic/gin"
)

// CommandFunc executes conversion for inputPath inside workDir and returns the output PDF path.
type CommandFunc func(ctx context.Context, workDir, inputPath, outDir string) (string, error)

// PDFHandler converts uploaded .pptx/.ppt/.docx/.doc files to PDF in an isolated temp directory.
type PDFHandler struct {
	DB         *sql.DB
	Cfg        config.Config
	Sem        chan struct{}
	TempRoot   string
	RunConvert CommandFunc
}

// NewPDFHandler creates a single-concurrency PDFHandler.
func NewPDFHandler(conn *sql.DB, cfg config.Config) *PDFHandler {
	h := &PDFHandler{
		DB:       conn,
		Cfg:      cfg,
		Sem:      make(chan struct{}, 1),
		TempRoot: os.TempDir(),
	}
	h.RunConvert = h.defaultLibreOfficeConvert
	return h
}

// Handle enforces upload limits & daily quota, converts via single-concurrency LibreOffice, and cleans temp files.
func (h *PDFHandler) Handle(c *gin.Context) {
	maxBytes := h.Cfg.MaxUploadMB << 20
	// Allow multipart boundary overhead while enforcing strict file size limit below.
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxBytes+(1<<20))

	fileHeader, err := c.FormFile("file")
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			httpx.JSONError(c, http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "上传文件超过大小限制", nil)
			return
		}
		httpx.JSONError(c, http.StatusBadRequest, "INVALID_REQUEST", "请通过 multipart 表单字段 file 上传 .pptx/.ppt/.docx/.doc 文件", nil)
		return
	}
	if fileHeader.Size > maxBytes {
		httpx.JSONError(c, http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "上传文件超过大小限制", gin.H{
			"max_upload_mb": h.Cfg.MaxUploadMB,
		})
		return
	}

	ext := strings.ToLower(filepath.Ext(fileHeader.Filename))
	if ext != ".pptx" && ext != ".ppt" && ext != ".docx" && ext != ".doc" {
		httpx.JSONError(c, http.StatusBadRequest, "INVALID_REQUEST", "仅支持转换 .pptx/.ppt/.docx/.doc 文件", nil)
		return
	}

	userID := c.GetString("user_id")
	_, allowed, err := db.ConsumeQuota(c.Request.Context(), h.DB, userID, "pdf", h.Cfg.DailyPDFQuota)
	if err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "检查转 PDF 配额失败", nil)
		return
	}
	if !allowed {
		httpx.JSONError(c, http.StatusTooManyRequests, "DAILY_PDF_QUOTA_EXCEEDED", "今日转 PDF 次数已达上限", gin.H{
			"daily_limit": h.Cfg.DailyPDFQuota,
		})
		return
	}

	sem := h.Sem
	if sem == nil {
		sem = make(chan struct{}, 1)
	}
	select {
	case sem <- struct{}{}:
		defer func() { <-sem }()
	case <-c.Request.Context().Done():
		httpx.JSONError(c, http.StatusRequestTimeout, "INVALID_REQUEST", "请求已取消", nil)
		return
	}

	tmpDir, err := os.MkdirTemp(h.TempRoot, "cloud-pdf-*")
	if err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "创建临时目录失败", nil)
		return
	}
	defer func() { _ = os.RemoveAll(tmpDir) }()

	inputPath := filepath.Join(tmpDir, "input"+ext)
	outDir := filepath.Join(tmpDir, "out")
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "创建输出目录失败", nil)
		return
	}

	src, err := fileHeader.Open()
	if err != nil {
		httpx.JSONError(c, http.StatusBadRequest, "INVALID_REQUEST", "读取上传文件失败", nil)
		return
	}
	dst, err := os.OpenFile(inputPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		_ = src.Close()
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "写入临时文件失败", nil)
		return
	}
	_, copyErr := io.Copy(dst, io.LimitReader(src, maxBytes+1))
	_ = src.Close()
	_ = dst.Close()
	if copyErr != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "保存临时文件失败", nil)
		return
	}

	convCtx, cancel := context.WithTimeout(c.Request.Context(), h.Cfg.PDFTimeout)
	defer cancel()

	runner := h.RunConvert
	if runner == nil {
		runner = h.defaultLibreOfficeConvert
	}
	pdfPath, err := runner(convCtx, tmpDir, inputPath, outDir)
	if err != nil {
		if errors.Is(convCtx.Err(), context.DeadlineExceeded) {
			httpx.JSONError(c, http.StatusGatewayTimeout, "PDF_CONVERSION_TIMEOUT", "PDF 转换超时已终止", nil)
			return
		}
		httpx.JSONError(c, http.StatusBadGateway, "UPSTREAM_ERROR", "PDF 转换失败", err.Error())
		return
	}

	pdfFile, err := os.Open(pdfPath)
	if err != nil {
		httpx.JSONError(c, http.StatusBadGateway, "UPSTREAM_ERROR", "未生成有效的 PDF 文件", nil)
		return
	}
	defer func() { _ = pdfFile.Close() }()

	stat, err := pdfFile.Stat()
	if err != nil || stat.Size() == 0 {
		httpx.JSONError(c, http.StatusBadGateway, "UPSTREAM_ERROR", "生成的 PDF 文件为空", nil)
		return
	}

	c.Header("Content-Type", "application/pdf")
	c.Header("Content-Disposition", `attachment; filename="converted.pdf"`)
	c.Status(http.StatusOK)
	_, _ = io.Copy(c.Writer, pdfFile)
}

func (h *PDFHandler) defaultLibreOfficeConvert(ctx context.Context, workDir, inputPath, outDir string) (string, error) {
	profileDir := filepath.Join(workDir, "lo_profile")
	if err := os.MkdirAll(profileDir, 0o755); err != nil {
		return "", err
	}

	cmd := exec.Command(
		h.Cfg.LibreOfficeBin,
		"--headless",
		"-env:UserInstallation="+toFileURI(profileDir),
		"--convert-to",
		"pdf",
		"--outdir",
		outDir,
		inputPath,
	)
	return RunCommandWithGroupKill(ctx, cmd, outDir)
}

// RunCommandWithGroupKill executes cmd and forcefully kills its process group if ctx expires.
func RunCommandWithGroupKill(ctx context.Context, cmd *exec.Cmd, outDir string) (string, error) {
	setupCmdProcGroup(cmd)
	if err := cmd.Start(); err != nil {
		return "", err
	}

	done := make(chan error, 1)
	go func() {
		done <- cmd.Wait()
	}()

	select {
	case err := <-done:
		if err != nil {
			return "", err
		}
	case <-ctx.Done():
		killProcessGroup(cmd)
		<-done
		return "", ctx.Err()
	}

	expected := filepath.Join(outDir, "input.pdf")
	if _, err := os.Stat(expected); err == nil {
		return expected, nil
	}
	matches, err := filepath.Glob(filepath.Join(outDir, "*.pdf"))
	if err != nil || len(matches) == 0 {
		return "", fmt.Errorf("converted pdf not found in %s", outDir)
	}
	return matches[0], nil
}

func toFileURI(dir string) string {
	slashed := filepath.ToSlash(dir)
	if !strings.HasPrefix(slashed, "/") {
		slashed = "/" + slashed
	}
	return "file://" + slashed
}
