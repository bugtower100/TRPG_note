package app

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"reflect"
	"regexp"
	"strings"
	"sync"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humagin"
	"github.com/gin-gonic/gin"
)

// legacyErrorResponse preserves the historical `{ "error": "..." }` wire format
// while still satisfying Huma's StatusError contract.
type legacyErrorResponse struct {
	Code   string `json:"error"`
	Status int    `json:"-"`
}

func (e *legacyErrorResponse) Error() string       { return e.Code }
func (e *legacyErrorResponse) GetStatus() int      { return e.Status }
func (e *legacyErrorResponse) ContentType() string { return "application/json" }

func init() {
	huma.NewError = func(status int, msg string, errs ...error) huma.StatusError {
		if msg == "" && len(errs) > 0 {
			msg = errs[0].Error()
		}
		if msg == "" {
			msg = http.StatusText(status)
		}
		return &legacyErrorResponse{Code: msg, Status: status}
	}
}

type ginContextKey struct{}
type rawBodyKey struct{}

// bridgeInput is deliberately empty: business handlers still parse requests
// through the existing validation code so legacy behavior and error shapes
// stay identical during the route-layer migration.
type bridgeInput struct{}

type bridgeOutput struct {
	Status int
}

// bridgeAdapter registers Huma operations on a Gin router while keeping
// per-group Gin middleware (used by attachment routes) in the native chain.
type bridgeAdapter struct {
	router  gin.IRouter
	mu      sync.Mutex
	mws     map[string][]gin.HandlerFunc
	replays map[string]bool
}

func (a *bridgeAdapter) Handle(op *huma.Operation, handler func(huma.Context)) {
	key := op.Method + " " + op.Path
	a.mu.Lock()
	mws := append([]gin.HandlerFunc(nil), a.mws[key]...)
	replay := a.replays[key]
	a.mu.Unlock()
	ginPath := humaPathToGinPath(op.Path)
	handlers := append(mws, func(c *gin.Context) {
		ctx := c.Request.Context()
		if replay && c.Request.Body != nil {
			raw, _ := io.ReadAll(c.Request.Body)
			_ = c.Request.Body.Close()
			c.Request.Body = io.NopCloser(bytes.NewReader(raw))
			ctx = context.WithValue(ctx, rawBodyKey{}, raw)
		}
		c.Request = c.Request.WithContext(context.WithValue(ctx, ginContextKey{}, c))
		handler(humagin.NewContext(op, c))
	})
	a.router.Handle(op.Method, ginPath, handlers...)
}

func (a *bridgeAdapter) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if engine, ok := a.router.(*gin.Engine); ok {
		engine.ServeHTTP(w, r)
		return
	}
	http.NotFound(w, r)
}

func (a *bridgeAdapter) setMiddleware(key string, mws []gin.HandlerFunc, replay bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.mws[key] = append([]gin.HandlerFunc(nil), mws...)
	a.replays[key] = replay
}

var pathParamPattern = regexp.MustCompile(`:([A-Za-z0-9_]+)`)

func ginPathToHuma(p string) string {
	p = strings.ReplaceAll(p, "/*filepath", "/{filepath}")
	return pathParamPattern.ReplaceAllString(p, "{$1}")
}

func humaPathToGinPath(p string) string {
	p = regexp.MustCompile(`\{([A-Za-z0-9_]+)\}`).ReplaceAllString(p, `:$1`)
	return p
}

type HumaRouter struct {
	engine  *gin.Engine
	adapter *bridgeAdapter
	api     huma.API
}

func (h *HumaRouter) API() huma.API { return h.api }

func NewHumaRouter(engine *gin.Engine) *HumaRouter {
	adapter := &bridgeAdapter{router: engine, mws: map[string][]gin.HandlerFunc{}, replays: map[string]bool{}}
	config := huma.DefaultConfig("TRPG Module Notes API", appVersion)
	config.Info.Description = "TRPG Module Notes runtime API contract generated from Huma operations."
	config.Tags = []*huma.Tag{
		{Name: "system", Description: "启动期迁移与系统状态"},
		{Name: "campaigns-v2", Description: "V2 主模组列表、创建、删除与 bundle 读写"},
		{Name: "campaigns", Description: "模组配置、协作与内容接口"},
		{Name: "resources", Description: "图片与附件资源"},
		{Name: "backups", Description: "备份与自动备份"},
		{Name: "prep-packages", Description: "备团包"},
		{Name: "auth", Description: "账号与会话"},
	}
	api := huma.NewAPI(config, adapter)
	return &HumaRouter{engine: engine, adapter: adapter, api: api}
}

type apiGroup struct {
	r           *HumaRouter
	prefix      string
	middlewares []gin.HandlerFunc
}

