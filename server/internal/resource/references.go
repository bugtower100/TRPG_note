package resource

import (
	"net/url"
	pathpkg "path"
	"regexp"
	"strings"
)

var resourceURLPattern = regexp.MustCompile(`(?:https?:\/\/[^/\s)"'<>]+)?\/api\/resources\/file\/([^\s)"'<>]+)`)

func NormalizeBackupRef(raw string) (string, bool) {
	value := strings.TrimSpace(strings.ReplaceAll(raw, "\\", "/"))
	value = strings.TrimPrefix(value, "/")
	if value == "" {
		return "", false
	}
	cleaned := pathpkg.Clean(value)
	if cleaned == "." || cleaned == "" {
		return "", false
	}
	if cleaned != "graph_assets" && !strings.HasPrefix(cleaned, "graph_assets/") {
		return "", false
	}
	return cleaned, true
}

func decodeResourceURLPath(raw string) (string, bool) {
	trimmed := strings.Trim(strings.TrimSpace(raw), "`\"'")
	trimmed = strings.TrimPrefix(trimmed, "/")
	if trimmed == "" {
		return "", false
	}
	parts := strings.Split(trimmed, "/")
	decodedParts := make([]string, 0, len(parts))
	for _, part := range parts {
		if part == "" {
			continue
		}
		value, err := url.PathUnescape(part)
		if err != nil {
			value = part
		}
		decodedParts = append(decodedParts, value)
	}
	return NormalizeBackupRef(strings.Join(decodedParts, "/"))
}

func collectResourceRefsFromString(text string, refs map[string]struct{}) {
	if ref, ok := NormalizeBackupRef(text); ok {
		refs[ref] = struct{}{}
	}
	matches := resourceURLPattern.FindAllStringSubmatch(text, -1)
	for _, match := range matches {
		if len(match) < 2 {
			continue
		}
		if ref, ok := decodeResourceURLPath(match[1]); ok {
			refs[ref] = struct{}{}
		}
	}
}

func CollectRefs(value any, refs map[string]struct{}) {
	switch typed := value.(type) {
	case map[string]any:
		for _, item := range typed {
			CollectRefs(item, refs)
		}
	case []any:
		for _, item := range typed {
			CollectRefs(item, refs)
		}
	case string:
		collectResourceRefsFromString(typed, refs)
	}
}

func rewriteResourceRefsInString(text string, refMap map[string]string) string {
	if directRef, ok := NormalizeBackupRef(text); ok {
		if nextRef, exists := refMap[directRef]; exists {
			return nextRef
		}
	}
	return resourceURLPattern.ReplaceAllStringFunc(text, func(match string) string {
		sub := resourceURLPattern.FindStringSubmatch(match)
		if len(sub) < 2 {
			return match
		}
		ref, ok := decodeResourceURLPath(sub[1])
		if !ok {
			return match
		}
		nextRef, exists := refMap[ref]
		if !exists {
			return match
		}
		return URL(nextRef)
	})
}

func ApplyRefMap(value any, refMap map[string]string) any {
	switch typed := value.(type) {
	case map[string]any:
		for key, item := range typed {
			typed[key] = ApplyRefMap(item, refMap)
		}
		return typed
	case []any:
		for index, item := range typed {
			typed[index] = ApplyRefMap(item, refMap)
		}
		return typed
	case string:
		return rewriteResourceRefsInString(typed, refMap)
	default:
		return value
	}
}
