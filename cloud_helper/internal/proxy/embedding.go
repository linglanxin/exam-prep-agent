package proxy

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"time"

	"exam-prep-agent/cloud_helper/internal/config"
	"exam-prep-agent/cloud_helper/internal/db"
	"exam-prep-agent/cloud_helper/internal/httpx"

	"github.com/gin-gonic/gin"
)

const maxEmbeddingBatchSize = 32

var defaultRetryDelays = []time.Duration{
	2 * time.Second,
	4 * time.Second,
	8 * time.Second,
}

// EmbeddingHandler proxies embedding requests to SiliconFlow with daily quotas and retries.
type EmbeddingHandler struct {
	DB          *sql.DB
	Cfg         config.Config
	HTTPClient  *http.Client
	RetryDelays []time.Duration
}

type embeddingRequest struct {
	Inputs []string `json:"inputs"`
}

type siliconFlowRequest struct {
	Model          string   `json:"model"`
	Input          []string `json:"input"`
	EncodingFormat string   `json:"encoding_format"`
}

type siliconFlowResponse struct {
	Model string `json:"model"`
	Data  []struct {
		Index     int       `json:"index"`
		Embedding []float64 `json:"embedding"`
	} `json:"data"`
}

type upstreamRateLimitError struct {
	Body string
}

func (e *upstreamRateLimitError) Error() string {
	return fmt.Sprintf("upstream rate limited: %s", e.Body)
}

// NewEmbeddingHandler builds an EmbeddingHandler with sane HTTP client and backoff defaults.
func NewEmbeddingHandler(conn *sql.DB, cfg config.Config) *EmbeddingHandler {
	return &EmbeddingHandler{
		DB:  conn,
		Cfg: cfg,
		HTTPClient: &http.Client{
			Timeout: 30 * time.Second,
		},
		RetryDelays: defaultRetryDelays,
	}
}

// Handle checks per-user daily quota, chunks inputs <= 32, and forwards to SiliconFlow.
func (h *EmbeddingHandler) Handle(c *gin.Context) {
	var req embeddingRequest
	if err := c.ShouldBindJSON(&req); err != nil || len(req.Inputs) == 0 {
		httpx.JSONError(c, http.StatusBadRequest, "INVALID_REQUEST", "inputs 必须为非空字符串数组", nil)
		return
	}

	userID := c.GetString("user_id")
	remaining, allowed, err := db.ConsumeQuota(c.Request.Context(), h.DB, userID, "embed", h.Cfg.DailyEmbedQuota)
	if err != nil {
		httpx.JSONError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "检查向量化配额失败", nil)
		return
	}
	if !allowed {
		httpx.JSONError(c, http.StatusTooManyRequests, "DAILY_EMBED_QUOTA_EXCEEDED", "今日向量化调用已达上限", gin.H{
			"daily_limit": h.Cfg.DailyEmbedQuota,
		})
		return
	}

	allVectors := make([][]float64, 0, len(req.Inputs))
	resolvedModel := h.Cfg.EmbeddingModel

	for start := 0; start < len(req.Inputs); start += maxEmbeddingBatchSize {
		end := start + maxEmbeddingBatchSize
		if end > len(req.Inputs) {
			end = len(req.Inputs)
		}
		batch := req.Inputs[start:end]

		modelName, vectors, err := h.callWithRetry(c.Request.Context(), batch)
		if err != nil {
			var rlErr *upstreamRateLimitError
			if errors.As(err, &rlErr) {
				httpx.JSONError(c, http.StatusTooManyRequests, "UPSTREAM_RATE_LIMITED", "上游向量服务限流，请稍后再试", nil)
				return
			}
			httpx.JSONError(c, http.StatusBadGateway, "UPSTREAM_ERROR", "向量化代理调用失败", err.Error())
			return
		}
		if modelName != "" {
			resolvedModel = modelName
		}
		allVectors = append(allVectors, vectors...)
	}

	dims := 0
	if len(allVectors) > 0 {
		dims = len(allVectors[0])
	}

	c.JSON(http.StatusOK, gin.H{
		"model":           resolvedModel,
		"dimensions":      dims,
		"embeddings":      allVectors,
		"quota_remaining": remaining,
	})
}

func (h *EmbeddingHandler) callWithRetry(ctx context.Context, batch []string) (string, [][]float64, error) {
	delays := h.RetryDelays
	if delays == nil {
		delays = defaultRetryDelays
	}

	var lastErr error
	for attempt := 0; attempt <= len(delays); attempt++ {
		modelName, vectors, statusCode, err := h.callOnce(ctx, batch)
		if err == nil {
			return modelName, vectors, nil
		}
		lastErr = err
		if statusCode != http.StatusTooManyRequests || attempt == len(delays) {
			return "", nil, lastErr
		}

		timer := time.NewTimer(delays[attempt])
		select {
		case <-ctx.Done():
			timer.Stop()
			return "", nil, ctx.Err()
		case <-timer.C:
		}
	}
	return "", nil, lastErr
}

func (h *EmbeddingHandler) callOnce(ctx context.Context, batch []string) (string, [][]float64, int, error) {
	payload, err := json.Marshal(siliconFlowRequest{
		Model:          h.Cfg.EmbeddingModel,
		Input:          batch,
		EncodingFormat: "float",
	})
	if err != nil {
		return "", nil, 0, err
	}

	endpoint := h.Cfg.SiliconFlowBaseURL + "/v1/embeddings"
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return "", nil, 0, err
	}
	httpReq.Header.Set("Content-Type", "application/json")
	if h.Cfg.SiliconFlowAPIKey != "" {
		httpReq.Header.Set("Authorization", "Bearer "+h.Cfg.SiliconFlowAPIKey)
	}

	client := h.HTTPClient
	if client == nil {
		client = http.DefaultClient
	}
	resp, err := client.Do(httpReq)
	if err != nil {
		return "", nil, 0, err
	}
	defer func() { _ = resp.Body.Close() }()

	bodyBytes, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err != nil {
		return "", nil, resp.StatusCode, err
	}

	if resp.StatusCode == http.StatusTooManyRequests {
		return "", nil, http.StatusTooManyRequests, &upstreamRateLimitError{Body: string(bodyBytes)}
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", nil, resp.StatusCode, fmt.Errorf("upstream status %d: %s", resp.StatusCode, string(bodyBytes))
	}

	var parsed siliconFlowResponse
	if err := json.Unmarshal(bodyBytes, &parsed); err != nil {
		return "", nil, resp.StatusCode, fmt.Errorf("decode upstream response: %w", err)
	}
	if len(parsed.Data) != len(batch) {
		return "", nil, resp.StatusCode, fmt.Errorf("expected %d embeddings, got %d", len(batch), len(parsed.Data))
	}

	sort.Slice(parsed.Data, func(i, j int) bool {
		return parsed.Data[i].Index < parsed.Data[j].Index
	})

	vectors := make([][]float64, len(parsed.Data))
	for i, item := range parsed.Data {
		vectors[i] = item.Embedding
	}
	return parsed.Model, vectors, resp.StatusCode, nil
}
