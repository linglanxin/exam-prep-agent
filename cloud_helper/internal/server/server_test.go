package server_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"exam-prep-agent/cloud_helper/internal/config"
	"exam-prep-agent/cloud_helper/internal/converter"
	"exam-prep-agent/cloud_helper/internal/db"
	"exam-prep-agent/cloud_helper/internal/proxy"
	"exam-prep-agent/cloud_helper/internal/server"

	"github.com/gin-gonic/gin"
)

func init() {
	gin.SetMode(gin.TestMode)
}

// TestHelperSleepProcess acts as a cross-platform subprocess for testing timeout and abnormal exit cleanup.
func TestHelperSleepProcess(t *testing.T) {
	mode := os.Getenv("GO_WANT_HELPER_PROCESS")
	if mode == "" {
		return
	}
	switch mode {
	case "sleep":
		time.Sleep(10 * time.Second)
		os.Exit(0)
	case "fail":
		os.Exit(2)
	default:
		os.Exit(0)
	}
}

type testEnv struct {
	t        *testing.T
	router   *gin.Engine
	cfg      config.Config
	tempRoot string
}

func setupTestEnv(t *testing.T, mutateCfg func(*config.Config)) *testEnv {
	t.Helper()
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "test.db")
	tempRoot := filepath.Join(dir, "tmp")
	if err := os.MkdirAll(tempRoot, 0o755); err != nil {
		t.Fatalf("mkdir tempRoot: %v", err)
	}

	cfg := config.Config{
		Port:                "8080",
		DBPath:              dbPath,
		JWTSecret:           "unit-test-jwt-secret-key-32bytes!",
		AdminBootstrapToken: "boot-secret-token-2026",
		SiliconFlowAPIKey:   "sf-test-key",
		SiliconFlowBaseURL:  "https://api.siliconflow.cn",
		EmbeddingModel:      "BAAI/bge-m3",
		MaxUploadMB:         5,
		DailyEmbedQuota:     500,
		DailyPDFQuota:       30,
		LibreOfficeBin:      "libreoffice",
		PDFTimeout:          5 * time.Second,
	}
	if mutateCfg != nil {
		mutateCfg(&cfg)
	}

	conn, err := db.Open(dbPath)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })

	embedHandler := proxy.NewEmbeddingHandler(conn, cfg)
	embedHandler.RetryDelays = []time.Duration{10 * time.Millisecond, 20 * time.Millisecond}

	pdfHandler := converter.NewPDFHandler(conn, cfg)
	pdfHandler.TempRoot = tempRoot
	pdfHandler.RunConvert = func(_ context.Context, _ string, _ string, outDir string) (string, error) {
		out := filepath.Join(outDir, "input.pdf")
		if err := os.WriteFile(out, []byte("%PDF-1.4\n%test\n"), 0o600); err != nil {
			return "", err
		}
		return out, nil
	}

	router := server.NewRouter(server.Dependencies{
		DB:               conn,
		Cfg:              cfg,
		EmbeddingHandler: embedHandler,
		PDFHandler:       pdfHandler,
	})

	return &testEnv{
		t:        t,
		router:   router,
		cfg:      cfg,
		tempRoot: tempRoot,
	}
}

func (e *testEnv) doJSON(method, path string, body any, token string) *httptest.ResponseRecorder {
	e.t.Helper()
	var reader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			e.t.Fatalf("marshal body: %v", err)
		}
		reader = bytes.NewReader(b)
	}
	req := httptest.NewRequest(method, path, reader)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	e.router.ServeHTTP(rec, req)
	return rec
}

func (e *testEnv) doUploadPDF(filename string, content []byte, token string) *httptest.ResponseRecorder {
	e.t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	part, err := mw.CreateFormFile("file", filename)
	if err != nil {
		e.t.Fatalf("create form file: %v", err)
	}
	if _, err := part.Write(content); err != nil {
		e.t.Fatalf("write form file: %v", err)
	}
	if err := mw.Close(); err != nil {
		e.t.Fatalf("close multipart: %v", err)
	}

	req := httptest.NewRequest(http.MethodPost, "/api/tools/convert-to-pdf", &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	e.router.ServeHTTP(rec, req)
	return rec
}

func decodeMap(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode json (%s): %v", rec.Body.String(), err)
	}
	return out
}

