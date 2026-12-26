package main

import (
	"mime"
	"path/filepath"
	"strings"

	"github.com/gin-gonic/gin"
)

func readWebAsset(p string) ([]byte, bool) {
	if data, ok := readRuntimeWebAsset(p); ok {
		return data, true
	}
	data, err := webFS.ReadFile("resource" + p)
	return data, err == nil
}

func registerWebRoutes(router *gin.Engine, webRouter *gin.RouterGroup) {
	serveWeb := func(c *gin.Context, p string) {
		if p == "" || p == "/" {
			p = "/index.html"
		}
		data, ok := readWebAsset(p)
		// Use the resolved file's MIME type and cache policy for client-side routes.
		if ext := filepath.Ext(p); !ok && (ext == "" || ext == ".html") {
			p = "/index.html"
			data, ok = readWebAsset(p)
		}
		if !ok {
			c.Status(404)
			return
		}
		ctype := mime.TypeByExtension(filepath.Ext(p))
		if ctype == "" {
			ctype = "text/plain; charset=utf-8"
		}
		if filepath.Ext(p) == ".html" {
			c.Header("Cache-Control", "no-cache, must-revalidate")
		} else if strings.HasPrefix(p, "/assets/") {
			c.Header("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			c.Header("Cache-Control", "no-cache, must-revalidate")
		}
		c.Data(200, ctype, data)
	}

	webRouter.GET("/*filepath", func(c *gin.Context) {
		serveWeb(c, c.Param("filepath"))
	})

	router.NoRoute(func(c *gin.Context) {
		p := c.Request.URL.Path
		if strings.HasPrefix(p, "/api/") {
			c.Status(404)
			return
		}
		if strings.HasPrefix(p, "/web/") {
			serveWeb(c, strings.TrimPrefix(p, "/web"))
			return
		}
		serveWeb(c, p)
	})
}
