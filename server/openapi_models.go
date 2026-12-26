package main

// Gin handlers use anonymous structs for these payloads. Keep named schemas
// here for generated clients and reuse the domain types for stored documents.
type APIError struct {
	Error       string                  `json:"error"`
	Version     int                     `json:"version,omitempty"`
	Bundle      *V2CampaignBundle       `json:"bundle,omitempty"`
	History     *MindMapHistoryDocument `json:"history,omitempty"`
	Sheet       *CharacterSheetDocument `json:"sheet,omitempty"`
	ActiveLease *TeamNoteLease          `json:"activeLease,omitempty"`
	RemoteNote  *TeamNoteDoc            `json:"remoteNote,omitempty"`
	RemoteShare *SharedEntityRecord     `json:"remoteShare,omitempty"`
	RemoteDoc   any                     `json:"remoteDoc,omitempty"`
}

type HealthStatus struct {
	Status string `json:"status" enum:"ok"`
}

type LogoutResponse struct {
	OK bool `json:"ok"`
}

type CampaignConfigUpdateRequest struct {
	Name              string `json:"name,omitempty"`
	Description       string `json:"description,omitempty"`
	LastModified      int64  `json:"lastModified,omitempty"`
	Visibility        string `json:"visibility,omitempty" enum:"public,private"`
	JoinPassword      string `json:"joinPassword,omitempty"`
	ClearJoinPassword bool   `json:"clearJoinPassword,omitempty"`
}

type CampaignMemberRoleRequest struct {
	Role string `json:"role"`
}

type TeamNoteCreateRequest struct {
	Title string `json:"title"`
}

type TeamNoteOrderRequest struct {
	OrderedIDs []string `json:"orderedIds" minItems:"1"`
}

type TeamNoteOrderLockRequest struct {
	Locked bool `json:"locked"`
}

type TeamNoteUpdateRequest struct {
	Title           string `json:"title"`
	Content         string `json:"content"`
	ExpectedVersion int    `json:"expectedVersion,omitempty"`
	LeaseStartedAt  *int64 `json:"leaseStartedAt,omitempty" nullable:"true"`
}

type LeaseRequest struct {
	LeaseStartedAt *int64 `json:"leaseStartedAt,omitempty" nullable:"true"`
}

type LeaseRefreshRequest struct {
	Role           string `json:"role,omitempty"`
	LeaseStartedAt *int64 `json:"leaseStartedAt,omitempty" nullable:"true"`
}

type CampaignShareCreateRequest struct {
	EntityType    string               `json:"entityType"`
	EntityID      string               `json:"entityId"`
	EntityName    string               `json:"entityName"`
	Scope         string               `json:"scope"`
	ScopeID       string               `json:"scopeId,omitempty"`
	Permission    string               `json:"permission" enum:"read,edit"`
	TargetUserIDs []string             `json:"targetUserIds"`
	Snapshot      SharedEntitySnapshot `json:"snapshot"`
}

type CampaignShareContentRequest struct {
	Content         string           `json:"content,omitempty"`
	SectionItems    []map[string]any `json:"sectionItems,omitempty"`
	SubItem         map[string]any   `json:"subItem,omitempty" nullable:"true"`
	Details         string           `json:"details,omitempty"`
	TimelineEvents  []map[string]any `json:"timelineEvents,omitempty"`
	AllSections     []map[string]any `json:"allSections,omitempty"`
	ExpectedVersion int              `json:"expectedVersion,omitempty"`
	LeaseStartedAt  *int64           `json:"leaseStartedAt,omitempty" nullable:"true"`
}

type RestoreCopyResult struct {
	CreatedID string `json:"createdId"`
}

// The write handler supplies missing IDs and timestamps, and folds the legacy
// assignee into tags. The response always contains the normalized SessionTaskItem.
type SessionTaskInput struct {
	ID          string   `json:"id,omitempty"`
	Title       string   `json:"title,omitempty"`
	Description string   `json:"description,omitempty"`
	Status      string   `json:"status,omitempty"`
	Assignee    string   `json:"assignee,omitempty"`
	Tags        []string `json:"tags,omitempty"`
	CreatedAt   int64    `json:"createdAt,omitempty"`
	UpdatedAt   int64    `json:"updatedAt,omitempty"`
}

