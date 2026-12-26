package main

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestOpenAPIMatchesGinRoutes(t *testing.T) {
	router := gin.New()
	registerAPIRoutes(router, nil, Config{}, nil, nil)
	spec, err := buildOpenAPISpec()
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Info  struct{ Version string }
		Paths map[string]map[string]struct {
			OperationID string
			Parameters  []struct {
				In, Name string
				Required bool
			}
			Responses map[string]struct {
				Content map[string]struct {
					Schema struct {
						Items struct {
							Ref string `json:"$ref"`
						}
					}
				}
			}
		}
	}
	if err := json.Unmarshal(spec, &doc); err != nil {
		t.Fatal(err)
	}
	if doc.Info.Version != appVersion {
		t.Errorf("API version = %q, want %q", doc.Info.Version, appVersion)
	}
	routes := map[string]bool{}
	for _, route := range router.Routes() {
		segments := strings.Split(route.Path, "/")
		for i, s := range segments {
			if strings.HasPrefix(s, ":") || strings.HasPrefix(s, "*") {
				segments[i] = "{" + s[1:] + "}"
			}
		}
		path := strings.Join(segments, "/")
		key := route.Method + " " + path
		routes[key] = true
		if doc.Paths[path][strings.ToLower(route.Method)].OperationID == "" {
			t.Errorf("missing OpenAPI operation for %s", key)
		}
	}
	arrays := map[string]string{
		"createCampaignShare": "SharedEntityRecord",
		"reorderTeamNotes":    "TeamNoteDoc",
		"listBackupDocuments": "CampaignAttachment",
	}
	for path, ops := range doc.Paths {
		for method, op := range ops {
			key := strings.ToUpper(method) + " " + path
			if !routes[key] {
				t.Errorf("no Gin route for %s", key)
			}
			pathParams := map[string]bool{}
			for _, p := range op.Parameters {
				if p.In == "path" && p.Required {
					pathParams["{"+p.Name+"}"] = true
				}
				if p.Name == "X-TRPG-User-Id" || p.Name == "X-TRPG-Username" {
					t.Errorf("%s exposes obsolete identity header %s", key, p.Name)
				}
			}
			for _, part := range strings.Split(path, "/") {
				if strings.HasPrefix(part, "{") && !pathParams[part] {
					t.Errorf("%s lacks required path parameter %s", key, part)
				}
			}
			if strings.HasSuffix(path, "/lease/end") {
				if _, ok := op.Responses["204"]; !ok {
					t.Errorf("%s must return 204", key)
				}
			}
			if item, ok := arrays[op.OperationID]; ok {
				got := op.Responses["200"].Content["application/json"].Schema.Items.Ref
				if got != "#/components/schemas/"+item {
					t.Errorf("%s: expected array of %s, item ref = %q", key, item, got)
				}
			}
		}
	}
}