func (h *HumaRouter) Group(prefix string, mws ...gin.HandlerFunc) *apiGroup {
	return &apiGroup{r: h, prefix: normalizeGroupPrefix(prefix), middlewares: append([]gin.HandlerFunc(nil), mws...)}
}

func normalizeGroupPrefix(prefix string) string {
	if prefix == "" {
		return ""
	}
	if !strings.HasPrefix(prefix, "/") {
		prefix = "/" + prefix
	}
	return strings.TrimRight(prefix, "/")
}

func joinAPIPath(prefix, rel string) string {
	if rel == "" {
		if prefix == "" {
			return "/"
		}
		return prefix
	}
	if prefix == "" {
		if !strings.HasPrefix(rel, "/") {
			return "/" + rel
		}
		return rel
	}
	if !strings.HasPrefix(rel, "/") {
		rel = "/" + rel
	}
	return prefix + rel
}

func (g *apiGroup) Group(rel string, mws ...gin.HandlerFunc) *apiGroup {
	all := append(append([]gin.HandlerFunc(nil), g.middlewares...), mws...)
	return &apiGroup{r: g.r, prefix: joinAPIPath(g.prefix, rel), middlewares: all}
}

func (g *apiGroup) GET(rel string, h gin.HandlerFunc)    { g.register(http.MethodGet, rel, h) }
func (g *apiGroup) POST(rel string, h gin.HandlerFunc)   { g.register(http.MethodPost, rel, h) }
func (g *apiGroup) PUT(rel string, h gin.HandlerFunc)    { g.register(http.MethodPut, rel, h) }
func (g *apiGroup) DELETE(rel string, h gin.HandlerFunc) { g.register(http.MethodDelete, rel, h) }
func (g *apiGroup) PATCH(rel string, h gin.HandlerFunc)  { g.register(http.MethodPatch, rel, h) }

func (g *apiGroup) register(method, rel string, h gin.HandlerFunc) {
	fullGin := joinAPIPath(g.prefix, rel)
	opPath := ginPathToHuma(fullGin)
	doc := humaRouteDocs[method+" "+opPath]
	op := huma.Operation{
		Method:             method,
		Path:               opPath,
		OperationID:        doc.OperationID,
		Summary:            doc.Summary,
		Description:        doc.Description,
		Tags:               doc.Tags,
		DefaultStatus:      doc.DefaultStatus,
		MaxBodyBytes:       doc.MaxBodyBytes,
		Hidden:             doc.Hidden,
		SkipValidateBody:   true,
		SkipValidateParams: true,
	}
	if op.OperationID == "" {
		op.OperationID = defaultOperationID(method, opPath)
	}
	if len(op.Tags) == 0 {
		op.Tags = defaultTags(opPath)
	}
	if op.Summary == "" {
		op.Summary = op.OperationID
	}
	if op.DefaultStatus == 0 {
		op.DefaultStatus = http.StatusOK
	}
	addPathParams(&op, opPath)
	op.Parameters = append(op.Parameters, doc.QueryParameters...)
	if doc.BinaryResponse {
		op.Responses = map[string]*huma.Response{
			"200": {Description: "Binary response", Content: map[string]*huma.MediaType{
				"application/octet-stream": {Schema: &huma.Schema{Type: "string", Format: "binary"}},
			}},
		}
	} else if doc.NoContent {
		op.Responses = map[string]*huma.Response{
			"204": {Description: "No Content"},
		}
	} else {
		op.Responses = map[string]*huma.Response{
			"200": {Description: "OK", Content: map[string]*huma.MediaType{
				"application/json": {Schema: schemaForValue(g.r.api, doc.ResponseType)},
			}},
		}
	}
	if doc.RequestBodyType != nil {
		contentType := "application/json"
		schema := schemaForValue(g.r.api, doc.RequestBodyType)
		if doc.RequestBodyContentType != "" {
			contentType = doc.RequestBodyContentType
			if doc.BinaryRequestBody {
				schema = &huma.Schema{Type: "string", Format: "binary"}
			}
		}
		op.RequestBody = &huma.RequestBody{
			Required: doc.RequestBodyRequired,
			Content:  map[string]*huma.MediaType{contentType: {Schema: schema}},
		}
	} else if doc.RawRequestBody {
		op.RequestBody = &huma.RequestBody{
			Required: true,
			Content:  map[string]*huma.MediaType{doc.RequestBodyContentType: {Schema: &huma.Schema{Type: "string", Format: "binary"}}},
		}
	} else if method == http.MethodPost || method == http.MethodPut || method == http.MethodPatch {
		op.RequestBody = &huma.RequestBody{
			Required: false,
			Content:  map[string]*huma.MediaType{"application/json": {Schema: schemaForValue(g.r.api, map[string]any{})}},
		}
	}
	key := method + " " + opPath
	replayBody := doc.RequestBodyType != nil || (doc.RequestBodyType == nil && !doc.RawRequestBody && (method == http.MethodPost || method == http.MethodPut || method == http.MethodPatch))
	g.r.adapter.setMiddleware(key, g.middlewares, replayBody)
	huma.Register[bridgeInput, bridgeOutput](g.r.api, op, func(ctx context.Context, _ *bridgeInput) (*bridgeOutput, error) {
		gc, _ := ctx.Value(ginContextKey{}).(*gin.Context)
		if gc == nil {
			return &bridgeOutput{Status: http.StatusInternalServerError}, nil
		}
		if raw, ok := ctx.Value(rawBodyKey{}).([]byte); ok {
			gc.Request.Body = io.NopCloser(bytes.NewReader(raw))
		}
		h(gc)
		status := gc.Writer.Status()
		if status == 0 {
			status = http.StatusOK
		}
		return &bridgeOutput{Status: status}, nil
	})
}