func bootstrapAndLoginAdmin(t *testing.T, env *testEnv) string {
	t.Helper()
	reg := env.doJSON(http.MethodPost, "/api/auth/register", map[string]any{
		"email":           "admin@tsinghua.edu.cn",
		"password":        "AdminPass123!",
		"bootstrap_token": env.cfg.AdminBootstrapToken,
	}, "")
	if reg.Code != http.StatusOK {
		t.Fatalf("bootstrap admin expected 200, got %d: %s", reg.Code, reg.Body.String())
	}
	regBody := decodeMap(t, reg)
	if regBody["role"] != "admin" {
		t.Fatalf("expected role=admin, got %v", regBody["role"])
	}

	login := env.doJSON(http.MethodPost, "/api/auth/login", map[string]any{
		"email":    "admin@tsinghua.edu.cn",
		"password": "AdminPass123!",
	}, "")
	if login.Code != http.StatusOK {
		t.Fatalf("admin login expected 200, got %d: %s", login.Code, login.Body.String())
	}
	return decodeMap(t, login)["access_token"].(string)
}

func assertTempDirEmpty(t *testing.T, tempRoot string) {
	t.Helper()
	entries, err := os.ReadDir(tempRoot)
	if err != nil {
		t.Fatalf("read tempRoot: %v", err)
	}
	if len(entries) != 0 {
		names := make([]string, 0, len(entries))
		for _, entry := range entries {
			names = append(names, entry.Name())
		}
		t.Fatalf("expected tempRoot empty, found residue: %v", names)
	}
}

