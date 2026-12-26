export type EntityType = 'character' | 'location' | 'organization' | 'event' | 'clue' | 'timeline';

export interface Relation {
  id: string; // Target entity ID
  targetType: EntityType;
  relation: string; // e.g., "Father", "Enemy", "Located In"
}

export interface CustomSubItem {
  id: string;
  title: string;
  content: string;
  collapsed?: boolean;
}

export interface BaseEntity {
  id: string;
  name: string;
  /** Additional phrases that should resolve to this entity in rich text. */
  keywords?: string[];
  titleColor?: string;
  sortOrder?: number;
  details: string;
  tags?: string[];
  customSubItems?: CustomSubItem[];
  sectionSubItems?: Record<string, CustomSubItem[]>;
  sectionVisibility?: Record<string, boolean>;
  sectionLinkEnabled?: Record<string, boolean>;
  sectionTitles?: Record<string, string>;
  customSections?: string[];
  sectionOrder?: string[];
  relatedImages: string[];
  createdAt: number;
  updatedAt: number;
}

export interface Character extends BaseEntity {
  identity: string;
  appearance: string;
  desireOrGoal: string;
  attributes: string; // Text based attributes
  relations: Relation[];
}

export interface EntityTemplate {
  id: string;
  name: string;
  entityType: GraphEntityType;
  structure: Pick<BaseEntity, 'customSubItems' | 'sectionSubItems' | 'sectionTitles' | 'sectionOrder' | 'sectionVisibility' | 'sectionLinkEnabled' | 'customSections'>;
}

export interface Location extends BaseEntity {
  environment: string;
  relations: Relation[];
}

export interface Organization extends BaseEntity {
  notes: string;
  relations: Relation[];
}

export interface Event extends BaseEntity {
  time: string;
  relations: Relation[];
}

export type ClueRevealStatus = 'untracked' | 'investigating' | 'revealed';

export interface ClueRevealLogItem {
  id: string;
  target: string;
  note?: string;
  revealedAt: number;
}

export interface Clue extends BaseEntity {
  type: string; // e.g., "Letter", "Rumor"
  relations: Relation[];
  revealStatus?: ClueRevealStatus;
  revealTarget?: string;
  revealLogs?: ClueRevealLogItem[];
}

export interface TimelineEvent {
  id: string;
  title?: string;
  priority: number;
  time: string;
  content: string;
  relations: Relation[];
  relatedImages: string[];
  isRevealed: boolean;
  workbenchY?: number;
}

export interface Timeline extends BaseEntity {
  timelineEvents: TimelineEvent[];
  workbenchVisible?: boolean;
  workbenchLaneOrder?: number;
}

export type GraphEntityType =
  | 'characters'
  | 'monsters'
  | 'locations'
  | 'organizations'
  | 'events'
  | 'clues'
  | 'timelines';

export type ShareScope = 'entity' | 'section' | 'subItem';

export interface SharedEntitySnapshot {
  entityName: string;
  entityType: GraphEntityType;
  scope: ShareScope;
  sectionKey?: string;
  sectionTitle?: string;
  subItemId?: string;
  subItemTitle?: string;
  details?: string;
  sectionItems?: CustomSubItem[];
  subItem?: CustomSubItem | null;
  timelineEvents?: TimelineEvent[];
  allSections?: Array<{
    key: string;
    title: string;
    items: CustomSubItem[];
  }>;
}

export interface SharedEntityRecord {
  id: string;
  campaignId: string;
  entityType: GraphEntityType;
  entityId: string;
  entityName: string;
  scope: ShareScope;
  scopeId?: string;
  permission: SharedPermission;
  sourceOwnerUserId: string;
  sourceOwnerUsername: string;
  targetUserId: string;
  targetUsername: string;
  sharedByUserId: string;
  sharedByUsername: string;
  createdAt: number;
  updatedAt: number;
  version: number;
  activeLease?: TeamNoteLease | null;
  snapshot: SharedEntitySnapshot;
}

export interface RelationGraphNode {
  id: string;
  entityId: string;
  entityType: GraphEntityType;
  label: string;
  x: number;
  y: number;
  note?: string;
  tokenImageRef?: string;
  tokenImage?: string;
  isTemporary?: boolean;
}

export type RelationEdgeDirection = 'none' | 'forward' | 'backward' | 'bidirectional';

export interface RelationGraphEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  direction: RelationEdgeDirection;
  lineStyle: 'solid' | 'dashed';
  lineWidth: number;
  label: string;
  labelFontSize: number;
  labelColor: string;
  labelBgColor: string;
  labelBgOpacity: number;
}

