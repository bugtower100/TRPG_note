import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  type NodeTypes,
  type Connection,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import '../mindMap.css';
import type { CampaignData, MindMapDocument } from '../../../types';
import type { MindMapSiblingDirection } from '../../../services/mindMapService';
import type {
  RichKeywordData,
  TooltipState,
  TooltipTargetPayload,
} from '../../../components/common/richTextReference';
import { RichTextTooltipContent } from '../../../components/common/richTextReference';
import MindMapNodeCard from './MindMapNodeCard';
import MindMapViewport from './MindMapViewport';
import { layoutMindMap, type MindMapFlowNode } from '../utils/layoutMindMap';
import {
  tokenizeMindMapKeywords,
} from '../utils/mindMapReferences';

const nodeTypes = {
  mindMap: MindMapNodeCard,
} satisfies NodeTypes;

interface MindMapCanvasInnerProps {
  mindMap: MindMapDocument;
  campaignData: CampaignData;
  fitRequest: number;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  connectingNodeId: string | null;
  keywordData: RichKeywordData;
  onSelectNode: (nodeId: string) => void;
  onSelectEdge: (edgeId: string) => void;
  onConnect: (sourceId: string, targetId: string) => void;
  onStartConnection: (nodeId: string) => void;
  onClearSelection: () => void;
  onAddChild: (nodeId: string) => void;
  onAddSibling: (nodeId: string) => void;
  onMoveSibling: (nodeId: string, direction: MindMapSiblingDirection) => void;
  onToggleCollapse: (nodeId: string) => void;
  onRequestDelete: (nodeId: string) => void;
  onOpenTarget: (target: TooltipTargetPayload) => void;
  onNodePositionChange: (nodeId: string, position: { x: number; y: number }) => void;
}

