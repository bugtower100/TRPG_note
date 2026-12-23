package main

import (
	"mime"
	"path/filepath"
	"strings"

	"github.com/gin-gonic/gin"
)

func registerWebRoutes(router *gin.Engine, webRouter *gin.RouterGroup) {
	serveWeb := func(c *gin.Context, p string) {
		if p == "" || p == "/" {
			p = "/index.html"
		}
		data, ok := readRuntimeWebAsset(p)
		if !ok {
			embeddedData, err := webFS.ReadFile("resource" + p)
			if err != nil {
				ext := filepath.Ext(p)
				if ext == "" || ext == ".html" {
					indexData, indexErr := webFS.ReadFile("resource/index.html")
					if indexErr != nil {
						c.Status(404)
						return
					}
					c.Header("Cache-Control", "no-cache, must-revalidate")
					c.Data(200, "text/html; charset=utf-8", indexData)
					return
				}
				c.Status(404)
				return
			}
			data = embeddedData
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