func TestGate1_AuthInviteAndAdminSecurity(t *testing.T) {
	env := setupTestEnv(t, nil)

	// 1. Default register-config has require_invite_code=true and has_admin=false.
	cfgRec := env.doJSON(http.MethodGet, "/api/auth/register-config", nil, "")
	if cfgRec.Code != http.StatusOK {
		t.Fatalf("register-config status=%d", cfgRec.Code)
	}
	cfgBody := decodeMap(t, cfgRec)
	if cfgBody["require_invite_code"] != true || cfgBody["has_admin"] != false {
		t.Fatalf("unexpected register-config: %v", cfgBody)
	}

	// 2. Anti-hijack: first user without bootstrap_token or with wrong token MUST get 403.
	noTok := env.doJSON(http.MethodPost, "/api/auth/register", map[string]any{
		"email":    "attacker@qq.com",
		"password": "Password123!",
	}, "")
	if noTok.Code != http.StatusForbidden {
		t.Fatalf("expected 403 without bootstrap token, got %d: %s", noTok.Code, noTok.Body.String())
	}

	wrongTok := env.doJSON(http.MethodPost, "/api/auth/register", map[string]any{
		"email":           "attacker@qq.com",
		"password":        "Password123!",
		"bootstrap_token": "wrong-token",
	}, "")
	if wrongTok.Code != http.StatusForbidden {
		t.Fatalf("expected 403 with wrong bootstrap token, got %d: %s", wrongTok.Code, wrongTok.Body.String())
	}

	// Invalid email domain rejected.
	badEmail := env.doJSON(http.MethodPost, "/api/auth/register", map[string]any{
		"email":           "spam@disposable-invalid.xyz",
		"password":        "Password123!",
		"bootstrap_token": env.cfg.AdminBootstrapToken,
	}, "")
	if badEmail.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for non-whitelisted email, got %d", badEmail.Code)
	}

	// Bootstrap valid admin.
	adminToken := bootstrapAndLoginAdmin(t, env)

	// Reusing bootstrap_token after admin exists MUST fail.
	secondBoot := env.doJSON(http.MethodPost, "/api/auth/register", map[string]any{
		"email":           "second@qq.com",
		"password":        "Password123!",
		"bootstrap_token": env.cfg.AdminBootstrapToken,
	}, "")
	if secondBoot.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when reusing bootstrap token, got %d", secondBoot.Code)
	}

	// 3. Invite-gated registration.
	noCode := env.doJSON(http.MethodPost, "/api/auth/register", map[string]any{
		"email":    "stu1@pku.edu.cn",
		"password": "Password123!",
	}, "")
	if noCode.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when invite code required, got %d", noCode.Code)
	}

	batchRec := env.doJSON(http.MethodPost, "/api/admin/invites/batch", map[string]any{
		"count":  2,
		"prefix": "TEST",
	}, adminToken)
	if batchRec.Code != http.StatusOK {
		t.Fatalf("batch invites status=%d: %s", batchRec.Code, batchRec.Body.String())
	}
	rawCodes := decodeMap(t, batchRec)["codes"].([]any)
	code1 := rawCodes[0].(string)
	code2 := rawCodes[1].(string)

	// Valid invite succeeds.
	stu1Reg := env.doJSON(http.MethodPost, "/api/auth/register", map[string]any{
		"email":       "stu1@pku.edu.cn",
		"password":    "Password123!",
		"invite_code": code1,
	}, "")
	if stu1Reg.Code != http.StatusOK {
		t.Fatalf("valid invite registration expected 200, got %d: %s", stu1Reg.Code, stu1Reg.Body.String())
	}

	// Reusing code1 fails with 403.
	reuseRec := env.doJSON(http.MethodPost, "/api/auth/register", map[string]any{
		"email":       "stu2@qq.com",
		"password":    "Password123!",
		"invite_code": code1,
	}, "")
	if reuseRec.Code != http.StatusForbidden {
		t.Fatalf("reusing invite code expected 403, got %d", reuseRec.Code)
	}

	// Revoke code2 then verify registration fails.
	revRec := env.doJSON(http.MethodDelete, "/api/admin/invites/"+code2, nil, adminToken)
	if revRec.Code != http.StatusOK {
		t.Fatalf("revoke invite expected 200, got %d", revRec.Code)
	}
	revUse := env.doJSON(http.MethodPost, "/api/auth/register", map[string]any{
		"email":       "stu2@qq.com",
		"password":    "Password123!",
		"invite_code": code2,
	}, "")
	if revUse.Code != http.StatusForbidden {
		t.Fatalf("revoked invite expected 403, got %d", revUse.Code)
	}

	// Turn invite code OFF -> registration without code succeeds.
	toggleRec := env.doJSON(http.MethodPut, "/api/admin/settings/invite", map[string]any{
		"require_invite_code": false,
	}, adminToken)
	if toggleRec.Code != http.StatusOK {
		t.Fatalf("toggle invite expected 200, got %d", toggleRec.Code)
	}
	stu2Reg := env.doJSON(http.MethodPost, "/api/auth/register", map[string]any{
		"email":    "stu2@qq.com",
		"password": "Password123!",
	}, "")
	if stu2Reg.Code != http.StatusOK {
		t.Fatalf("open registration expected 200, got %d: %s", stu2Reg.Code, stu2Reg.Body.String())
	}

	// Admin resets student password and student logs in with new password.
	resetRec := env.doJSON(http.MethodPost, "/api/admin/users/stu2@qq.com/reset-password", map[string]any{
		"new_password": "NewPassword456!",
	}, adminToken)
	if resetRec.Code != http.StatusOK {
		t.Fatalf("reset password expected 200, got %d: %s", resetRec.Code, resetRec.Body.String())
	}
	stu2Login := env.doJSON(http.MethodPost, "/api/auth/login", map[string]any{
		"email":    "stu2@qq.com",
		"password": "NewPassword456!",
	}, "")
	if stu2Login.Code != http.StatusOK {
		t.Fatalf("student login with reset password expected 200, got %d", stu2Login.Code)
	}
	stu2Token := decodeMap(t, stu2Login)["access_token"].(string)

	// 6. /health minimal output & /api/admin/system-status RBAC.
	healthRec := env.doJSON(http.MethodGet, "/health", nil, "")
	if healthRec.Code != http.StatusOK {
		t.Fatalf("/health expected 200, got %d", healthRec.Code)
	}
	healthBody := decodeMap(t, healthRec)
	if len(healthBody) != 1 || healthBody["status"] != "ok" {
		t.Fatalf("/health must only return {\"status\":\"ok\"}, got %v", healthBody)
	}

	stuStatus := env.doJSON(http.MethodGet, "/api/admin/system-status", nil, stu2Token)
	if stuStatus.Code != http.StatusForbidden {
		t.Fatalf("non-admin system-status expected 403, got %d", stuStatus.Code)
	}
	admStatus := env.doJSON(http.MethodGet, "/api/admin/system-status", nil, adminToken)
	if admStatus.Code != http.StatusOK {
		t.Fatalf("admin system-status expected 200, got %d", admStatus.Code)
	}
	admStatusBody := decodeMap(t, admStatus)
	if admStatusBody["embedding_model"] != "BAAI/bge-m3" {
		t.Fatalf("unexpected embedding_model in system-status: %v", admStatusBody)
	}
}

