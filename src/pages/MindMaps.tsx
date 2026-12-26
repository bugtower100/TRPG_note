import { queryKeys } from '../query/queryKeys';
import { useSearchParams } from 'react-router-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BrainCircuit,
  Focus,
  ImagePlus,
  Keyboard,
  Network,
  Link2,
  Pencil,
  Plus,
  Redo2,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import ConfirmDialog from '../components/common/ConfirmDialog';
import { buildRichKeywordData } from '../components/common/richTextReference';
import type { TooltipTargetPayload } from '../components/common/richTextReference';
import {
  useCampaignData,
  useCampaignSession,
  useCampaignTabs,
} from '../context/CampaignContext';
import MindMapCanvas from '../features/mind-maps/components/MindMapCanvas';
import RelationGraphResourcePickerModal from '../features/relation-graphs/components/RelationGraphResourcePickerModal';
import MindMapEdgeDetailsPanel from '../features/mind-maps/components/MindMapEdgeDetailsPanel';
import MindMapNodeDetailsPanel from '../features/mind-maps/components/MindMapNodeDetailsPanel';
import { useMindMapHistory } from '../features/mind-maps/hooks/useMindMapHistory';
import {
  findMindMapNavigationTarget,
  type MindMapNavigationKey,
} from '../features/mind-maps/utils/mindMapKeyboardNavigation';
import { calculateAutomaticMindMapPositions } from '../features/mind-maps/utils/layoutMindMap';
import { useCampaignMemberRole } from '../hooks/useCampaignMemberRole';
import { mindMapService } from '../services/mindMapService';
import { resourceService, RESOURCE_ROOT_PATH } from '../services/resourceService';
import type { MindMapSiblingDirection } from '../services/mindMapService';
import type {
  MindMapDocument,
  MindMapEntityReference,
  MindMapLayoutDirection,
} from '../types';

const isInteractiveKeyboardTarget = (target: EventTarget | null) => (
  target instanceof Element
  && Boolean(target.closest(
    'input, textarea, select, button, a, [contenteditable="true"], [role="textbox"], [role="dialog"]'
  ))
);

