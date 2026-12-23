package resource

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestPastedImageRename(t *testing.T) {
	base := t.TempDir()
	root := filepath.Join(base, ResourceRootRef)
	router := gin.New()
	RegisterResourceUploadRoutes(testGroup{router: router, prefix: "/api/resources"}, root)
	upload := func(prefix, contents string) map[string]string {
		t.Helper()
		var body bytes.Buffer
		form := multipart.NewWriter(&body)
		file, err := form.CreateFormFile("file", "clipboard-73xa0.webp")
		if err != nil {
			t.Fatal(err)
		}
		file.Write([]byte(contents))
		form.WriteField("pastePrefix", prefix)
		form.Close()
		req := httptest.NewRequest("POST", "/api/resources/upload", &body)
		req.Header.Set("Content-Type", form.FormDataContentType())
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		var resp map[string]string
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &resp) != nil {
			t.Fatalf("upload: %d %s", rec.Code, rec.Body)
		}
		return resp
	}
	rename := func(item map[string]string, name, token string, status int) map[string]string {
		t.Helper()
		data, _ := json.Marshal(gin.H{"ref": item["ref"], "name": name, "renameToken": token})
		req := httptest.NewRequest("POST", "/api/resources/rename", bytes.NewReader(data))
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("rename %q got %d: %s", name, rec.Code, rec.Body)
		}
		var result map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	first := upload("古老宅邸", "picture A")
	second := upload("古老宅邸", "picture B")
	if first["displayName"] != "古老宅邸-图片01" || second["displayName"] != "古老宅邸-图片02" || first["renameToken"] == "" {
		t.Fatal("missing default names or rename access")
	}
	token := first["renameToken"]
	rename(second, "不应修改", token, 403)
	for _, name := range []string{"", "../a", "x\\y", "name:one", "行\n号", strings.Repeat("图", 80)} {
		rename(first, name, token, 400)
	}
	rename(first, second["displayName"], token, 409)
	saved := rename(first, "门厅 暗格", token, 200)
	if saved["displayName"] != "门厅 暗格" || !strings.HasSuffix(saved["ref"], "__门厅_暗格.webp") || saved["url"] != BuildResourceURL(saved["ref"]) {
		t.Fatal(saved)
	}
	rename(first, "旧操作", token, 404)
	if old, ok := ResolveResourceRef(base, first["ref"]); !ok || old != saved["ref"] {
		t.Fatal("old image reference is broken")
	}
	duplicate := upload("其他条目", "picture A")
	if duplicate["ref"] != saved["ref"] || duplicate["renameToken"] != "" || duplicate["displayName"] != saved["displayName"] {
		t.Fatal("duplicate changed the existing image")
	}
	ordinary := upload("", "picture C")
	if !strings.HasSuffix(ordinary["ref"], "__clipboard-73xa0.webp") || ordinary["renameToken"] != "" {
		t.Fatal("ordinary uploads changed")
	}
	_, items, err := scanResourceLibrary(root)
	if err != nil || len(items) != 3 {
		t.Fatalf("unexpected library: %v %v", items, err)
	}
	for _, item := range []map[string]string{first, saved} {
		var archive bytes.Buffer
		zw := zip.NewWriter(&archive)
		ok, err := writeTestAssetZipEntry(zw, base, item["ref"])
		if !ok || err != nil || zw.Close() != nil {
			t.Fatalf("backup lost image %s: %v", item["ref"], err)
		}
	}
	for _, item := range []map[string]string{saved, second} {
		content, err := os.ReadFile(ResourceRefToFullPath(base, item["ref"]))
		if err != nil || !bytes.HasPrefix(content, []byte("picture ")) {
			t.Fatal("invalid file")
		}
	}
}

type testGroup struct {
	router *gin.Engine
	prefix string
}

func (g testGroup) handle(method, rel string, h gin.HandlerFunc) {
	g.router.Handle(method, g.prefix+rel, h)
}
func (g testGroup) GET(rel string, h gin.HandlerFunc)    { g.handle("GET", rel, h) }
func (g testGroup) POST(rel string, h gin.HandlerFunc)   { g.handle("POST", rel, h) }
func (g testGroup) DELETE(rel string, h gin.HandlerFunc) { g.handle("DELETE", rel, h) }

func writeTestAssetZipEntry(zw *zip.Writer, base, ref string) (bool, error) {
	resolved, found := ResolveResourceRef(base, ref)
	if !found {
		return false, nil
	}
	content, err := os.ReadFile(ResourceRefToFullPath(base, resolved))
	if err != nil {
		return false, err
	}
	w, err := zw.Create("assets/" + ref)
	if err != nil {
		return false, err
	}
	_, err = w.Write(content)
	return err == nil, err
}