func TestGate1_EmbeddingProxyBatchRetryAndQuota(t *testing.T) {
	var upstreamCalls atomic.Int32
	mockSF := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		callNo := upstreamCalls.Add(1)
		if callNo == 1 {
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"error":"rate limited"}`))
			return
		}
		var req struct {
			Model string   `json:"model"`
			Input []string `json:"input"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		type item struct {
			Index     int       `json:"index"`
			Embedding []float64 `json:"embedding"`
		}
		data := make([]item, len(req.Input))
		for i := range req.Input {
			vec := make([]float64, 1024)
			vec[0] = float64(i + 1)
			data[i] = item{Index: i, Embedding: vec}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"model": req.Model,
			"data":  data,
		})
	}))
	defer mockSF.Close()

	env := setupTestEnv(t, func(cfg *config.Config) {
		cfg.SiliconFlowBaseURL = mockSF.URL
		cfg.DailyEmbedQuota = 1
	})
	token := bootstrapAndLoginAdmin(t, env)

	// 35 inputs should split into 2 upstream batches (32 + 3), with call 1 retrying 429 once -> 3 total upstream calls.
	inputs := make([]string, 35)
	for i := range inputs {
		inputs[i] = fmt.Sprintf("chunk-%d", i)
	}

	rec1 := env.doJSON(http.MethodPost, "/api/proxy/embeddings", map[string]any{"inputs": inputs}, token)
	if rec1.Code != http.StatusOK {
		t.Fatalf("embeddings expected 200, got %d: %s", rec1.Code, rec1.Body.String())
	}
	body1 := decodeMap(t, rec1)
	if int(body1["dimensions"].(float64)) != 1024 {
		t.Fatalf("expected dimensions=1024, got %v", body1["dimensions"])
	}
	embs := body1["embeddings"].([]any)
	if len(embs) != 35 {
		t.Fatalf("expected 35 embeddings, got %d", len(embs))
	}
	if upstreamCalls.Load() != 3 {
		t.Fatalf("expected 3 upstream calls (429 retry + 2 batches), got %d", upstreamCalls.Load())
	}

	// Second call exceeds DailyEmbedQuota=1 -> 429.
	rec2 := env.doJSON(http.MethodPost, "/api/proxy/embeddings", map[string]any{"inputs": []string{"over quota"}}, token)
	if rec2.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 on quota exceeded, got %d: %s", rec2.Code, rec2.Body.String())
	}
}