const MindMapWorkspace = () => {
  const { campaignData, setCampaignData } = useCampaignData();
  const { currentCampaignId, user } = useCampaignSession();
  const { openInTab } = useCampaignTabs();
  const [params] = useSearchParams();
  const requestedId = params.get('mapId');
  const [activeMindMapId, setActiveMindMapId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [connectingNodeId, setConnectingNodeId] = useState<string | null>(null);
  const [resourcePickerOpen, setResourcePickerOpen] = useState(false);
  const [resourceKeyword, setResourceKeyword] = useState('');
  const [resourceSelectedFolderPath, setResourceSelectedFolderPath] = useState(RESOURCE_ROOT_PATH);
  const [resourceExpandedFolders, setResourceExpandedFolders] = useState<string[]>([RESOURCE_ROOT_PATH]);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageError, setImageError] = useState('');
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const queryClient = useQueryClient();
  const resourceQuery = useQuery({
    queryKey: queryKeys.resources,
    queryFn: () => resourceService.list(),
    enabled: resourcePickerOpen,
    staleTime: 30_000,
  });
  const [deletingNodeId, setDeletingNodeId] = useState<string | null>(null);
  const [pendingLayoutDirection, setPendingLayoutDirection] =
    useState<MindMapLayoutDirection | null>(null);
  const [fitRequest, setFitRequest] = useState(0);
  const keywordSource = useMemo(
    () => ({
      characters: campaignData.characters,
      clues: campaignData.clues,
      events: campaignData.events,
      locations: campaignData.locations,
      monsters: campaignData.monsters,
      organizations: campaignData.organizations,
      timelines: campaignData.timelines,
    }),
    [
      campaignData.characters,
      campaignData.clues,
      campaignData.events,
      campaignData.locations,
      campaignData.monsters,
      campaignData.organizations,
      campaignData.timelines,
    ]
  );
  const mindMaps = useMemo(
    () => mindMapService.list(campaignData),
    [campaignData]
  );
  const keywordData = useMemo(
    () => buildRichKeywordData(keywordSource),
    [keywordSource]
  );
  const activeMindMap = useMemo(
    () => mindMaps.find((mindMap) => mindMap.id === activeMindMapId) || null,
    [activeMindMapId, mindMaps]
  );
  const selectedNode = useMemo(
    () => activeMindMap?.nodes.find((node) => node.id === selectedNodeId) || null,
    [activeMindMap, selectedNodeId]
  );
  const selectedEdgeNode = useMemo(
    () => activeMindMap?.nodes.find(
      (node) => selectedEdgeId === `mind-map-edge:${node.parentId}:${node.id}` && Boolean(node.parentId)
    ) || null,
    [activeMindMap, selectedEdgeId]
  );
  const selectedConnection = useMemo(
    () => activeMindMap?.connections?.find((edge) => selectedEdgeId === `mind-map-connection:${edge.id}`) || null,
    [activeMindMap, selectedEdgeId]
  );
  const selectedEdgeParent = useMemo(
    () => activeMindMap?.nodes.find(
      (node) => node.id === selectedEdgeNode?.parentId
    ) || null,
    [activeMindMap, selectedEdgeNode]
  );
  const selectedBranchNodeCount = useMemo(
    () => (
      activeMindMap && selectedNode
        ? mindMapService.branchNodeIds(activeMindMap, selectedNode.id).size
        : 0
    ),
    [activeMindMap, selectedNode]
  );
  const selectedDirectChildCount = useMemo(
    () => (
      activeMindMap && selectedNode
        ? activeMindMap.nodes.filter((node) => node.parentId === selectedNode.id).length
        : 0
    ),
    [activeMindMap, selectedNode]
  );
  const deletingNode = useMemo(
    () => activeMindMap?.nodes.find((node) => node.id === deletingNodeId) || null,
    [activeMindMap, deletingNodeId]
  );
  const deletingBranchNodeCount = useMemo(
    () => (
      activeMindMap && deletingNode
        ? mindMapService.branchNodeIds(activeMindMap, deletingNode.id).size
        : 0
    ),
    [activeMindMap, deletingNode]
  );

  useEffect(() => {
    if (mindMaps.length === 0) {
      setActiveMindMapId(null);
      return;
    }
    if (!activeMindMapId || !mindMaps.some((mindMap) => mindMap.id === activeMindMapId)) {
      setActiveMindMapId(mindMaps.find(item => item.id === requestedId)?.id ?? mindMaps[0].id);
    }
  }, [activeMindMapId, mindMaps, requestedId]);

  useEffect(() => {
    if (selectedNodeId && !selectedNode) {
      setSelectedNodeId(null);
    }
  }, [selectedNode, selectedNodeId]);

  useEffect(() => {
    if (selectedEdgeId && !selectedConnection && (!selectedEdgeNode || !selectedEdgeParent)) {
      setSelectedEdgeId(null);
    }
  }, [selectedConnection, selectedEdgeNode, selectedEdgeId, selectedEdgeParent]);

  const persistMindMap = useCallback((nextMindMap: MindMapDocument) => {
    setCampaignData((current) => mindMapService.update(current, nextMindMap));
  }, [setCampaignData]);
  const {
    canUndo,
    canRedo,
    syncStatus: historySyncStatus,
    commitMindMap,
    undo,
    redo,
    discardHistory,
  } = useMindMapHistory({
    activeMindMap,
    campaignId: currentCampaignId,
    user,
    persistMindMap,
  });

  const selectMindMap = useCallback((mindMapId: string | null) => {
    setActiveMindMapId(mindMapId);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setConnectingNodeId(null);
    setDeletingNodeId(null);
  }, []);

  const createMindMap = useCallback(() => {
    const name = window.prompt('请输入思维导图/白板名称', '新思维导图/白板');
    if (name === null) return;
    const created = mindMapService.create(name);
    setCampaignData((current) => ({
      ...current,
      mindMaps: [...mindMapService.list(current), created],
    }));
    selectMindMap(created.id);
  }, [selectMindMap, setCampaignData]);

  const renameMindMap = useCallback(() => {
    if (!activeMindMap) return;
    const name = window.prompt('请输入新的思维导图/白板名称', activeMindMap.name);
    if (name === null) return;
    const normalizedName = name.trim() || '未命名思维导图/白板';
    if (normalizedName === activeMindMap.name) return;
    commitMindMap({
      ...activeMindMap,
      name: normalizedName,
    });
  }, [activeMindMap, commitMindMap]);

  const deleteMindMap = useCallback(() => {
    if (!activeMindMap) return;
    if (!window.confirm(`确定删除思维导图/白板“${activeMindMap.name}”吗？`)) return;
    const currentIndex = mindMaps.findIndex((mindMap) => mindMap.id === activeMindMap.id);
    const remaining = mindMaps.filter((mindMap) => mindMap.id !== activeMindMap.id);
    const nextActive = remaining[Math.min(currentIndex, remaining.length - 1)] || null;
    setCampaignData((current) => mindMapService.remove(current, activeMindMap.id));
    discardHistory(activeMindMap.id);
    selectMindMap(nextActive?.id || null);
  }, [activeMindMap, discardHistory, mindMaps, selectMindMap, setCampaignData]);

  const applyAutomaticLayout = useCallback((layoutDirection: MindMapLayoutDirection) => {
    if (!activeMindMap) return;
    const layoutTarget = { ...activeMindMap, layoutDirection };
    const positions = calculateAutomaticMindMapPositions(layoutTarget);
    const timestamp = Date.now();
    commitMindMap({
      ...layoutTarget,
      nodes: layoutTarget.nodes.map((node) => ({
        ...node,
        position: positions.get(node.id) || node.position,
        updatedAt: timestamp,
      })),
      updatedAt: timestamp,
    });
    setPendingLayoutDirection(null);
    setFitRequest((current) => current + 1);
  }, [activeMindMap, commitMindMap]);

  const requestAutomaticLayout = useCallback((layoutDirection: MindMapLayoutDirection) => {
    if (!activeMindMap) return;
    if (activeMindMap.nodes.some((node) => node.position)) {
      setPendingLayoutDirection(layoutDirection);
      return;
    }
    applyAutomaticLayout(layoutDirection);
  }, [activeMindMap, applyAutomaticLayout]);

  const saveNodePosition = useCallback((
    nodeId: string,
    position: { x: number; y: number }
  ) => {
    if (!activeMindMap) return;
    commitMindMap(mindMapService.setNodePosition(activeMindMap, nodeId, position));
  }, [activeMindMap, commitMindMap]);

  const selectEdge = useCallback((edgeId: string) => {
    setSelectedNodeId(null);
    setConnectingNodeId(null);
    setSelectedEdgeId(edgeId);
  }, []);

  const saveEdgeLabel = useCallback((label: string) => {
    if (!activeMindMap) return;
    if (selectedConnection) commitMindMap(mindMapService.updateConnection(activeMindMap, selectedConnection.id, label));
    else if (selectedEdgeNode) commitMindMap(mindMapService.setIncomingEdgeLabel(activeMindMap, selectedEdgeNode.id, label));
    setSelectedEdgeId(null);
  }, [activeMindMap, commitMindMap, selectedConnection, selectedEdgeNode]);

  const removeSelectedConnection = useCallback(() => {
    if (!activeMindMap || !selectedConnection) return;
    commitMindMap(mindMapService.removeConnection(activeMindMap, selectedConnection.id));
    setSelectedEdgeId(null);
  }, [activeMindMap, commitMindMap, selectedConnection]);

  const createRootNode = useCallback(() => {
    if (!activeMindMap) return;
    const title = window.prompt('请输入中心主题名称', activeMindMap.name || '中心主题');
    if (title === null) return;
    const nextMindMap = mindMapService.createRoot(activeMindMap, title);
    if (!nextMindMap) return;
    commitMindMap(nextMindMap);
    setSelectedNodeId(nextMindMap.rootNodeId);
  }, [activeMindMap, commitMindMap]);

  const addChildNode = useCallback((parentId: string) => {
    if (!activeMindMap) return;
    const title = window.prompt('请输入子节点名称', '新节点');
    if (title === null) return;
    const result = mindMapService.addChild(activeMindMap, parentId, title);
    if (!result) return;
    commitMindMap(result.mindMap);
    setSelectedNodeId(result.node.id);
  }, [activeMindMap, commitMindMap]);

  const addSiblingNode = useCallback((siblingId: string) => {
    if (!activeMindMap) return;
    const title = window.prompt('请输入同级节点名称', '新节点');
    if (title === null) return;
    const result = mindMapService.addSibling(activeMindMap, siblingId, title);
    if (!result) return;
    commitMindMap(result.mindMap);
    setSelectedNodeId(result.node.id);
  }, [activeMindMap, commitMindMap]);

  const addStandaloneNode = useCallback((title: string, imageRef?: string) => {
    if (!activeMindMap) return;
    const positions = calculateAutomaticMindMapPositions(activeMindMap);
    const placed = activeMindMap.nodes.map((node) => node.position || positions.get(node.id))
      .filter((position): position is { x: number; y: number } => Boolean(position));
    const position = {
      x: Math.max(0, ...placed.map((item) => item.x)) + 300,
      y: placed.length ? Math.min(...placed.map((item) => item.y)) : 0,
    };
    const result = mindMapService.addStandalone(activeMindMap, title, position, imageRef);
    commitMindMap(result.mindMap);
    setSelectedEdgeId(null);
    setSelectedNodeId(result.node.id);
  }, [activeMindMap, commitMindMap]);

  const addTextNode = useCallback(() => {
    const title = window.prompt('请输入独立节点名称', '新节点');
    if (title !== null) addStandaloneNode(title);
  }, [addStandaloneNode]);

  const addImageNode = useCallback((ref: string, title: string) => {
    addStandaloneNode(title, ref);
    setResourcePickerOpen(false);
    setImageError('');
  }, [addStandaloneNode]);

  const uploadImage = useCallback(async (file?: File) => {
    if (!file || uploadingImage) return;
    setUploadingImage(true);
    setImageError('');
    try {
      const uploaded = await resourceService.upload(file, RESOURCE_ROOT_PATH);
      void queryClient.invalidateQueries({ queryKey: queryKeys.resources });
      addImageNode(uploaded.ref, file.name.replace(/\.[^.]+$/, ''));
    } catch (error) {
      setImageError(error instanceof Error ? error.message : '图片上传失败');
    } finally {
      setUploadingImage(false);
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
  }, [addImageNode, queryClient, uploadingImage]);

  const connectNodes = useCallback((sourceId: string, targetId: string) => {
    if (!activeMindMap) return;
    commitMindMap(mindMapService.addConnection(activeMindMap, sourceId, targetId));
    setConnectingNodeId(null);
    setSelectedNodeId(null);
  }, [activeMindMap, commitMindMap]);

  const saveNode = useCallback((
    nodeId: string,
    title: string,
    content: string,
    entityRefs: MindMapEntityReference[]
  ) => {
    if (!activeMindMap) return;
    commitMindMap(mindMapService.updateNode(
      activeMindMap,
      nodeId,
      { title, content, entityRefs }
    ));
  }, [activeMindMap, commitMindMap]);

  const openKeywordTarget = useCallback((target: TooltipTargetPayload) => {
    openInTab(
      target.entityType,
      target.entityId,
      target.title,
      target.targetSectionTitleLower,
      target.targetSubItemId
    );
  }, [openInTab]);

  const moveSiblingNode = useCallback((
    nodeId: string,
    direction: MindMapSiblingDirection
  ) => {
    if (!activeMindMap) return;
    commitMindMap(mindMapService.moveSibling(activeMindMap, nodeId, direction));
  }, [activeMindMap, commitMindMap]);

  const toggleNodeCollapse = useCallback((nodeId: string) => {
    if (!activeMindMap) return;
    commitMindMap(mindMapService.toggleCollapsed(activeMindMap, nodeId));
  }, [activeMindMap, commitMindMap]);

  const confirmDeleteNode = useCallback(() => {
    if (!activeMindMap || !deletingNode) return;
    const parentId = deletingNode.parentId;
    const nextMindMap = mindMapService.removeBranch(activeMindMap, deletingNode.id);
    setDeletingNodeId(null);
    if (!nextMindMap) return;
    commitMindMap(nextMindMap);
    setSelectedNodeId(parentId);
  }, [activeMindMap, commitMindMap, deletingNode]);

  const undoMindMap = useCallback(() => {
    setDeletingNodeId(null);
    undo();
  }, [undo]);

  const redoMindMap = useCallback(() => {
    setDeletingNodeId(null);
    redo();
  }, [redo]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        !activeMindMap
        || deletingNodeId
        || event.defaultPrevented
        || event.isComposing
        || isInteractiveKeyboardTarget(event.target)
        || document.querySelector('[data-mind-map-editor-active="true"]')
      ) {
        return;
      }

      const key = event.key.toLowerCase();
      const withCommand = event.ctrlKey || event.metaKey;
      if (withCommand && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) {
          redoMindMap();
        } else {
          undoMindMap();
        }
        return;
      }
      if (withCommand && key === 'y') {
        event.preventDefault();
        redoMindMap();
        return;
      }
      if (key === 'escape') {
        if (!selectedNodeId && !connectingNodeId && !selectedEdgeId) return;
        event.preventDefault();
        setSelectedNodeId(null);
        setConnectingNodeId(null);
        setSelectedEdgeId(null);
        return;
      }
      if (!selectedNode) return;

      if (key === 'tab' && !withCommand && !event.altKey) {
        event.preventDefault();
        addChildNode(selectedNode.id);
        return;
      }
      if (key === 'enter' && !withCommand && !event.altKey && !event.shiftKey) {
        if (!selectedNode.parentId) return;
        event.preventDefault();
        addSiblingNode(selectedNode.id);
        return;
      }
      if (key === 'delete' && selectedNode.id !== activeMindMap.rootNodeId) {
        event.preventDefault();
        setDeletingNodeId(selectedNode.id);
        return;
      }
      if (withCommand && (key === 'arrowup' || key === 'arrowdown')) {
        event.preventDefault();
        moveSiblingNode(selectedNode.id, key === 'arrowup' ? 'up' : 'down');
        return;
      }
      if (
        !withCommand
        && !event.altKey
        && ['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)
      ) {
        const targetNodeId = findMindMapNavigationTarget(
          activeMindMap,
          selectedNode.id,
          key as MindMapNavigationKey
        );
        if (!targetNodeId) return;
        event.preventDefault();
        setSelectedNodeId(targetNodeId);
        return;
      }
      if (key === ' ' && !withCommand && !event.altKey) {
        event.preventDefault();
        toggleNodeCollapse(selectedNode.id);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeMindMap,
    addChildNode,
    addSiblingNode,
    connectingNodeId,
    deletingNodeId,
    moveSiblingNode,
    redoMindMap,
    selectedNode,
    selectedNodeId,
    selectedEdgeId,
    toggleNodeCollapse,
    undoMindMap,
  ]);

  return (
    <div className="mind-map-workspace canvas-workspace flex min-h-[70vh] flex-col gap-3">
      <div className="flex shrink-0 flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold md:text-2xl">
            <BrainCircuit size={26} aria-hidden="true" />
            思维导图/白板
          </h2>
          <p className="mt-1 text-xs theme-text-secondary">
            方向键：节点导航；Tab：子节点；Enter：同级；Delete：删除；Ctrl/Cmd + ↑/↓：排序；Space：折叠；Esc：取消选择
          </p>
        </div>

        <div className="mind-map-document-actions flex flex-wrap items-center gap-2">
          <select
            value={activeMindMapId || ''}
            onChange={(event) => selectMindMap(event.target.value || null)}
            disabled={mindMaps.length === 0}
            aria-label="选择思维导图/白板"
            className="min-w-44 rounded border border-theme bg-theme-card px-3 py-2 text-sm disabled:opacity-50"
          >
            {mindMaps.length === 0 ? <option value="">暂无思维导图/白板</option> : null}
            {mindMaps.map((mindMap) => (
              <option key={mindMap.id} value={mindMap.id}>
                {mindMap.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={createMindMap}
            className="inline-flex items-center gap-1.5 rounded bg-primary px-3 py-2 text-sm text-white hover:bg-primary-dark"
          >
            <Plus size={16} aria-hidden="true" />
            新建
          </button>
          <button
            type="button"
            onClick={renameMindMap}
            disabled={!activeMindMap}
            className="inline-flex items-center gap-1.5 rounded border border-theme bg-theme-card px-3 py-2 text-sm hover:bg-primary-light disabled:opacity-50"
          >
            <Pencil size={16} aria-hidden="true" />
            改名
          </button>
          <button
            type="button"
            onClick={deleteMindMap}
            disabled={!activeMindMap}
            className="inline-flex items-center gap-1.5 rounded border border-red-300 px-3 py-2 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50"
          >
            <Trash2 size={16} aria-hidden="true" />
            删除
          </button>
        </div>
      </div>

      {activeMindMap ? (
        <>
          <div className="mind-map-main-toolbar page-section flex shrink-0 flex-wrap items-center gap-2">
            <button type="button" onClick={addTextNode} className="inline-flex items-center gap-1.5 rounded border border-theme px-3 py-1.5 text-sm hover:bg-primary-light">
              <Plus size={16} aria-hidden="true" />独立节点
            </button>
            <button type="button" onClick={() => imageInputRef.current?.click()} disabled={uploadingImage} className="inline-flex items-center gap-1.5 rounded border border-theme px-3 py-1.5 text-sm hover:bg-primary-light disabled:opacity-50">
              <Upload size={16} aria-hidden="true" />{uploadingImage ? '上传中…' : '上传图片'}
            </button>
            <button type="button" onClick={() => setResourcePickerOpen(true)} className="inline-flex items-center gap-1.5 rounded border border-theme px-3 py-1.5 text-sm hover:bg-primary-light">
              <ImagePlus size={16} aria-hidden="true" />资源库图片
            </button>
            {connectingNodeId ? <span className="text-xs text-primary"><Link2 size={14} className="inline" /> 请选择目标节点，Esc 取消</span> : null}
            <span className="px-1 text-xs font-medium theme-text-secondary">自动布局</span>
            <button
              type="button"
              onClick={undoMindMap}
              disabled={!canUndo}
              title="撤销（Ctrl/Cmd + Z）"
              className="inline-flex items-center gap-1.5 rounded border border-theme px-3 py-1.5 text-sm hover:bg-primary-light disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Undo2 size={16} aria-hidden="true" />
              撤销
            </button>
            <button
              type="button"
              onClick={redoMindMap}
              disabled={!canRedo}
              title="重做（Ctrl/Cmd + Shift + Z 或 Ctrl/Cmd + Y）"
              className="inline-flex items-center gap-1.5 rounded border border-theme px-3 py-1.5 text-sm hover:bg-primary-light disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Redo2 size={16} aria-hidden="true" />
              重做
            </button>
            <span
              className={`px-1 text-xs ${
                historySyncStatus === 'error'
                  ? 'text-red-600'
                  : 'theme-text-secondary'
              }`}
              title={
                historySyncStatus === 'error'
                  ? '当前会话仍可撤销，但历史尚未写入后端；下次修改时会自动重试。'
                  : undefined
              }
            >
              {historySyncStatus === 'loading'
                ? '正在加载历史…'
                : historySyncStatus === 'saving'
                  ? '正在同步历史…'
                  : historySyncStatus === 'error'
                    ? '历史未同步'
                    : '历史已同步'}
            </span>
            <button
              type="button"
              onClick={() => requestAutomaticLayout('LR')}
              aria-pressed={activeMindMap.layoutDirection === 'LR'}
              className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-sm ${
                activeMindMap.layoutDirection === 'LR'
                  ? 'border-primary bg-primary text-white'
                  : 'border-theme hover:bg-primary-light'
              }`}
            >
              <Network size={16} aria-hidden="true" />
              从左到右
            </button>
            <button
              type="button"
              onClick={() => requestAutomaticLayout('TB')}
              aria-pressed={activeMindMap.layoutDirection === 'TB'}
              className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-sm ${
                activeMindMap.layoutDirection === 'TB'
                  ? 'border-primary bg-primary text-white'
                  : 'border-theme hover:bg-primary-light'
              }`}
            >
              <Network className="rotate-90" size={16} aria-hidden="true" />
              从上到下
            </button>
            <button
              type="button"
              onClick={() => setFitRequest((current) => current + 1)}
              className="mind-map-fit-button ml-auto inline-flex items-center gap-1.5 rounded border border-theme px-3 py-1.5 text-sm hover:bg-primary-light"
            >
              <Focus size={16} aria-hidden="true" />
              适应画布
            </button>
            <span className="px-1 text-xs theme-text-secondary">
              {activeMindMap.nodes.length} 个节点
            </span>
            <span
              className="inline-flex items-center gap-1 px-1 text-xs theme-text-secondary"
              title="方向键：节点导航；Tab：子节点；Enter：同级；Delete：删除；Ctrl/Cmd + ↑/↓：排序；Space：折叠；Esc：取消选择"
            >
              <Keyboard size={14} aria-hidden="true" />
              快捷键
            </span>
          </div>
          {imageError ? <p className="text-sm text-red-600" role="alert">{imageError}</p> : null}

          <div className="mind-map-work-area">
          <div className="mind-map-canvas-shell relative flex-1 overflow-hidden rounded-xl border border-theme bg-theme-card">
            {activeMindMap.nodes.length > 0 ? (
              <MindMapCanvas
                mindMap={activeMindMap}
                campaignData={campaignData}
                fitRequest={fitRequest}
                selectedNodeId={selectedNodeId}
                selectedEdgeId={selectedEdgeId}
                connectingNodeId={connectingNodeId}
                keywordData={keywordData}
                onSelectNode={(nodeId) => {
                  setSelectedEdgeId(null);
                  setSelectedNodeId(nodeId);
                }}
                onSelectEdge={selectEdge}
                onConnect={connectNodes}
                onStartConnection={(nodeId) => {
                  setSelectedNodeId(null);
                  setSelectedEdgeId(null);
                  setConnectingNodeId((current) => current === nodeId ? null : nodeId);
                }}
                onClearSelection={() => {
                  setSelectedNodeId(null);
                  setSelectedEdgeId(null);
                  setConnectingNodeId(null);
                }}
                onAddChild={addChildNode}
                onAddSibling={addSiblingNode}
                onMoveSibling={moveSiblingNode}
                onToggleCollapse={toggleNodeCollapse}
                onRequestDelete={setDeletingNodeId}
                onOpenTarget={openKeywordTarget}
                onNodePositionChange={saveNodePosition}
              />
            ) : (
              <div className="flex h-full min-h-[58vh] items-center justify-center px-6 text-center">
                <div>
                  <p className="text-sm theme-text-secondary">当前思维导图/白板没有中心主题。</p>
                  <button
                    type="button"
                    onClick={createRootNode}
                    className="mt-3 inline-flex items-center gap-2 rounded bg-primary px-4 py-2 text-sm text-white hover:bg-primary-dark"
                  >
                    <Plus size={16} aria-hidden="true" />
                    创建中心节点
                  </button>
                </div>
              </div>
            )}
            {(selectedEdgeNode && selectedEdgeParent) || selectedConnection ? (
              <MindMapEdgeDetailsPanel
                parentTitle={selectedEdgeParent?.title || activeMindMap.nodes.find((node) => node.id === selectedConnection?.sourceId)?.title || ''}
                childTitle={selectedEdgeNode?.title || activeMindMap.nodes.find((node) => node.id === selectedConnection?.targetId)?.title || ''}
                label={selectedEdgeNode?.incomingEdgeLabel || selectedConnection?.label}
                onClose={() => setSelectedEdgeId(null)}
                onSave={saveEdgeLabel}
                onDelete={selectedConnection ? removeSelectedConnection : undefined}
              />
            ) : null}
          </div>
          {selectedNode ? (
            <MindMapNodeDetailsPanel
              node={selectedNode}
              isRoot={selectedNode.id === activeMindMap.rootNodeId}
              directChildCount={selectedDirectChildCount}
              branchNodeCount={selectedBranchNodeCount}
              keywordData={keywordData}
              onClose={() => setSelectedNodeId(null)}
              onSave={saveNode}
              onAddChild={addChildNode}
              onAddSibling={addSiblingNode}
              onStartConnection={(nodeId) => {
                setSelectedNodeId(null);
                setSelectedEdgeId(null);
                setConnectingNodeId(nodeId);
              }}
              onRequestDelete={setDeletingNodeId}
              onOpenTarget={openKeywordTarget}
            />
          ) : null}
          </div>
        </>
      ) : (
        <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-theme bg-theme-card px-6">
          <div className="max-w-md text-center">
            <BrainCircuit className="mx-auto mb-3 text-primary" size={42} aria-hidden="true" />
            <h3 className="text-lg font-semibold">创建第一张思维导图/白板</h3>
            <p className="mt-2 text-sm theme-text-secondary">
              新建时会同时生成中心主题节点，之后可在画布上继续扩展分支。
            </p>
            <button
              type="button"
              onClick={createMindMap}
              className="mt-4 inline-flex items-center gap-2 rounded bg-primary px-4 py-2 text-sm text-white hover:bg-primary-dark"
            >
              <Plus size={17} aria-hidden="true" />
              新建思维导图/白板
            </button>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={pendingLayoutDirection !== null}
        title="确认重新自动布局"
        description="自动布局会覆盖当前思维导图/白板中已经手动调整的位置。执行后仍可使用撤销恢复。"
        confirmText="重新布局"
        cancelText="取消"
        onCancel={() => setPendingLayoutDirection(null)}
        onConfirm={() => {
          if (pendingLayoutDirection) {
            applyAutomaticLayout(pendingLayoutDirection);
          }
        }}
      />
      <RelationGraphResourcePickerModal
        open={resourcePickerOpen}
        resources={resourceQuery.data?.items ?? []}
        resourceFolders={resourceQuery.data?.folders ?? []}
        keyword={resourceKeyword}
        selectedFolderPath={resourceSelectedFolderPath}
        expandedFolders={resourceExpandedFolders}
        loading={resourceQuery.isLoading}
        errorText={resourceQuery.isError ? '资源列表加载失败，请检查后端连接。' : undefined}
        onKeywordChange={setResourceKeyword}
        onSelectFolder={setResourceSelectedFolderPath}
        onToggleFolder={(path) => setResourceExpandedFolders((current) => current.includes(path) ? current.filter((item) => item !== path) : [...current, path])}
        onClose={() => setResourcePickerOpen(false)}
        onSelectResource={(ref) => addImageNode(ref, resourceQuery.data?.items.find((item) => item.ref === ref)?.displayName || '图片')}
        onRetry={() => void resourceQuery.refetch()}
      />
      <input ref={imageInputRef} type="file" accept="image/*" className="hidden" onChange={(event) => void uploadImage(event.target.files?.[0])} />
      <ConfirmDialog
        open={Boolean(deletingNode)}
        title="确认删除节点分支"
        description={
          deletingNode
            ? `确定删除“${deletingNode.title}”吗？该节点及其后代共 ${deletingBranchNodeCount} 个节点将被删除。`
            : undefined
        }
        confirmText="删除分支"
        cancelText="取消"
        onCancel={() => setDeletingNodeId(null)}
        onConfirm={confirmDeleteNode}
      />
    </div>
  );
};

const MindMaps = () => {
  const { canManageCampaignContent, configQuery } = useCampaignMemberRole();

  if (configQuery.isPending) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center text-sm theme-text-secondary">
        正在确认思维导图/白板权限...
      </div>
    );
  }

  if (configQuery.isError) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="max-w-xl rounded-lg border border-red-300 bg-theme-card px-6 py-10 text-center">
          <p className="text-sm text-red-600">
            无法确认思维导图/白板权限，请检查网络连接后重试。
          </p>
          <button
            type="button"
            onClick={() => void configQuery.refetch()}
            className="mt-4 rounded bg-primary px-4 py-2 text-sm text-white hover:bg-primary-dark"
          >
            重新检查权限
          </button>
        </div>
      </div>
    );
  }

  if (!canManageCampaignContent) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="max-w-xl rounded-lg border border-dashed border-theme bg-theme-card px-6 py-12 text-center theme-text-secondary">
          思维导图/白板仅对 GM / 副 GM 开放。
        </div>
      </div>
    );
  }

  return <MindMapWorkspace />;
};

export default MindMaps;
