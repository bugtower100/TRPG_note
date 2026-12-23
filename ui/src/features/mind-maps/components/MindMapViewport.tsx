import { useEffect, useRef } from 'react';
import { useNodesInitialized, useReactFlow, useStore } from '@xyflow/react';
import type { MindMapFlowNode } from '../utils/layoutMindMap';

// Fit only after React Flow has adopted and measured this exact node snapshot.
// A frame delay alone can still observe the previous canvas or unmeasured nodes.
const MindMapViewport = ({ nodes, requestKey, ready }: {
  nodes: MindMapFlowNode[];
  requestKey: string;
  ready: boolean;
}) => {
  const { fitView } = useReactFlow<MindMapFlowNode>();
  const initialized = useNodesInitialized();
  const synchronized = useStore((state) => (
    state.width > 0 && state.height > 0 && Boolean(state.panZoom)
    && state.nodeLookup.size === nodes.length
    && nodes.every((node) => state.nodeLookup.get(node.id)?.internals.userNode === node)
  ));
  const fittedRequest = useRef<string | null>(null);

  useEffect(() => {
    if (!ready || !initialized || !synchronized || fittedRequest.current === requestKey) return;
    fittedRequest.current = requestKey;
    // Avoid overlapping viewport animations when edits arrive in quick succession.
    // A manual zoom floor can leave every node offscreen when bounds are wide.
    void fitView({ padding: 0.18, duration: 0, minZoom: 0, maxZoom: 1.25 });
  }, [fitView, initialized, ready, requestKey, synchronized]);

  return null;
};

export default MindMapViewport;
