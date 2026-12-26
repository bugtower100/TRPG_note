package main

import (
	"encoding/json"
	"net/http"
	"reflect"
	"strconv"
	"strings"

	"btr/server/internal/auth"
	"github.com/danielgtaylor/huma/v2"
	"github.com/gin-gonic/gin"
)

func registerOpenAPISpecRoutes(router *gin.Engine) error {
	openAPIBytes, err := buildOpenAPISpec()
	if err != nil {
		return err
	}

	router.GET("/openapi.json", func(c *gin.Context) {
		c.Data(http.StatusOK, "application/json; charset=utf-8", openAPIBytes)
	})
	router.GET("/api/openapi.json", func(c *gin.Context) {
		c.Data(http.StatusOK, "application/json; charset=utf-8", openAPIBytes)
	})
	return nil
}

func schemaName(t reflect.Type, hint string) string {
	name := huma.DefaultSchemaNamer(t, hint)
	if t.Kind() == reflect.Pointer {
		t = t.Elem()
	}
	if t.PkgPath() == reflect.TypeFor[auth.User]().PkgPath() {
		if name == "Status" {
			return "AuthStatusResponse"
		}
		return "Auth" + name
	}
	return name
}

type mediaContent map[string]*huma.MediaType

func binaryContent(mime string) mediaContent {
	return mediaContent{mime: {Schema: &huma.Schema{Type: "string", Format: "binary"}}}
}

func uploadForm(fields ...string) mediaContent {
	form := &huma.Schema{Type: "object", Properties: map[string]*huma.Schema{
		"file": {Type: "string", Format: "binary"},
	}, Required: []string{"file"}}
	for _, field := range fields {
		form.Properties[field] = &huma.Schema{Type: "string"}
		if field == "previewToken" {
			form.Required = nil
			form.AnyOf = []*huma.Schema{{Required: []string{"file"}}, {Required: []string{"previewToken"}}}
		}
	}
	return mediaContent{"multipart/form-data": {Schema: form}}
}