const MindMapCanvasInner = ({
  mindMap,
  campaignData,
  fitRequest,
  selectedNodeId,
  selectedEdgeId,
  connectingNodeId,
  keywordData,
  onSelectNode,
  onSelectEdge,
  onConnect,
  onStartConnection,
  onClearSelection,
  onAddChild,
  onAddSibling,
  onMoveSibling,
  onToggleCollapse,
  onRequestDelete,
  onOpenTarget,
  onNodePositionChange,
}: MindMapCanvasInnerProps) => {
  const [previewTooltip, setPreviewTooltip] = useState<TooltipState | null>(null);
  const showPreview = useCallback((
    target: TooltipTargetPayload,
    anchor: HTMLElement
  ) => {
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const rect = anchor.getBoundingClientRect();
    const estimatedWidth = 340;
    const estimatedHeight = 230;
    const x = Math.max(12, Math.min(rect.left, window.innerWidth - estimatedWidth - 12));
    const y = rect.bottom + estimatedHeight + 12 <= window.innerHeight
      ? rect.bottom + 8
      : Math.max(12, rect.top - estimatedHeight - 8);
    setPreviewTooltip({
      visible: true,
      x,
      y,
      kind: target.targetSectionTitleLower ? 'section' : 'entity',
      entityId: target.entityId,
      entityType: target.entityType,
      sectionTitleLower: target.targetSectionTitleLower || null,
      subItemTitleLower: null,
    });
  }, []);
  const hidePreview = useCallback(() => {
    setPreviewTooltip(null);
  }, []);
  const layoutResult = useMemo(() => layoutMindMap(mindMap), [mindMap]);
  const actionableNodes = useMemo(
    () => layoutResult.nodes.map((node) => ({
      ...node,
      data: {
        ...node.data,
        titleSegments: tokenizeMindMapKeywords(node.data.title, keywordData),
        onAddChild: () => onAddChild(node.id),
        onAddSibling: () => onAddSibling(node.id),
        onMoveUp: () => onMoveSibling(node.id, 'up'),
        onMoveDown: () => onMoveSibling(node.id, 'down'),
        onToggleCollapse: () => onToggleCollapse(node.id),
        onDelete: () => onRequestDelete(node.id),
        onStartConnection: () => onStartConnection(node.id),
        connecting: node.id === connectingNodeId,
        onOpenTarget,
        onPreviewTarget: showPreview,
        onHidePreview: hidePreview,
      },
    })),
    [
      layoutResult.nodes,
      keywordData,
      onAddChild,
      onAddSibling,
      onMoveSibling,
      onRequestDelete,
      onStartConnection,
      connectingNodeId,
      onOpenTarget,
      onToggleCollapse,
      showPreview,
      hidePreview,
    ]
  );
  const derivedNodes = useMemo(
    () => actionableNodes.map((node) => ({
      ...node,
      selected: node.id === selectedNodeId,
    })),
    [actionableNodes, selectedNodeId]
  );
  const [nodes, setNodes, onNodesChange] = useNodesState<MindMapFlowNode>(derivedNodes);
  const edges = useMemo(
    () => layoutResult.edges.map((edge) => {
      const selected = edge.id === selectedEdgeId;
      return {
        ...edge,
        selected,
        style: {
          ...edge.style,
          strokeWidth: selected ? 2.8 : 1.6,
        },
      };
    }),
    [layoutResult.edges, selectedEdgeId]
  );

  useEffect(() => {
    setNodes((current) => {
      const previous = new Map(current.map((node) => [node.id, node]));
      return derivedNodes.map((node) => {
        const existing = previous.get(node.id);
        return {
          ...node,
          measured: existing?.data.imageRef === node.data.imageRef ? existing?.measured : undefined,
          ...(existing?.dragging ? { position: existing.position, dragging: true } : {}),
        };
      });
    });
  }, [derivedNodes, setNodes]);

  useEffect(() => {
    setPreviewTooltip(null);
  }, [mindMap.id]);

  const fitKey = JSON.stringify([
    fitRequest, mindMap.layoutDirection, layoutResult.nodes.map((node) => node.id),
  ]);
  // Do not let a new fit request run against nodes from the previous render.
  const nodesSynchronized = nodes.length === derivedNodes.length
    && nodes.every((node, index) => node.data === derivedNodes[index].data
      && node.selected === derivedNodes[index].selected);

  return (
    <>
    <ReactFlow<MindMapFlowNode>
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      nodesDraggable
      nodesConnectable
      elementsSelectable
      deleteKeyCode={null}
      minZoom={0.01}
      maxZoom={2}
      className="mind-map-flow"
      aria-label={`${mindMap.name}思维导图/白板画布`}
      onNodeClick={(_, node) => {
        if (connectingNodeId && connectingNodeId !== node.id) onConnect(connectingNodeId, node.id);
        else onSelectNode(node.id);
      }}
      onEdgeClick={(_, edge) => onSelectEdge(edge.id)}
      onConnect={(connection: Connection) => {
        if (connection.source && connection.target) onConnect(connection.source, connection.target);
      }}
      onMoveStart={hidePreview}
      onNodeDragStart={hidePreview}
      onNodeDragStop={(_, node) => onNodePositionChange(node.id, node.position)}
      onNodesChange={onNodesChange}
      onPaneClick={onClearSelection}
    >
      <MindMapViewport nodes={nodes} requestKey={fitKey} ready={nodesSynchronized} />
      <Background
        variant={BackgroundVariant.Dots}
        gap={22}
        size={1.2}
        color="var(--border-color)"
      />
      <Controls showInteractive={false} fitViewOptions={{ padding: 0.18, minZoom: 0, maxZoom: 1.25 }} />
      <MiniMap<MindMapFlowNode>
        className="mind-map-minimap"
        nodeColor={(node) => (
          node.data.isRoot
            ? 'var(--primary-color)'
            : (node.data.color || 'var(--border-color)')
        )}
        maskColor="color-mix(in srgb, var(--bg-page) 72%, transparent)"
        pannable
        zoomable
      />
    </ReactFlow>
    {previewTooltip?.visible ? createPortal(
      <div
        className="fixed z-[120] max-h-[230px] w-[min(340px,calc(100vw-24px))] overflow-hidden rounded-lg border border-theme bg-theme-card p-3 text-left shadow-lg pointer-events-none"
        style={{
          left: previewTooltip.x,
          top: previewTooltip.y,
        }}
        role="tooltip"
      >
        <RichTextTooltipContent
          tooltip={previewTooltip}
          campaignData={campaignData}
          keywordData={keywordData}
          hint="点击直接打开"
        />
      </div>,
      document.body
    ) : null}
    </>
  );
};

interface MindMapCanvasProps {
  mindMap: MindMapDocument;
  campaignData: CampaignData;
  fitRequest: number;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  connectingNodeId: string | null;
  keywordData: RichKeywordData;
  onSelectNode: (nodeId: string) => void;
  onSelectEdge: (edgeId: string) => void;
  onConnect: (sourceId: string, targetId: string) => void;
  onStartConnection: (nodeId: string) => void;
  onClearSelection: () => void;
  onAddChild: (nodeId: string) => void;
  onAddSibling: (nodeId: string) => void;
  onMoveSibling: (nodeId: string, direction: MindMapSiblingDirection) => void;
  onToggleCollapse: (nodeId: string) => void;
  onRequestDelete: (nodeId: string) => void;
  onOpenTarget: (target: TooltipTargetPayload) => void;
  onNodePositionChange: (nodeId: string, position: { x: number; y: number }) => void;
}

const MindMapCanvas = (props: MindMapCanvasProps) => (
  <ReactFlowProvider key={props.mindMap.id}>
    <MindMapCanvasInner {...props} />
  </ReactFlowProvider>
);

export default MindMapCanvas;
