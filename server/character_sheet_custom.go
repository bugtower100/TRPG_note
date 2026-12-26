package main

import (
	"errors"
	"math"
	"reflect"
	"regexp"
	"strings"
	"unicode/utf16"
)

var (
	errInvalidSheetSystem = errors.New("invalid_sheet_system")
	sheetIDPattern        = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$`)
	sheetFieldPattern     = regexp.MustCompile(`^[a-zA-Z][a-zA-Z0-9_]{0,63}$`)
)

// IDs and field keys are used in JavaScript objects by the sheet editor.
func validSheetIdentifier(id string, pattern *regexp.Regexp) bool {
	switch id {
	case "constructor", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString", "toString", "valueOf":
		return false
	}
	return pattern.MatchString(id)
}

func builtinSheetSystem(system string) bool {
	system = normalizeCharacterSheetSystem(system)
	return system == characterSheetSystemCoC7 || system == characterSheetSystemDnd5e
}

// Built-in sheets can switch systems. A custom sheet keeps its creation-time
// schema even after the corresponding rule pack is changed or uninstalled.
func compatibleSheetTemplates(current, next CharacterSheetDocument) bool {
	if builtinSheetSystem(current.System) {
		return builtinSheetSystem(next.System)
	}
	return current.System == next.System && reflect.DeepEqual(
		current.Payload.Custom["sheetTemplate"], next.Payload.Custom["sheetTemplate"])
}

func validPackagedCharacterSheets(sheets []CharacterSheetDocument) bool {
	seen := make(map[string]bool, len(sheets))
	for _, sheet := range sheets {
		id := strings.TrimSpace(sheet.ID)
		if id == "" || seen[id] || !validCharacterSheetPayload(sheet.System, sheet.Payload) {
			return false
		}
		seen[id] = true
	}
	return true
}

func validCharacterSheetPayload(system string, payload CharacterSheetPayload) bool {
	system = normalizeCharacterSheetSystem(system)
	switch system {
	case characterSheetSystemCoC7:
		return payload.Dnd5e == nil && payload.Custom == nil && matchesBuiltinSheetTemplate(system, payload.CoC7)
	case characterSheetSystemDnd5e:
		return payload.CoC7 == nil && payload.Custom == nil && matchesBuiltinSheetTemplate(system, payload.Dnd5e)
	}
	if payload.CoC7 != nil || payload.Dnd5e != nil || !validSheetIdentifier(system, sheetIDPattern) {
		return false
	}
	custom := toGenericMap(payload.Custom)
	for key := range custom {
		if key != "sheetTemplate" && key != "extra" && key != "noteSource" {
			return false
		}
	}
	snapshot, _ := custom["sheetTemplate"].(map[string]any)
	extra, _ := custom["extra"].(map[string]any)
	if extra == nil || snapshot["system"] != system || !validSheetIdentifier(stringFromAny(snapshot["id"]), sheetIDPattern) ||
		!validSheetTitle(snapshot["name"], 64) || !validSheetTitle(snapshot["revision"], 32) {
		return false
	}
	if source, exists := custom["noteSource"]; exists {
		link, _ := source.(map[string]any)
		if stringFromAny(link["label"]) == "" || stringFromAny(link["href"]) == "" {
			return false
		}
	}
	template, _ := snapshot["template"].(map[string]any)
	return validCustomSheetTemplate(template, extra)
}

func matchesBuiltinSheetTemplate(system string, data map[string]any) bool {
	snapshot, _ := data["sheetTemplate"].(map[string]any)
	declared, exists := snapshot["system"]
	return !exists || declared == system
}

// Match the template editor's JavaScript string length limits.
func validSheetTitle(value any, limit int) bool {
	s := stringFromAny(value)
	return strings.TrimSpace(s) != "" && len(utf16.Encode([]rune(s))) <= limit
}

func validCustomSheetTemplate(template, extra map[string]any) bool {
	bindings, _ := template["bindings"].(map[string]any)
	defaults, _ := template["defaults"].(map[string]any)
	groups, _ := template["groups"].([]any)
	if bindings == nil || defaults == nil || len(groups) < 1 || len(groups) > 12 {
		return false
	}
	paths := make(map[string]string)
	var formulas []map[string]any
	for _, raw := range groups {
		group, _ := raw.(map[string]any)
		columns, _ := group["columns"].(float64)
		fields, _ := group["fields"].([]any)
		if !validSheetTitle(group["title"], 64) || columns < 1 || columns > 4 || math.Trunc(columns) != columns ||
			len(fields) < 1 || len(fields) > 32 {
			return false
		}
		for _, value := range fields {
			field, _ := value.(map[string]any)
			key := stringFromAny(field["key"])
			path := "extra." + key
			if !validSheetIdentifier(key, sheetFieldPattern) || paths[path] != "" || !validSheetTitle(field["label"], 64) {
				return false
			}
			kind := stringFromAny(field["type"])
			paths[path] = kind
			switch kind {
			case "text":
				if _, ok := extra[key].(string); !ok {
					return false
				}
			case "number":
				if _, ok := extra[key].(float64); !ok {
					return false
				}
			case "calculated":
				formulas = append(formulas, field)
			default:
				return false
			}
		}
	}
	// Computed values are display-only and may refer to later numeric fields.
	if len(extra) != len(paths)-len(formulas) {
		return false
	}
	for _, field := range formulas {
		if !validSheetFormula(field, paths) {
			return false
		}
	}
	for label, path := range bindings {
		kind := paths[stringFromAny(path)]
		if !validSheetTitle(label, 64) || kind == "" || kind == "calculated" {
			return false
		}
	}
	for path, value := range defaults {
		switch v := value.(type) {
		case string:
			if paths[path] != "text" || len(utf16.Encode([]rune(v))) > 500 {
				return false
			}
		case float64:
			if paths[path] != "number" || math.Abs(v) > 1e9 {
				return false
			}
		default:
			return false
		}
	}
	return true
}

func validSheetFormula(field map[string]any, paths map[string]string) bool {
	sum, _ := field["sum"].([]any)
	if len(sum) < 1 || len(sum) > 32 {
		return false
	}
	for _, path := range sum {
		if paths[stringFromAny(path)] != "number" {
			return false
		}
	}
	for _, key := range []string{"offset", "divideBy"} {
		if raw, exists := field[key]; exists {
			n, ok := raw.(float64)
			if !ok || math.Abs(n) > 1e9 || key == "divideBy" && n < 1 {
				return false
			}
		}
	}
	return true
}
