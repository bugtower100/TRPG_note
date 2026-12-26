package main

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestCharacterSheetPageReload(t *testing.T) {
	previous := resolveRuntimeWebRoot()
	t.Cleanup(func() { runtimeWebRoot = previous })
	runtimeWebRoot = t.TempDir()
	const index = "<!doctype html><title>Sheet</title>"
	if err := os.WriteFile(filepath.Join(runtimeWebRoot, "index.html"), []byte(index), 0644); err != nil {
		t.Fatal(err)
	}
	router := gin.New()
	registerWebRoutes(router, router.Group("/web"))
	for _, path := range []string{"/characters/sheets/abc", "/web/characters/sheets/abc"} {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
		if rec.Code != 200 || rec.Body.String() != index || !strings.HasPrefix(rec.Header().Get("Content-Type"), "text/html") {
			t.Errorf("%s returned %d %s instead of the local HTML page", path, rec.Code, rec.Header().Get("Content-Type"))
		}
	}
}