export interface RelationGraph {
  id: string;
  name: string;
  nodes: RelationGraphNode[];
  edges: RelationGraphEdge[];
  updatedAt: number;
}

export interface LocationMapPoint {
  id: string;
  kind?: 'location' | 'character' | 'monster';
  locationId?: string;
  characterId?: string;
  monsterId?: string;
  avatarRef?: string;
  tokenStyle?: 'circle' | 'square' | 'token' | 'avatar';
  size?: number;
  name: string;
  introduction: string;
  iconId: number;
  x: number;
  y: number;
  visibleToPlayers: boolean;
  labelColor: string;
  labelStrokeColor: string;
}

export interface LocationMap {
  id: string;
  name: string;
  imageRef: string;
  points: LocationMapPoint[];
  createdAt: number;
  updatedAt: number;
}

export interface LocationMapDocument {
  campaignId: string;
  maps: LocationMap[];
  version: number;
  updatedBy: string;
  updatedByName: string;
  updatedAt: number;
}

export interface LocationMapUpdateRequest {
  maps: LocationMap[];
  expectedVersion: number;
}

export type LocationMapDrawingShapeType = 'freehand' | 'rectangle' | 'ellipse';

export interface LocationMapDrawingPoint {
  x: number;
  y: number;
}

export interface LocationMapDrawingShape {
  id: string;
  type: LocationMapDrawingShapeType;
  points: LocationMapDrawingPoint[];
  strokeColor: string;
  strokeWidth: number;
  authorId: string;
  authorName: string;
  createdAt: number;
}

export interface LocationMapDrawingDocument {
  campaignId: string;
  mapId: string;
  shapes: LocationMapDrawingShape[];
  version: number;
  updatedBy: string;
  updatedByName: string;
  updatedAt: number;
}

export type LocationMapDrawingOperation =
  | {
      operationId: string;
      type: 'add_shape';
      shape: Omit<LocationMapDrawingShape, 'authorId' | 'authorName'>;
    }
  | {
      operationId: string;
      type: 'delete_shape';
      shapeId: string;
    }
  | {
      operationId: string;
      type: 'clear_own' | 'clear_all';
    };

export type MindMapLayoutDirection = 'LR' | 'TB';
export const MIND_MAP_MAX_ENTITY_REFS = 20;

export interface MindMapEntityReference {
  entityType: GraphEntityType;
  entityId: string;
}

export interface MindMapNodePosition {
  x: number;
  y: number;
}

export interface MindMapNode {
  id: string;
  parentId: string | null;
  title: string;
  content: string;
  siblingOrder: number;
  collapsed: boolean;
  color?: string;
  position?: MindMapNodePosition;
  incomingEdgeLabel?: string;
  imageRef?: string;
  entityRefs: MindMapEntityReference[];
  /** V1 compatibility bridge. New data is written to entityRefs. */
  entityRef?: MindMapEntityReference;
  createdAt: number;
  updatedAt: number;
}

export type MindMapDocument = {
  id: string;
  name: string;
  rootNodeId: string;
  nodes: MindMapNode[];
  connections?: MindMapConnection[];
  layoutDirection: MindMapLayoutDirection;
  createdAt: number;
  updatedAt: number;
};

export interface MindMapConnection {
  id: string;
  sourceId: string;
  targetId: string;
  label?: string;
}

export interface MindMapHistoryState {
  past: MindMapDocument[];
  future: MindMapDocument[];
}

export interface MindMapHistoryDocument {
  campaignId: string;
  histories: Record<string, MindMapHistoryState>;
  updatedAt: number;
  version: number;
}

export type SessionTaskStatus = 'todo' | 'in_progress' | 'done';

export interface SessionTask {
  id: string;
  title: string;
  description: string;
  status: SessionTaskStatus;
  tags: string[];
  assignee?: string; // legacy field, kept for compatibility when loading old data
  createdAt: number;
  updatedAt: number;
}

export interface SessionTaskBoardDocument {
  campaignId: string;
  tasks: SessionTask[];
  updatedBy: string;
  updatedByName: string;
  updatedAt: number;
  version: number;
  plCanView?: boolean;
  plCanEdit?: boolean;
  activeLease?: TeamNoteLease | null;
}

