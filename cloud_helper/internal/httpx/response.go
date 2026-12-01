package httpx

import "github.com/gin-gonic/gin"

// ErrorResponse matches the locked {error_code, message, detail?} contract in shared/schemas.md.
type ErrorResponse struct {
	ErrorCode string `json:"error_code"`
	Message   string `json:"message"`
	Detail    any    `json:"detail,omitempty"`
}

// JSONError writes a standardized JSON error response and aborts the Gin handler chain.
func JSONError(c *gin.Context, status int, code, msg string, detail any) {
	c.AbortWithStatusJSON(status, ErrorResponse{
		ErrorCode: code,
		Message:   msg,
		Detail:    detail,
	})
}