func addPathParams(op *huma.Operation, path string) {
	for _, match := range regexp.MustCompile(`\{([A-Za-z0-9_]+)\}`).FindAllStringSubmatch(path, -1) {
		op.Parameters = append(op.Parameters, &huma.Param{
			Name:     match[1],
			In:       "path",
			Required: true,
			Schema:   &huma.Schema{Type: "string"},
		})
	}
}

func defaultOperationID(method, path string) string {
	parts := strings.Split(strings.Trim(path, "/"), "/")
	cleaned := make([]string, 0, len(parts))
	for _, part := range parts {
		part = strings.Trim(part, "{}")
		if part == "" || part == "api" {
			continue
		}
		for _, seg := range strings.FieldsFunc(part, func(r rune) bool { return r == '-' || r == '_' || r == '.' }) {
			if seg == "" {
				continue
			}
			cleaned = append(cleaned, strings.ToUpper(seg[:1])+seg[1:])
		}
	}
	prefix := strings.ToLower(method)
	switch method {
	case http.MethodGet:
		prefix = "get"
	case http.MethodPost:
		prefix = "create"
	case http.MethodPut:
		prefix = "update"
	case http.MethodDelete:
		prefix = "delete"
	case http.MethodPatch:
		prefix = "patch"
	}
	if len(cleaned) > 0 {
		cleaned[0] = strings.ToUpper(cleaned[0][:1]) + cleaned[0][1:]
	}
	return prefix + strings.Join(cleaned, "")
}

func defaultTags(path string) []string {
	switch {
	case strings.HasPrefix(path, "/api/system/"):
		return []string{"system"}
	case strings.HasPrefix(path, "/api/v2/campaigns"):
		return []string{"campaigns-v2"}
	case strings.HasPrefix(path, "/api/resources"):
		return []string{"resources"}
	case strings.HasPrefix(path, "/api/backups"):
		return []string{"backups"}
	case strings.HasPrefix(path, "/api/prep-packages"):
		return []string{"prep-packages"}
	case strings.HasPrefix(path, "/api/auth"):
		return []string{"auth"}
	default:
		return []string{"campaigns"}
	}
}

func schemaForValue(api huma.API, model any) *huma.Schema {
	if model == nil {
		return api.OpenAPI().Components.Schemas.Schema(reflect.TypeOf(map[string]any{}), true, "")
	}
	t := reflect.TypeOf(model)
	if t.Kind() == reflect.Ptr {
		t = t.Elem()
	}
	return api.OpenAPI().Components.Schemas.Schema(t, true, "")
}

func BuildOpenAPISpec() ([]byte, error) {
	router := gin.New()
	h := NewHumaRouter(router)
	RegisterAllRoutes(h, nil, Config{}, nil, nil)
	return json.MarshalIndent(h.api.OpenAPI(), "", "  ")
}

func RegisterOpenAPIJSONRoutes(router *gin.Engine, api huma.API) {
	serve := func(c *gin.Context) {
		data, err := json.MarshalIndent(api.OpenAPI(), "", "  ")
		if err != nil {
			c.Status(http.StatusInternalServerError)
			return
		}
		c.Data(http.StatusOK, "application/json; charset=utf-8", data)
	}
	router.GET("/api/openapi.json", serve)
}

func newTestHumaGroup(t interface{ Helper() }) (*gin.Engine, func(prefix string, mws ...gin.HandlerFunc) *apiGroup) {
	router := gin.New()
	h := NewHumaRouter(router)
	return router, func(prefix string, mws ...gin.HandlerFunc) *apiGroup {
		return h.Group(prefix, mws...)
	}
}