export type GameSessionStatus = 'preparing' | 'active' | 'completed';
export type GameSessionGoalStatus = 'pending' | 'progressed' | 'completed' | 'dropped';
export type GameSessionAgendaStatus = 'pending' | 'active' | 'completed' | 'skipped' | 'deferred';

export interface GameSessionGoal {
  id: string;
  title: string;
  status: GameSessionGoalStatus;
}

export interface GameSessionAgendaItem {
  id: string;
  title: string;
  notes: string;
  status: GameSessionAgendaStatus;
  plannedMinutes?: number;
}

export type GameSessionResourceType = GraphEntityType | 'locationMaps' | 'mindMaps' | 'relationGraphs' | 'characterSheets' | 'documents';

export interface GameSessionResourceRef {
  entityType: GameSessionResourceType;
  page?: number;
  format?: 'pdf' | 'docx';
  entityId: string;
  usage: string;
  pinned: boolean;
}

export interface GameSession {
  id: string;
  title: string;
  sessionNumber: number;
  scheduledAt: string;
  inWorldDate: string;
  status: GameSessionStatus;
  summary: string;
  goals: GameSessionGoal[];
  agenda: GameSessionAgendaItem[];
  resourceRefs: GameSessionResourceRef[];
  taskIds: string[];
  participantUserIds: string[];
  liveNotes: string;
  unresolvedItems: string;
  gmSummary: string;
  playerRecap: string;
  playerRecapPublishedAt?: number;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  completedAt?: number;
  pausedMs?: number;
}

export interface CampaignData {
  id?: string; // Add optional ID for multi-campaign support
  meta: {
    formatVersion: string;
    schemaVersion?: number;
    projectName: string;
    entityTemplates?: EntityTemplate[];
    lastModified: number;
    description?: string; // Brief description
  };
  notes?: string; // Global campaign notes/overview
  characters: Character[];
  locations: Location[];
  organizations: Organization[];
  events: Event[];
  clues: Clue[];
  timelines: Timeline[];
  monsters: Monster[];
  sessionTasks: SessionTask[];
  gameSessions: GameSession[];
  relationGraphs?: RelationGraph[];
  mindMaps?: MindMapDocument[];
}

export interface Monster extends BaseEntity {
  type: string; // e.g., "Undead", "Beast"
  stats: string; // HP, AC, Attacks, etc.
  abilities: string; // Special abilities
  drops: string; // Loot
  relations: Relation[];
}

export type Entity = Character | Location | Organization | Event | Clue | Timeline | Monster;

// New Types for Multi-User & Multi-Campaign
export interface UserProfile {
  id: string;
  username: string;
  role: 'GM'; // Simplified to only GM
  lastActive: number;
  passwordConfigured?: boolean;
  canManageBackups?: boolean;
}

export type CampaignVisibility = 'public' | 'private';
export type CampaignMemberRole = 'GM' | 'ASSISTANT_GM' | 'PL';
export type SharedPermission = 'read' | 'edit';

export interface CampaignSummary {
  id: string;
  name: string;
  description: string;
  lastModified: number;
  ownerId: string; // GM User ID
  visibility?: CampaignVisibility;
  schemaVersion?: number;
}

export interface CampaignMember {
  userId: string;
  username: string;
  role: CampaignMemberRole;
  joinedAt: number;
  lastActiveAt: number;
}

export interface CampaignConfig {
  campaignId: string;
  name?: string;
  description?: string;
  lastModified?: number;
  visibility: CampaignVisibility;
  joinPasswordConfigured?: boolean;
  ownerUserId: string;
  schemaVersion: number;
  members: CampaignMember[];
  createdAt: number;
  updatedAt: number;
}

export interface PublicCampaignSummary {
  id: string;
  name: string;
  description: string;
  lastModified: number;
  ownerId: string;
  ownerUsername: string;
  visibility: CampaignVisibility;
  hasJoinPassword?: boolean;
  memberCount: number;
  onlineMemberCount: number;
}

export interface TeamNoteLease {
  userId: string;
  username: string;
  role: CampaignMemberRole;
  startedAt: number;
  expiresAt?: number | null;
}

export interface TeamNoteDocument {
  id: string;
  campaignId: string;
  title: string;
  content: string;
  createdBy: string;
  createdByName: string;
  updatedBy: string;
  updatedByName: string;
  createdAt: number;
  updatedAt: number;
  version: number;
  sortOrder: number;
  sortLocked: boolean;
  activeLease?: TeamNoteLease | null;
}

export type CampaignTheme = 'default' | 'scroll' | 'archive' | 'nature' | 'custom';
