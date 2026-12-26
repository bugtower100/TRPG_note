package resource

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestNestedResourceURL(t *testing.T) {
	base := t.TempDir()
	ref := "graph_assets/地图/旧宅 一楼.webp"
	if err := os.MkdirAll(filepath.Dir(FullPath(base, ref)), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(FullPath(base, ref), []byte("image"), 0600); err != nil {
		t.Fatal(err)
	}
	router := gin.New()
	RegisterRoutes(router.Group("/api/resources"), nil, base, filepath.Join(base, RootRef), func(c *gin.Context) { c.AbortWithStatus(403) })
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest("GET", URL(ref), nil))
	if rec.Code != 200 || rec.Body.String() != "image" {
		t.Fatalf("GET %s: %d %q", URL(ref), rec.Code, rec.Body.String())
	}
	for _, path := range []string{URL(ref), "/api/resources/folders/graph_assets/tiles"} {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest("DELETE", path, nil))
		if rec.Code != 403 {
			t.Fatalf("DELETE %s: %d", path, rec.Code)
		}
	}
}