func TestGate1_PDFConvertCleanupTimeoutFailureAndQuota(t *testing.T) {
	// Case A: normal success, concurrency=1, and quota enforcement.
	env := setupTestEnv(t, func(cfg *config.Config) {
		cfg.DailyPDFQuota = 2
	})
	token := bootstrapAndLoginAdmin(t, env)

	var active, maxActive atomic.Int32
	pdfHandler := converter.NewPDFHandler(nil, env.cfg)
	// Reuse existing router DB & wiring by testing concurrency via two calls on a custom handler wired to env.
	_ = pdfHandler

	conn, err := db.Open(filepath.Join(t.TempDir(), "conc.db"))
	if err != nil {
		t.Fatalf("open conc db: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })

	concTemp := t.TempDir()
	concCfg := env.cfg
	concCfg.DailyPDFQuota = 2
	concHandler := converter.NewPDFHandler(conn, concCfg)
	concHandler.TempRoot = concTemp
	concHandler.RunConvert = func(_ context.Context, _ string, _ string, outDir string) (string, error) {
		cur := active.Add(1)
		for {
			prev := maxActive.Load()
			if cur <= prev || maxActive.CompareAndSwap(prev, cur) {
				break
			}
		}
		time.Sleep(80 * time.Millisecond)
		active.Add(-1)
		out := filepath.Join(outDir, "input.pdf")
		if err := os.WriteFile(out, []byte("%PDF-1.4\n%ok\n"), 0o600); err != nil {
			return "", err
		}
		return out, nil
	}
	concRouter := server.NewRouter(server.Dependencies{
		DB:         conn,
		Cfg:        concCfg,
		PDFHandler: concHandler,
	})
	concEnv := &testEnv{t: t, router: concRouter, cfg: concCfg, tempRoot: concTemp}
	concToken := bootstrapAndLoginAdmin(t, concEnv)

	var wg sync.WaitGroup
	codes := make([]int, 2)
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			rec := concEnv.doUploadPDF("slides.pptx", []byte("fake-pptx"), concToken)
			codes[idx] = rec.Code
		}(i)
	}
	wg.Wait()
	if codes[0] != http.StatusOK || codes[1] != http.StatusOK {
		t.Fatalf("concurrent pdf expected both 200, got %v", codes)
	}
	if maxActive.Load() != 1 {
		t.Fatalf("expected single-concurrency maxActive=1, got %d", maxActive.Load())
	}
	assertTempDirEmpty(t, concTemp)

	// Quota=2 exhausted on 3rd request -> 429.
	overRec := concEnv.doUploadPDF("slides.pptx", []byte("fake-pptx"), concToken)
	if overRec.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 when PDF quota exceeded, got %d: %s", overRec.Code, overRec.Body.String())
	}
	assertTempDirEmpty(t, concTemp)

	// Case B: timeout kills real subprocess and leaves zero temp residue.
	timeoutTemp := t.TempDir()
	timeoutConn, err := db.Open(filepath.Join(t.TempDir(), "timeout.db"))
	if err != nil {
		t.Fatalf("open timeout db: %v", err)
	}
	t.Cleanup(func() { _ = timeoutConn.Close() })

	timeoutCfg := env.cfg
	timeoutCfg.PDFTimeout = 150 * time.Millisecond
	timeoutCfg.DailyPDFQuota = 5
	timeoutHandler := converter.NewPDFHandler(timeoutConn, timeoutCfg)
	timeoutHandler.TempRoot = timeoutTemp
	timeoutHandler.RunConvert = func(ctx context.Context, _ string, _ string, outDir string) (string, error) {
		cmd := exec.Command(os.Args[0], "-test.run=^TestHelperSleepProcess$")
		cmd.Env = append(os.Environ(), "GO_WANT_HELPER_PROCESS=sleep")
		return converter.RunCommandWithGroupKill(ctx, cmd, outDir)
	}
	timeoutRouter := server.NewRouter(server.Dependencies{
		DB:         timeoutConn,
		Cfg:        timeoutCfg,
		PDFHandler: timeoutHandler,
	})
	timeoutEnv := &testEnv{t: t, router: timeoutRouter, cfg: timeoutCfg, tempRoot: timeoutTemp}
	timeoutToken := bootstrapAndLoginAdmin(t, timeoutEnv)

	toRec := timeoutEnv.doUploadPDF("slow.docx", []byte("fake-docx"), timeoutToken)
	if toRec.Code != http.StatusGatewayTimeout {
		t.Fatalf("expected 504 on conversion timeout, got %d: %s", toRec.Code, toRec.Body.String())
	}
	assertTempDirEmpty(t, timeoutTemp)

	// Case C: abnormal subprocess exit returns 502 and leaves zero temp residue.
	timeoutHandler.RunConvert = func(ctx context.Context, _ string, _ string, outDir string) (string, error) {
		cmd := exec.Command(os.Args[0], "-test.run=^TestHelperSleepProcess$")
		cmd.Env = append(os.Environ(), "GO_WANT_HELPER_PROCESS=fail")
		return converter.RunCommandWithGroupKill(ctx, cmd, outDir)
	}
	failRec := timeoutEnv.doUploadPDF("broken.pptx", []byte("fake-pptx"), timeoutToken)
	if failRec.Code != http.StatusBadGateway {
		t.Fatalf("expected 502 on conversion failure, got %d: %s", failRec.Code, failRec.Body.String())
	}
	assertTempDirEmpty(t, timeoutTemp)

	// Case D: legacy .ppt and .doc extensions are also accepted (502 from fake-fail runner, not 400).
	for _, legacyName := range []string{"legacy.ppt", "legacy.doc"} {
		legacyRec := timeoutEnv.doUploadPDF(legacyName, []byte("fake-legacy"), timeoutToken)
		if legacyRec.Code != http.StatusBadGateway {
			t.Fatalf("expected %s to pass extension check and hit 502 runner, got %d: %s", legacyName, legacyRec.Code, legacyRec.Body.String())
		}
		assertTempDirEmpty(t, timeoutTemp)
	}
	_ = token
}