// Build the document without installing a second router. Gin owns request bodies,
// wildcard paths and streaming responses, including on the Android server.
func buildOpenAPISpec() ([]byte, error) {
	doc := huma.DefaultConfig("TRPG Module Notes API", appVersion).OpenAPI
	doc.Info.Description = "TRPG 模组笔记 API。登录后浏览器自动携带会话 Cookie。"
	doc.Components.Schemas = huma.NewMapRegistry("#/components/schemas/", schemaName)
	doc.Components.SecuritySchemes = map[string]*huma.SecurityScheme{
		"session": {Type: "apiKey", In: "cookie", Name: "trpg_session"},
	}
	content := func(model any) mediaContent {
		if media, ok := model.(mediaContent); ok {
			return media
		}
		schema := doc.Components.Schemas.Schema(reflect.TypeOf(model), true, "")
		return mediaContent{"application/json": {Schema: schema}}
	}
	apiError := content(APIError{})
	add := func(method, path, id, summary string, in, out any, errors ...int) *huma.Operation {
		tag := strings.Split(path, "/")[2]
		switch tag {
		case "campaigns":
			tag = "campaigns-collaboration"
		case "v2":
			tag = "campaigns-v2"
		}
		op := &huma.Operation{
			OperationID: id, Method: method, Path: path, Summary: summary, Tags: []string{tag},
			Responses: map[string]*huma.Response{},
		}
		for _, segment := range strings.Split(path, "/") {
			if strings.HasPrefix(segment, "{") {
				op.Parameters = append(op.Parameters, &huma.Param{Name: strings.Trim(segment, "{}"), In: "path", Required: true, Schema: &huma.Schema{Type: "string"}})
			}
		}
		switch id {
		case "getHealth", "getMigrationStatus", "getAuthStatus", "login", "register", "importLegacyUsers":
		case "logout":
			op.Security = []map[string][]string{{"session": {}}, {}}
		case "startMigration":
			op.Parameters = append(op.Parameters, &huma.Param{Name: "X-TRPG-Admin-Token", In: "header", Description: "远程启动迁移所需的管理密钥", Schema: &huma.Schema{Type: "string"}})
		default:
			op.Security = []map[string][]string{{"session": {}}}
			op.Parameters = append(op.Parameters, &huma.Param{Name: "X-TRPG-Expected-User", In: "header", Description: "检测其他页面是否切换了登录账号", Schema: &huma.Schema{Type: "string"}})
			errors = append(errors, 401, 403, 409)
		}
		if (tag == "campaigns-collaboration" || tag == "campaigns-v2") && strings.Contains(path, "{campaignId}") {
			op.Parameters = append(op.Parameters,
				&huma.Param{Name: "X-TRPG-Campaign-Password-Encoded", In: "header", Description: "经 encodeURIComponent 编码的公开模组进入密码", Schema: &huma.Schema{Type: "string"}},
				&huma.Param{Name: "X-TRPG-Campaign-Password", In: "header", Description: "旧版未编码的公开模组进入密码", Deprecated: true, Schema: &huma.Schema{Type: "string"}})
		}
		if in != nil {
			op.RequestBody = &huma.RequestBody{Required: true, Content: content(in)}
		}
		if out == nil {
			op.Responses["204"] = &huma.Response{Description: "No Content"}
		} else {
			op.Responses["200"] = &huma.Response{Description: "OK", Content: content(out)}
		}
		for _, code := range errors {
			op.Responses[strconv.Itoa(code)] = &huma.Response{Description: http.StatusText(code), Content: apiError}
		}
		doc.AddOperation(op)
		return op
	}

	add("GET", "/api/system/health", "getHealth", "检查服务状态", nil, HealthStatus{})
	add("GET", "/api/system/migration/status", "getMigrationStatus", "获取数据库迁移状态", nil, MigrationStatusResponse{}, 500)
	add("POST", "/api/system/migration/start", "startMigration", "启动数据库迁移", nil, StartMigrationResponse{}, 403, 409, 500)

	add("GET", "/api/auth/status", "getAuthStatus", "获取登录状态和可用档案", nil, auth.Status{}, 500)
	add("GET", "/api/auth/me", "getAuthMe", "获取当前用户", nil, auth.User{})
	add("POST", "/api/auth/login", "login", "登录", auth.LoginRequest{}, auth.User{}, 400, 401, 403, 429, 500)
	add("POST", "/api/auth/register", "register", "注册账号", auth.LoginRequest{}, auth.User{}, 400, 403, 409, 429, 500)
	add("POST", "/api/auth/logout", "logout", "退出登录", nil, LogoutResponse{}, 500)
	add("PUT", "/api/auth/password", "updateAuthPassword", "修改登录密码", auth.PasswordRequest{}, auth.User{}, 400, 500)
	add("PUT", "/api/auth/mode", "updateAuthMode", "设置重启后的登录模式", auth.ModeRequest{}, auth.Status{}, 400, 409, 500)
	add("POST", "/api/auth/import-legacy", "importLegacyUsers", "导入旧版账号", auth.LegacyImportRequest{}, auth.LegacyImportResponse{}, 400, 403, 409, 429, 500)

	const campaigns = "/api/v2/campaigns"
	const v2 = campaigns + "/{campaignId}"
	add("GET", campaigns, "listV2Campaigns", "获取当前用户可见的模组列表", nil, []V2CampaignSummary{}, 400, 500)
	add("POST", campaigns, "createV2Campaign", "创建模组并初始化成员和配置", V2CreateCampaignRequest{}, V2CreateCampaignResponse{}, 400, 500)
	add("DELETE", v2, "deleteV2Campaign", "删除模组及其协作记录", nil, nil, 400, 500)
	add("GET", v2+"/bundle", "getV2CampaignBundle", "读取模组数据", nil, V2CampaignBundleResponse{}, 400, 500)
	add("PUT", v2+"/bundle", "updateV2CampaignBundle", "按版本保存模组数据", V2CampaignBundleUpdateRequest{}, V2CampaignBundleResponse{}, 400, 409, 500)
	add("GET", v2+"/mind-map-history", "getMindMapHistory", "获取思维导图撤销历史", nil, MindMapHistoryDocument{}, 400, 500)
	add("PUT", v2+"/mind-map-history", "updateMindMapHistory", "按独立版本更新思维导图撤销历史", MindMapHistoryUpdateRequest{}, MindMapHistoryDocument{}, 400, 409, 500)

	const campaign = "/api/campaigns/{campaignId}"
	const member = campaign + "/members/{memberUserId}"
	add("GET", "/api/campaigns/public", "listPublicCampaigns", "列出公开模组", nil, []PublicCampaignSummary{}, 500)
	add("GET", campaign+"/config", "getCampaignConfig", "获取模组协作配置和成员列表", nil, CampaignConfigDoc{}, 400, 500)
	add("PUT", campaign+"/config", "updateCampaignConfig", "修改模组信息与访问设置", CampaignConfigUpdateRequest{}, CampaignConfigDoc{}, 400, 500)
	add("DELETE", member, "removeCampaignMember", "移除模组成员", nil, CampaignConfigDoc{}, 400, 500)
	add("PUT", member+"/role", "updateCampaignMemberRole", "修改模组成员角色", CampaignMemberRoleRequest{}, CampaignConfigDoc{}, 400, 404, 500)

	const notes = campaign + "/team-notes"
	const note = notes + "/{noteId}"
	add("GET", notes, "listTeamNotes", "列出团队笔记和编辑租约", nil, []TeamNoteDoc{}, 400, 500)
	add("POST", notes, "createTeamNote", "创建团队笔记", TeamNoteCreateRequest{}, TeamNoteDoc{}, 400, 500)
	add("PUT", notes+"/order", "reorderTeamNotes", "调整团队笔记顺序", TeamNoteOrderRequest{}, []TeamNoteDoc{}, 400, 404, 409, 500)
	add("PUT", note+"/order-lock", "setTeamNoteOrderLock", "设置笔记排序锁定", TeamNoteOrderLockRequest{}, TeamNoteDoc{}, 400, 404, 500)
	add("PUT", note, "updateTeamNote", "保存团队笔记", TeamNoteUpdateRequest{}, TeamNoteDoc{}, 400, 404, 409, 500)
	add("DELETE", note, "deleteTeamNote", "删除团队笔记", nil, nil, 400, 409, 500)
	add("POST", note+"/lease/start", "startTeamNoteLease", "申请笔记编辑租约", nil, TeamNoteDoc{}, 400, 404, 409, 500)
	add("POST", note+"/lease/refresh", "refreshTeamNoteLease", "续期笔记编辑租约", LeaseRefreshRequest{}, TeamNoteDoc{}, 400, 404, 409, 500)
	add("POST", note+"/lease/end", "endTeamNoteLease", "释放笔记编辑租约", LeaseRequest{}, nil, 400, 409, 500)

	const shares = campaign + "/shares"
	const share = shares + "/{shareId}"
	listShares := add("GET", shares, "listCampaignShares", "获取共享内容列表", nil, []SharedEntityRecord{}, 400, 500)
	listShares.Parameters = append(listShares.Parameters, &huma.Param{Name: "view", In: "query", Description: "received 为收到的分享，managed 为管理视图", Schema: &huma.Schema{Type: "string", Enum: []any{"received", "managed"}}})
	add("POST", shares, "createCampaignShare", "向所选成员分享资料", CampaignShareCreateRequest{}, []SharedEntityRecord{}, 400, 500)
	add("DELETE", share, "deleteCampaignShare", "撤销资料分享", nil, nil, 400, 500)
	add("POST", share+"/lease/start", "startCampaignShareLease", "申请共享资料编辑租约", nil, SharedEntityRecord{}, 400, 404, 409, 500)
	add("POST", share+"/lease/refresh", "refreshCampaignShareLease", "续期共享资料编辑租约", LeaseRequest{}, SharedEntityRecord{}, 400, 404, 409, 500)
	add("POST", share+"/lease/end", "endCampaignShareLease", "释放共享资料编辑租约", LeaseRequest{}, nil, 400, 409, 500)
	add("PUT", share+"/content", "updateCampaignShareContent", "修改共享资料", CampaignShareContentRequest{}, SharedEntityRecord{}, 400, 404, 409, 500)
	add("GET", campaign+"/versions", "listCampaignVersions", "读取协作历史版本", nil, []VersionRecord{}, 400, 500)
	add("POST", campaign+"/versions/{versionId}/restore-copy", "restoreCampaignVersionCopy", "从历史版本恢复副本", nil, RestoreCopyResult{}, 400, 404, 500)

	const tasks = campaign + "/session-tasks"
	add("GET", tasks, "getSessionTasks", "读取场次任务看板及权限", nil, SessionTaskBoardDoc{}, 400, 500)
	add("PUT", tasks, "updateSessionTasks", "更新场次任务和权限", SessionTaskUpdateRequest{}, SessionTaskBoardDoc{}, 400, 409, 500)
	add("POST", tasks+"/lease/start", "startSessionTaskLease", "申请任务看板编辑租约", nil, SessionTaskBoardDoc{}, 400, 409, 500)
	add("POST", tasks+"/lease/refresh", "refreshSessionTaskLease", "续期任务看板编辑租约", LeaseRefreshRequest{}, SessionTaskBoardDoc{}, 400, 404, 409, 500)
	add("POST", tasks+"/lease/end", "endSessionTaskLease", "释放任务看板编辑租约", LeaseRequest{}, nil, 400, 409, 500)

	const sheets = campaign + "/character-sheets"
	const sheet = sheets + "/{sheetId}"
	add("GET", sheets, "listCharacterSheets", "列出当前用户可见的角色卡", nil, []CharacterSheetSummary{}, 400, 500)
	add("POST", sheets, "createCharacterSheet", "创建角色卡", CharacterSheetCreateRequest{}, CharacterSheetDocument{}, 400, 500)
	add("POST", sheets+"/import-text/preview", "previewCharacterSheetImport", "预览角色卡文本导入", CharacterSheetImportPreviewRequest{}, CharacterSheetImportPreview{}, 400, 500)
	add("GET", sheet, "getCharacterSheet", "获取角色卡详情", nil, CharacterSheetDocument{}, 400, 404, 500)
	add("PUT", sheet, "updateCharacterSheet", "按版本更新角色卡", CharacterSheetUpdateRequest{}, CharacterSheetDocument{}, 400, 404, 409, 500)
	add("DELETE", sheet, "deleteCharacterSheet", "删除角色卡", nil, nil, 400, 404, 500)

	const maps = campaign + "/location-maps"
	const drawing = maps + "/{mapId}/drawing"
	add("GET", maps, "getLocationMaps", "获取当前成员可见的地图点位", nil, LocationMapDocument{}, 400, 500)
	add("PUT", maps, "updateLocationMaps", "按版本更新地图点位", LocationMapUpdateRequest{}, LocationMapDocument{}, 400, 409, 500)
	add("GET", drawing, "getLocationMapDrawing", "读取联机画板", nil, LocationMapDrawingDocument{}, 400, 404, 500)
	add("POST", drawing+"/operations", "applyLocationMapDrawingOperation", "提交地图画板操作", LocationMapDrawingOperation{}, LocationMapDrawingDocument{}, 400, 404, 409, 500)
	add("GET", campaign+"/recycle-bin", "getRecycleBin", "读取回收站", nil, RecycleBinDocument{}, 400, 500)
	add("POST", campaign+"/recycle-bin", "restoreRecycleBinItem", "恢复、删除条目或设置保留时间", RecycleBinRequest{}, RecycleBinDocument{}, 400, 409, 500)

	const attachments = campaign + "/attachments"
	const attachment = attachments + "/{attachmentId}"
	const uploads = attachments + "/uploads/{digest}"
	binary := binaryContent("application/octet-stream")
	add("GET", attachments, "listCampaignAttachments", "获取模组原文列表", nil, []campaignAttachment{}, 400, 500)
	create := add("POST", attachments, "createCampaignAttachment", "上传模组原文", binary, campaignAttachment{}, 400, 413, 415, 500)
	create.Parameters = append(create.Parameters, &huma.Param{Name: "name", In: "query", Required: true, Schema: &huma.Schema{Type: "string"}})
	create.Responses["201"] = &huma.Response{Description: "Created", Content: create.Responses["200"].Content}
	add("GET", attachment, "downloadCampaignAttachment", "下载模组原文", nil, binary, 400, 404, 500)
	add("PATCH", attachment, "renameCampaignAttachment", "重命名模组原文", AttachmentRenameRequest{}, campaignAttachment{}, 400, 404, 500)
	add("DELETE", attachment, "deleteCampaignAttachment", "删除模组原文", nil, nil, 400, 404, 500)
	syncUpload := add("POST", uploads, "syncCampaignAttachmentUpload", "获取断点或完成原文上传", AttachmentUploadRequest{}, AttachmentUploadStatus{}, 400, 409, 413, 415, 500)
	syncUpload.Responses["201"] = &huma.Response{Description: "Created", Content: syncUpload.Responses["200"].Content}
	chunk := add("PUT", uploads, "appendCampaignAttachmentChunk", "上传原文分块", binary, AttachmentUploadStatus{}, 400, 409, 413, 500)
	for _, name := range []string{"offset", "size"} {
		chunk.Parameters = append(chunk.Parameters, &huma.Param{Name: name, In: "query", Required: true, Schema: &huma.Schema{Type: "integer", Format: "int64"}})
	}
	add("DELETE", uploads, "cancelCampaignAttachmentUpload", "取消原文上传", nil, nil, 400, 500)

	const backups = "/api/backups"
	zip := binaryContent("application/zip")
	add("GET", backups+"/documents", "listBackupDocuments", "列出可备份的模组原文", nil, []campaignAttachment{}, 400, 500)
	single := add("GET", backups+"/campaigns/{campaignId}/export", "exportCampaignBackup", "导出单个模组", nil, zip, 400, 404, 500)
	all := add("GET", backups+"/export-all", "exportAllBackup", "导出当前账号的全部模组", nil, zip, 400, 500)
	for _, op := range []*huma.Operation{single, all} {
		op.Parameters = append(op.Parameters,
			&huma.Param{Name: "includeAssets", In: "query", Description: "是否随包导出图片（1 或 0）", Schema: &huma.Schema{Type: "string"}},
			&huma.Param{Name: "documentIds", In: "query", Description: "用逗号分隔的原文 ID", Schema: &huma.Schema{Type: "string"}})
	}
	add("POST", backups+"/export-client", "exportClientBackup", "导出客户端提交的模组", BackupExportRequest{}, zip, 400, 500)
	add("POST", backups+"/preview", "previewBackupImport", "预览备份或备团包", uploadForm(), backupPreviewResponse{}, 400, 500)
	add("POST", backups+"/import", "importBackup", "导入备份或备团包", uploadForm("mode", "targetCampaignId", "previewToken"), BackupImportResult{}, 400, 410, 500)
	add("GET", backups+"/automatic", "getAutomaticBackupStatus", "读取自动备份状态", nil, automaticBackupStatus{}, 500)
	add("PUT", backups+"/automatic/settings", "updateAutomaticBackupSettings", "更新自动备份设置", automaticBackupSettings{}, automaticBackupStatus{}, 400, 500)
	add("POST", backups+"/automatic/run", "runAutomaticBackupNow", "立即执行自动备份", nil, automaticBackupFile{}, 409, 500)

	const prep = "/api/prep-packages/campaigns/{campaignId}"
	add("GET", prep+"/catalog", "getPrepPackageCatalog", "读取备团包可选资料", nil, PrepPackageCatalog{}, 400, 500)
	add("POST", prep+"/export", "exportPrepPackage", "导出选定的备团资料", prepSelectionRequest{}, zip, 400, 500)

	const resources = "/api/resources"
	add("GET", resources+"/list", "listResources", "列出资源和分类", nil, ResourceList{}, 500)
	add("POST", resources+"/folders", "createResourceFolder", "创建资源分类", ResourceFolderPath{}, ResourceFolderPath{}, 400, 500)
	add("POST", resources+"/folders/rename", "renameResourceFolder", "重命名资源分类", ResourceFolderRenameRequest{}, ResourceFolderPath{}, 400, 404, 409, 500)
	add("DELETE", resources+"/folders/{filepath}", "deleteResourceFolder", "删除资源分类", nil, nil, 400, 409, 500)
	move := add("POST", resources+"/move", "moveResource", "移动资源", ResourceMoveRequest{}, ResourceMoveResult{}, 400, 500)
	move.Responses["207"] = &huma.Response{Description: "部分资源移动失败", Content: move.Responses["200"].Content}
	batch := add("POST", resources+"/delete-batch", "deleteResourcesBatch", "批量删除资源", ResourceDeleteRequest{}, nil, 400, 500)
	batch.Responses["207"] = &huma.Response{Description: "部分资源删除失败或仍被引用", Content: content(ResourceDeleteFailures{})}
	add("POST", resources+"/upload", "uploadResource", "上传图片资源", uploadForm("folderPath", "pastePrefix"), ResourceInfo{}, 400, 413, 500)
	add("POST", resources+"/rename", "renameResource", "重命名粘贴的图片", ResourceRenameRequest{}, ResourceInfo{}, 400, 404, 409, 500)
	add("GET", resources+"/file/{filepath}", "getResourceFile", "读取图片资源", nil, binaryContent("image/*"), 404)
	add("DELETE", resources+"/file/{filepath}", "deleteResourceFile", "删除图片资源", nil, nil, 400, 409, 500)

	return json.MarshalIndent(doc, "", "  ")
}