type SessionTaskUpdateRequest struct {
	Tasks           []SessionTaskInput `json:"tasks"`
	ExpectedVersion int                `json:"expectedVersion,omitempty"`
	LeaseStartedAt  *int64             `json:"leaseStartedAt,omitempty" nullable:"true"`
	PLCanView       bool               `json:"plCanView,omitempty"`
	PLCanEdit       bool               `json:"plCanEdit,omitempty"`
}

type RecycleBinRequest struct {
	Action          string `json:"action" enum:"restore,delete,settings"`
	ItemID          string `json:"itemId,omitempty"`
	RetentionDays   int    `json:"retentionDays,omitempty" minimum:"1" maximum:"3650"`
	ExpectedVersion int    `json:"expectedVersion"`
}

type AttachmentRenameRequest struct {
	Name string `json:"name"`
}

type AttachmentUploadRequest struct {
	Name string `json:"name"`
	Size int64  `json:"size"`
}

type AttachmentUploadStatus struct {
	Offset    int64               `json:"offset"`
	ChunkSize int64               `json:"chunkSize,omitempty"`
	Document  *campaignAttachment `json:"document,omitempty"`
}

type BackupExportRequest struct {
	ExportType    string                 `json:"exportType" enum:"campaign,all"`
	IncludeAssets bool                   `json:"includeAssets,omitempty"`
	Campaigns     []backupCampaignBundle `json:"campaigns"`
}

type ImportedCampaign struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Mode        string `json:"mode"`
	Description string `json:"description,omitempty"`
	SourceName  string `json:"sourceName,omitempty"`
	OriginalID  string `json:"originalId,omitempty"`
}

type SkippedCampaign struct {
	OriginalCampaignID string `json:"originalCampaignId"`
	Name               string `json:"name"`
	Reason             string `json:"reason"`
}

type BackupImportResult struct {
	PackageType        string             `json:"packageType" enum:"backup,selective"`
	ImportedCount      int                `json:"importedCount"`
	AddedCount         int                `json:"addedCount"`
	OverwrittenCount   int                `json:"overwrittenCount"`
	SkippedCount       int                `json:"skippedCount"`
	Campaigns          []ImportedCampaign `json:"campaigns"`
	SkippedCampaigns   []SkippedCampaign  `json:"skippedCampaigns,omitempty"`
	ImportedCounts     map[string]int     `json:"importedCounts,omitempty"`
	ImportedAssetCount int                `json:"importedAssetCount,omitempty"`
	MissingAssetCount  int                `json:"missingAssetCount"`
	MissingAssets      []string           `json:"missingAssets"`
}

type PrepPackageCatalog struct {
	Categories []prepCatalogCategory `json:"categories"`
}

type ResourceFolder struct {
	Path       string `json:"path"`
	Name       string `json:"name"`
	ParentPath string `json:"parentPath"`
	UpdatedAt  int64  `json:"updatedAt"`
}

type ResourceInfo struct {
	Ref         string `json:"ref"`
	URL         string `json:"url"`
	DisplayName string `json:"displayName"`
	RenameToken string `json:"renameToken,omitempty"`
}

type ResourceItem struct {
	ResourceInfo
	Size       int64  `json:"size"`
	UpdatedAt  int64  `json:"updatedAt"`
	ParentPath string `json:"parentPath"`
}

type ResourceList struct {
	Folders []ResourceFolder `json:"folders"`
	Items   []ResourceItem   `json:"items"`
}

type ResourceFolderPath struct {
	Path string `json:"path"`
}

type ResourceFolderRenameRequest struct {
	Path    string `json:"path"`
	NewName string `json:"newName"`
}

type ResourceRenameRequest struct {
	Ref         string `json:"ref"`
	Name        string `json:"name"`
	RenameToken string `json:"renameToken"`
}

type ResourceMoveRequest struct {
	Refs         []string `json:"refs" minItems:"1"`
	TargetFolder string   `json:"targetFolder"`
}

type ResourceMove struct {
	From string `json:"from"`
	To   string `json:"to"`
}

type ResourceMoveResult struct {
	Moved  []ResourceMove `json:"moved"`
	Failed []string       `json:"failed"`
}

type ResourceDeleteRequest struct {
	Refs []string `json:"refs" minItems:"1"`
}

type ResourceDeleteFailures struct {
	Failed  []string `json:"failed"`
	Blocked []string `json:"blocked"`
}
