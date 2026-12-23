package main

import (
	"net/http"

	"github.com/danielgtaylor/huma/v2"
)

type routeDoc struct {
	OperationID    string
	Summary        string
	Description    string
	Tags           []string
	DefaultStatus  int
	NoContent      bool
	BinaryResponse bool
	Hidden         bool

	RequestBodyType        any
	RequestBodyContentType string
	RequestBodyRequired    bool
	RawRequestBody         bool
	BinaryRequestBody      bool
	ResponseType           any
	QueryParameters        []*huma.Param
	MaxBodyBytes           int64
}

type CampaignConfigUpdateRequest struct {
	Name              *string `json:"name,omitempty"`
	Description       *string `json:"description,omitempty"`
	LastModified      *int64  `json:"lastModified,omitempty"`
	Visibility        string  `json:"visibility,omitempty"`
	JoinPassword      *string `json:"joinPassword,omitempty"`
	ClearJoinPassword bool    `json:"clearJoinPassword,omitempty"`
}

func queryParam(name string, required bool) *huma.Param {
	return &huma.Param{Name: name, In: "query", Required: required, Schema: &huma.Schema{Type: "string"}}
}

var humaRouteDocs = map[string]routeDoc{
	// System
	"GET /api/system/health":           {OperationID: "getHealth", Tags: []string{"system"}, ResponseType: map[string]any{}},
	"GET /api/system/migration/status": {OperationID: "getMigrationStatus", Tags: []string{"system"}, ResponseType: MigrationStatusResponse{}},
	"POST /api/system/migration/start": {OperationID: "startMigration", Tags: []string{"system"}, ResponseType: StartMigrationResponse{}},

	// V2 campaigns & bundle
	"GET /api/v2/campaigns":                               {OperationID: "listV2Campaigns", Tags: []string{"campaigns-v2"}, ResponseType: []V2CampaignSummary{}},
	"POST /api/v2/campaigns":                              {OperationID: "createV2Campaign", Tags: []string{"campaigns-v2"}, RequestBodyType: V2CreateCampaignRequest{}, ResponseType: V2CreateCampaignResponse{}},
	"DELETE /api/v2/campaigns/{campaignId}":               {OperationID: "deleteV2Campaign", Tags: []string{"campaigns-v2"}, NoContent: true},
	"GET /api/v2/campaigns/{campaignId}/bundle":           {OperationID: "getV2CampaignBundle", Tags: []string{"campaigns-v2"}, ResponseType: V2CampaignBundleResponse{}},
	"PUT /api/v2/campaigns/{campaignId}/bundle":           {OperationID: "updateV2CampaignBundle", Tags: []string{"campaigns-v2"}, RequestBodyType: V2CampaignBundleUpdateRequest{}, ResponseType: V2CampaignBundleResponse{}},
	"GET /api/v2/campaigns/{campaignId}/mind-map-history": {OperationID: "getMindMapHistory", Tags: []string{"campaigns-v2"}, ResponseType: MindMapHistoryDocument{}},
	"PUT /api/v2/campaigns/{campaignId}/mind-map-history": {OperationID: "updateMindMapHistory", Tags: []string{"campaigns-v2"}, RequestBodyType: MindMapHistoryUpdateRequest{}, ResponseType: MindMapHistoryDocument{}},

	// Campaign config & members
	"GET /api/campaigns/public":                                   {OperationID: "listPublicCampaigns", ResponseType: []PublicCampaignSummary{}},
	"GET /api/campaigns/{campaignId}/config":                      {OperationID: "getCampaignConfig", ResponseType: CampaignConfigDoc{}},
	"PUT /api/campaigns/{campaignId}/config":                      {OperationID: "updateCampaignConfig", RequestBodyType: CampaignConfigUpdateRequest{}, ResponseType: CampaignConfigDoc{}},
	"DELETE /api/campaigns/{campaignId}/members/{memberUserId}":   {OperationID: "removeCampaignMember", ResponseType: CampaignConfigDoc{}},
	"PUT /api/campaigns/{campaignId}/members/{memberUserId}/role": {OperationID: "updateCampaignMemberRole", RequestBodyType: map[string]any{}, ResponseType: CampaignConfigDoc{}},

	// Team notes
	"GET /api/campaigns/{campaignId}/team-notes":                         {OperationID: "listTeamNotes", ResponseType: []TeamNoteDoc{}},
	"POST /api/campaigns/{campaignId}/team-notes":                        {OperationID: "createTeamNote", RequestBodyType: map[string]any{}, ResponseType: TeamNoteDoc{}},
	"PUT /api/campaigns/{campaignId}/team-notes/order":                   {OperationID: "reorderTeamNotes", RequestBodyType: map[string]any{}, ResponseType: map[string]any{}},
	"PUT /api/campaigns/{campaignId}/team-notes/{noteId}/order-lock":     {OperationID: "setTeamNoteOrderLock", RequestBodyType: map[string]any{}, ResponseType: TeamNoteDoc{}},
	"PUT /api/campaigns/{campaignId}/team-notes/{noteId}":                {OperationID: "updateTeamNote", RequestBodyType: map[string]any{}, ResponseType: TeamNoteDoc{}},
	"DELETE /api/campaigns/{campaignId}/team-notes/{noteId}":             {OperationID: "deleteTeamNote", NoContent: true},
	"POST /api/campaigns/{campaignId}/team-notes/{noteId}/lease/start":   {OperationID: "startTeamNoteLease", RequestBodyType: map[string]any{}, ResponseType: TeamNoteDoc{}},
	"POST /api/campaigns/{campaignId}/team-notes/{noteId}/lease/refresh": {OperationID: "refreshTeamNoteLease", RequestBodyType: map[string]any{}, ResponseType: TeamNoteDoc{}},
	"POST /api/campaigns/{campaignId}/team-notes/{noteId}/lease/end":     {OperationID: "endTeamNoteLease", RequestBodyType: map[string]any{}, ResponseType: map[string]any{}},

	// Shares
	"GET /api/campaigns/{campaignId}/shares":                          {OperationID: "listCampaignShares", QueryParameters: []*huma.Param{queryParam("view", false)}, ResponseType: []SharedEntityRecord{}},
	"POST /api/campaigns/{campaignId}/shares":                         {OperationID: "createCampaignShare", RequestBodyType: map[string]any{}, ResponseType: SharedEntityRecord{}},
	"DELETE /api/campaigns/{campaignId}/shares/{shareId}":             {OperationID: "deleteCampaignShare", NoContent: true},
	"POST /api/campaigns/{campaignId}/shares/{shareId}/lease/start":   {OperationID: "startCampaignShareLease", RequestBodyType: map[string]any{}, ResponseType: SharedEntityRecord{}},
	"POST /api/campaigns/{campaignId}/shares/{shareId}/lease/refresh": {OperationID: "refreshCampaignShareLease", RequestBodyType: map[string]any{}, ResponseType: SharedEntityRecord{}},
	"POST /api/campaigns/{campaignId}/shares/{shareId}/lease/end":     {OperationID: "endCampaignShareLease", RequestBodyType: map[string]any{}, ResponseType: map[string]any{}},
	"PUT /api/campaigns/{campaignId}/shares/{shareId}/content":        {OperationID: "updateCampaignShareContent", RequestBodyType: map[string]any{}, ResponseType: SharedEntityRecord{}},

	// Versions
	"GET /api/campaigns/{campaignId}/versions":                           {OperationID: "listCampaignVersions", ResponseType: []VersionRecord{}},
	"POST /api/campaigns/{campaignId}/versions/{versionId}/restore-copy": {OperationID: "restoreCampaignVersionCopy", RequestBodyType: map[string]any{}, ResponseType: map[string]any{}},

	// Session tasks
	"GET /api/campaigns/{campaignId}/session-tasks":                {OperationID: "getSessionTasks", ResponseType: SessionTaskBoardDoc{}},
	"PUT /api/campaigns/{campaignId}/session-tasks":                {OperationID: "updateSessionTasks", RequestBodyType: map[string]any{}, ResponseType: SessionTaskBoardDoc{}},
	"POST /api/campaigns/{campaignId}/session-tasks/lease/start":   {OperationID: "startSessionTaskLease", RequestBodyType: map[string]any{}, ResponseType: SessionTaskBoardDoc{}},
	"POST /api/campaigns/{campaignId}/session-tasks/lease/refresh": {OperationID: "refreshSessionTaskLease", RequestBodyType: map[string]any{}, ResponseType: SessionTaskBoardDoc{}},
	"POST /api/campaigns/{campaignId}/session-tasks/lease/end":     {OperationID: "endSessionTaskLease", RequestBodyType: map[string]any{}, ResponseType: map[string]any{}},

	// Character sheets
	"GET /api/campaigns/{campaignId}/character-sheets":                      {OperationID: "listCharacterSheets", ResponseType: []CharacterSheetSummary{}},
	"POST /api/campaigns/{campaignId}/character-sheets":                     {OperationID: "createCharacterSheet", RequestBodyType: CharacterSheetCreateRequest{}, ResponseType: CharacterSheetDocument{}},
	"POST /api/campaigns/{campaignId}/character-sheets/import-text/preview": {OperationID: "previewCharacterSheetImport", RequestBodyType: CharacterSheetImportPreviewRequest{}, ResponseType: CharacterSheetImportPreview{}},
	"GET /api/campaigns/{campaignId}/character-sheets/{sheetId}":            {OperationID: "getCharacterSheet", ResponseType: CharacterSheetDocument{}},
	"PUT /api/campaigns/{campaignId}/character-sheets/{sheetId}":            {OperationID: "updateCharacterSheet", RequestBodyType: CharacterSheetUpdateRequest{}, ResponseType: CharacterSheetDocument{}},
	"DELETE /api/campaigns/{campaignId}/character-sheets/{sheetId}":         {OperationID: "deleteCharacterSheet", NoContent: true},

	// Location maps & drawings
	"GET /api/campaigns/{campaignId}/location-maps":                             {OperationID: "getLocationMaps", ResponseType: LocationMapDocument{}},
	"PUT /api/campaigns/{campaignId}/location-maps":                             {OperationID: "updateLocationMaps", RequestBodyType: LocationMapUpdateRequest{}, ResponseType: LocationMapDocument{}},
	"GET /api/campaigns/{campaignId}/location-maps/{mapId}/drawing":             {OperationID: "getLocationMapDrawing", ResponseType: LocationMapDrawingDocument{}},
	"POST /api/campaigns/{campaignId}/location-maps/{mapId}/drawing/operations": {OperationID: "applyLocationMapDrawingOperation", RequestBodyType: LocationMapDrawingOperation{}, ResponseType: LocationMapDrawingDocument{}},

	// Recycle bin
	"GET /api/campaigns/{campaignId}/recycle-bin":  {OperationID: "getRecycleBin", ResponseType: map[string]any{}},
	"POST /api/campaigns/{campaignId}/recycle-bin": {OperationID: "restoreRecycleBinItem", RequestBodyType: map[string]any{}, ResponseType: map[string]any{}},

	// Attachments
	"GET /api/campaigns/{campaignId}/attachments":                   {OperationID: "listCampaignAttachments", ResponseType: []map[string]any{}},
	"POST /api/campaigns/{campaignId}/attachments":                  {OperationID: "createCampaignAttachment", RequestBodyType: map[string]any{}, ResponseType: map[string]any{}},
	"GET /api/campaigns/{campaignId}/attachments/{attachmentId}":    {OperationID: "downloadCampaignAttachment", BinaryResponse: true, QueryParameters: []*huma.Param{queryParam("name", false)}},
	"PATCH /api/campaigns/{campaignId}/attachments/{attachmentId}":  {OperationID: "renameCampaignAttachment", RequestBodyType: map[string]any{}, ResponseType: map[string]any{}},
	"DELETE /api/campaigns/{campaignId}/attachments/{attachmentId}": {OperationID: "deleteCampaignAttachment", NoContent: true},
	"POST /api/campaigns/{campaignId}/attachments/uploads/{digest}": {OperationID: "syncCampaignAttachmentUpload", RequestBodyType: map[string]any{}, ResponseType: map[string]any{}},
	"PUT /api/campaigns/{campaignId}/attachments/uploads/{digest}": {
		OperationID: "appendCampaignAttachmentChunk", RawRequestBody: true, RequestBodyContentType: "application/octet-stream",
		QueryParameters: []*huma.Param{queryParam("offset", true), queryParam("size", true)}, ResponseType: map[string]any{}, MaxBodyBytes: 64 << 20,
	},
	"DELETE /api/campaigns/{campaignId}/attachments/uploads/{digest}": {OperationID: "cancelCampaignAttachmentUpload", NoContent: true},

	// Backups
	"GET /api/backups/documents": {OperationID: "listBackupDocuments", ResponseType: map[string]any{}},
	"GET /api/backups/campaigns/{campaignId}/export": {
		OperationID: "exportCampaignBackup", BinaryResponse: true,
		QueryParameters: []*huma.Param{queryParam("documentIds", false), queryParam("includeAssets", false)},
	},
	"GET /api/backups/export-all": {
		OperationID: "exportAllBackup", BinaryResponse: true,
		QueryParameters: []*huma.Param{queryParam("includeAssets", false)},
	},
	"POST /api/backups/export-client":     {OperationID: "exportClientBackup", RequestBodyType: map[string]any{}, ResponseType: map[string]any{}},
	"POST /api/backups/preview":           {OperationID: "previewBackupImport", RawRequestBody: true, RequestBodyContentType: "multipart/form-data", ResponseType: map[string]any{}},
	"POST /api/backups/import":            {OperationID: "importBackup", RawRequestBody: true, RequestBodyContentType: "multipart/form-data", ResponseType: map[string]any{}},
	"GET /api/backups/automatic":          {OperationID: "getAutomaticBackupStatus", ResponseType: map[string]any{}},
	"PUT /api/backups/automatic/settings": {OperationID: "updateAutomaticBackupSettings", RequestBodyType: map[string]any{}, ResponseType: map[string]any{}},
	"POST /api/backups/automatic/run":     {OperationID: "runAutomaticBackupNow", ResponseType: map[string]any{}},

	// Prep packages
	"GET /api/prep-packages/campaigns/{campaignId}/catalog": {OperationID: "getPrepPackageCatalog", ResponseType: map[string]any{}},
	"POST /api/prep-packages/campaigns/{campaignId}/export": {OperationID: "exportPrepPackage", RequestBodyType: map[string]any{}, BinaryResponse: true},

	// Resources
	"GET /api/resources/list":                  {OperationID: "listResources", ResponseType: map[string]any{}},
	"POST /api/resources/folders":              {OperationID: "createResourceFolder", RequestBodyType: map[string]any{}, ResponseType: map[string]any{}},
	"POST /api/resources/folders/rename":       {OperationID: "renameResourceFolder", RequestBodyType: map[string]any{}, ResponseType: map[string]any{}},
	"DELETE /api/resources/folders/{filepath}": {OperationID: "deleteResourceFolder", NoContent: true},
	"POST /api/resources/move":                 {OperationID: "moveResource", RequestBodyType: map[string]any{}, ResponseType: map[string]any{}},
	"POST /api/resources/delete-batch":         {OperationID: "deleteResourcesBatch", RequestBodyType: map[string]any{}, ResponseType: map[string]any{}},
	"POST /api/resources/upload":               {OperationID: "uploadResource", RawRequestBody: true, RequestBodyContentType: "multipart/form-data", ResponseType: map[string]any{}, MaxBodyBytes: 64 << 20},
	"POST /api/resources/rename":               {OperationID: "renameResource", RequestBodyType: map[string]any{}, ResponseType: map[string]any{}},
	"GET /api/resources/file/{filepath}":       {OperationID: "getResourceFile", BinaryResponse: true},

	// Auth
	"GET /api/auth/status":         {OperationID: "getAuthStatus", Tags: []string{"auth"}, ResponseType: AuthStatusResponse{}},
	"GET /api/auth/me":             {OperationID: "getAuthMe", Tags: []string{"auth"}, ResponseType: AuthUser{}},
	"POST /api/auth/login":         {OperationID: "login", Tags: []string{"auth"}, RequestBodyType: AuthLoginRequest{}, ResponseType: AuthUser{}},
	"POST /api/auth/register":      {OperationID: "register", Tags: []string{"auth"}, RequestBodyType: AuthRegisterRequest{}, ResponseType: AuthUser{}},
	"POST /api/auth/logout":        {OperationID: "logout", Tags: []string{"auth"}, ResponseType: map[string]any{}},
	"PUT /api/auth/password":       {OperationID: "updateAuthPassword", Tags: []string{"auth"}, RequestBodyType: AuthPasswordRequest{}, ResponseType: AuthUser{}},
	"POST /api/auth/import-legacy": {OperationID: "importLegacyUsers", Tags: []string{"auth"}, RequestBodyType: AuthLegacyImportRequest{}, ResponseType: AuthLegacyImportResponse{}},

	// Legacy KV storage (removed in a later migration release)
	"GET /api/storage/health":   {OperationID: "storageHealth", ResponseType: map[string]any{}, Hidden: true},
	"GET /api/storage/all":      {OperationID: "getStorageAll", QueryParameters: []*huma.Param{queryParam("prefix", true)}, ResponseType: map[string]any{}, Hidden: true},
	"GET /api/storage/{key}":    {OperationID: "getStorageItem", ResponseType: map[string]any{}, Hidden: true},
	"PUT /api/storage/{key}":    {OperationID: "putStorageItem", RequestBodyType: map[string]any{}, ResponseType: map[string]any{}, Hidden: true},
	"DELETE /api/storage/{key}": {OperationID: "deleteStorageItem", NoContent: true, Hidden: true},
	"GET /api/storage/meta":     {OperationID: "getStorageMeta", QueryParameters: []*huma.Param{queryParam("prefix", true)}, ResponseType: map[string]any{}, Hidden: true},
}

func (d routeDoc) effectiveRequestBodyType() any {
	if d.RequestBodyType != nil {
		return d.RequestBodyType
	}
	return map[string]any{}
}

func (d routeDoc) wantsGenericJSONBody(method string) bool {
	if d.RequestBodyType != nil || d.RawRequestBody || d.NoContent || d.BinaryResponse {
		return d.RequestBodyType != nil
	}
	return method == http.MethodPost || method == http.MethodPut || method == http.MethodPatch
}
