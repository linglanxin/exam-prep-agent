package auth

import (
	"net/mail"
	"strings"
)

var allowedExactDomains = map[string]struct{}{
	"qq.com":      {},
	"163.com":     {},
	"126.com":     {},
	"yeah.net":    {},
	"gmail.com":   {},
	"outlook.com": {},
	"hotmail.com": {},
	"live.com":    {},
	"icloud.com":  {},
}

// ValidateEmail checks address syntax and enforces the mainstream + educational domain whitelist.
func ValidateEmail(raw string) (string, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || strings.ContainsAny(trimmed, " <>") {
		return "", false
	}
	parsed, err := mail.ParseAddress(trimmed)
	if err != nil || parsed.Name != "" || !strings.EqualFold(parsed.Address, trimmed) {
		return "", false
	}

	normalized := strings.ToLower(parsed.Address)
	parts := strings.Split(normalized, "@")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return "", false
	}
	domain := parts[1]

	if _, ok := allowedExactDomains[domain]; ok {
		return normalized, true
	}
	if isEduDomain(domain, ".edu.cn") || isEduDomain(domain, ".edu") {
		return normalized, true
	}
	return "", false
}

func isEduDomain(domain, suffix string) bool {
	if !strings.HasSuffix(domain, suffix) {
		return false
	}
	prefix := strings.TrimSuffix(domain, suffix)
	// Require a non-empty institution label before .edu / .edu.cn without leading/trailing dots.
	return prefix != "" && !strings.HasPrefix(prefix, ".") && !strings.HasSuffix(prefix, ".")
}
