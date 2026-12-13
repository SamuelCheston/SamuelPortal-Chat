package portal

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

var shadowVersion = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,128}$`)

func validShadowEndpoint(address string) bool {
	endpoint, err := url.Parse(address)
	return err == nil && endpoint.Scheme == "http" &&
		net.ParseIP(endpoint.Hostname()).IsLoopback() && endpoint.Port() != "" &&
		endpoint.User == nil && endpoint.RawQuery == "" && endpoint.Fragment == ""
}

type shadowAnswer struct {
	Tier           answerTier `json:"tier,omitempty"`
	RulesTier      answerTier `json:"rulesTier"`
	Gray           bool       `json:"gray"`
	ModelVersion   string     `json:"modelVersion,omitempty"`
	ElapsedMS      int64      `json:"elapsedMs"`
	FallbackReason string     `json:"fallbackReason,omitempty"`
}

type rehearsedAnswer struct {
	Tier   answerTier `json:"tier"`
	Reason string     `json:"reason"`
}

func (d *answerDecision) rehearseActive(references []reference) *rehearsedAnswer {
	answer := &rehearsedAnswer{Tier: d.PreTier, Reason: d.PreReason}
	if d.Shadow != nil && d.Shadow.Tier != "" && d.Shadow.FallbackReason == "" {
		// The sidecar's tier already includes the bundle's gray-zone adjustment.
		answer.Tier, answer.Reason = d.Shadow.Tier, "model-classifier"
		if answer.Tier < answerHigh {
			for _, ref := range references {
				if strings.HasPrefix(ref.DocumentID, "web-") {
					answer.Tier, answer.Reason = answerHigh, "remote-evidence"
					break
				}
			}
		}
	}
	if d.historyFloor > answer.Tier {
		answer.Tier, answer.Reason = d.historyFloor, "conversation-floor"
	}
	return answer
}

func (s *server) shadowAnswer(ctx context.Context, question string, rulesTier answerTier) (result *shadowAnswer) {
	config := s.config.AnswerRouting
	result = &shadowAnswer{RulesTier: rulesTier, ModelVersion: config.ShadowVersion}
	started := time.Now()
	defer func() { result.ElapsedMS = time.Since(started).Milliseconds() }()
	if config.ShadowURL == "" {
		result.FallbackReason = "unconfigured"
		return result
	}

	deadline, cancel := context.WithTimeout(ctx, 150*time.Millisecond)
	defer cancel()
	body, _ := json.Marshal(map[string]string{"question": question})
	request, err := http.NewRequestWithContext(deadline, http.MethodPost, config.ShadowURL, bytes.NewReader(body))
	if err != nil {
		result.FallbackReason = "unavailable"
		return result
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := s.client.Do(request)
	if err != nil {
		result.FallbackReason = "unavailable"
		if errors.Is(deadline.Err(), context.DeadlineExceeded) {
			result.FallbackReason = "timeout"
		}
		return result
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		result.FallbackReason = "unavailable"
		return result
	}
	var prediction struct {
		Version    string     `json:"version"`
		Tier       answerTier `json:"tier"`
		Confidence *float64   `json:"confidence"`
		Gray       *bool      `json:"gray"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 4096)).Decode(&prediction); err != nil {
		result.FallbackReason = "invalid-response"
		if errors.Is(deadline.Err(), context.DeadlineExceeded) {
			result.FallbackReason = "timeout"
		}
		return result
	}
	if prediction.Version != config.ShadowVersion {
		result.FallbackReason = "version-mismatch"
		return result
	}
	if prediction.Tier != answerLow && prediction.Tier != answerStandard && prediction.Tier != answerHigh ||
		prediction.Confidence == nil || *prediction.Confidence < .33 || *prediction.Confidence > 1 || prediction.Gray == nil {
		result.FallbackReason = "invalid-response"
		return result
	}
	result.Tier, result.Gray = prediction.Tier, *prediction.Gray
	return result
}
