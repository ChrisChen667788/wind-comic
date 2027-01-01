'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  getViewportForBounds,
  useNodesState,
  useEdgesState,
  type Node,
  type Edge,
  type NodeTypes,
  type ReactFlowInstance,
  BackgroundVariant,
  ConnectionLineType,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';

import { CanvasSelectionBar } from './canvas-selection-bar';
import { alignSelection, moveUnlocked, snapshot, type Arrangement, type Snapshot } from '@/lib/canvas-selection';
import { ScriptNode } from '@/components/nodes/script-node';
import { CharacterNode } from '@/components/nodes/character-node';
import { SceneNode } from '@/components/nodes/scene-node';
import { StoryboardNode } from '@/components/nodes/storyboard-node';
import { VideoNode } from '@/components/nodes/video-node';
import { EditorNode } from '@/components/nodes/editor-node';
import { ReviewNode } from '@/components/nodes/review-node';
import { AgentRole, type PipelineNodeData, type ProjectAsset, type PipelineNodeStatus } from '@/types/agents';
import { useProjectWorkspaceStore } from '@/lib/store';
import { useToast } from '@/components/ui/toast-provider';
import { applyCanvasPositions, type CanvasPositions } from '@/lib/canvas-layout';
import { createLayoutSaver, roundPositions } from '@/lib/canvas-layout-client';
import { getToken } from '@/lib/auth';

const nodeTypes: NodeTypes = {
  script: ScriptNode,
  character: CharacterNode,
  scene: SceneNode,
  storyboard: StoryboardNode,
  video: VideoNode,
  editor: EditorNode,
  review: ReviewNode,
};

// 数据流连线颜色（暖色调、漫画印刷风）
const EDGE_COLORS: Record<string, string> = {
  'e-writer-character': '#E8C547',
  'e-writer-scene': '#E8C547',
  'e-character-storyboard': '#D97706',
  'e-scene-storyboard': '#059669',
  'e-storyboard-video': '#4A7EBB',
  'e-video-editor': '#C8432A',
  'e-editor-producer': '#4A7EBB',
  // 导演监控线（金色统一）
  'e-director-writer': '#E8C547',
  'e-director-character': '#E8C547',
  'e-director-scene': '#E8C547',
  'e-director-storyboard': '#E8C547',
  'e-director-video': '#E8C547',
  'e-director-editor': '#E8C547',
};

// 连线样式计算
function getEdgeStyle(edgeId: string, sourceStatus: PipelineNodeStatus, targetStatus: PipelineNodeStatus, isDirectorEdge: boolean): Partial<Edge> {
  const color = EDGE_COLORS[edgeId] || '#7C3AED';

  // ═══ 导演监控线：优雅的虚线 ═══
  if (isDirectorEdge) {
    if (targetStatus === 'running') {
      return {
        animated: true,
        className: 'director-edge-active',
        style: {
          stroke: '#E8C547',
          strokeWidth: 1.5,
          strokeDasharray: '6 4',
          filter: 'drop-shadow(0 0 4px rgba(232,197,71,0.35))',
        },
      };
    }
    if (targetStatus === 'completed') {
      return {
        animated: false,
        className: 'director-edge-done',
        style: {
          stroke: '#E8C547',
          strokeWidth: 1,
          opacity: 0.2,
          strokeDasharray: '3 6',
        },
      };
    }
    return {
      animated: false,
      className: 'director-edge-idle',
      style: {
        stroke: '#E8C547',
        strokeWidth: 0.5,
        opacity: 0.06,
        strokeDasharray: '2 8',
      },
    };
  }

  // ═══ 数据流连线 ═══
  if (targetStatus === 'running') {
    return {
      animated: true,
      className: 'data-edge-active',
      style: { stroke: color, strokeWidth: 2, filter: `drop-shadow(0 0 4px ${color}50)` },
    };
  }
  if (sourceStatus === 'completed' && (targetStatus === 'completed' || targetStatus === 'reviewing')) {
    return {
      animated: false,
      className: 'data-edge-done',
      style: { stroke: color, strokeWidth: 2, opacity: 0.8 },
    };
  }
  if (sourceStatus === 'completed' && targetStatus === 'pending') {
    return {
      animated: false,
      style: { stroke: color, strokeWidth: 1.5, opacity: 0.3 },
    };
  }
  return {
    animated: false,
    style: { stroke: color, strokeWidth: 1, opacity: 0.1, strokeDasharray: '5 5' },
  };
}

// 初始节点布局
export function buildInitialNodes(assets: ProjectAsset[]): Node<PipelineNodeData>[] {
  const getAssets = (type: string) => assets.filter(a => a.type === type);

  return [
    {
      id: 'node-director',
      type: 'review',
      position: { x: 850, y: -300 },
      data: {
        id: 'node-director',
        agentRole: AgentRole.DIRECTOR,
        label: '导演',
        status: 'pending',
        progress: 0,
        assets: [],
        isDirector: true,
      } as any,
    },
    {
      id: 'node-writer',
      type: 'script',
      position: { x: 0, y: 0 },
      data: { id: 'node-writer', agentRole: AgentRole.WRITER, label: '编剧', status: 'pending', progress: 0, assets: [...getAssets('script'), ...getAssets('character')] },
    },
    {
      id: 'node-character',
      type: 'character',
      position: { x: 480, y: -120 },
      data: { id: 'node-character', agentRole: AgentRole.CHARACTER_DESIGNER, label: '角色设计', status: 'pending', progress: 0, assets: getAssets('character') },
    },
    {
      id: 'node-scene',
      type: 'scene',
      position: { x: 480, y: 220 },
      data: { id: 'node-scene', agentRole: AgentRole.SCENE_DESIGNER, label: '场景设计', status: 'pending', progress: 0, assets: getAssets('scene') },
    },
    {
      id: 'node-storyboard',
      type: 'storyboard',
      position: { x: 960, y: 0 },
      data: { id: 'node-storyboard', agentRole: AgentRole.STORYBOARD, label: '分镜', status: 'pending', progress: 0, assets: getAssets('storyboard') },
    },
    {
      id: 'node-video',
      type: 'video',
      position: { x: 1440, y: 0 },
      data: { id: 'node-video', agentRole: AgentRole.VIDEO_PRODUCER, label: '视频生成', status: 'pending', progress: 0, assets: getAssets('video') },
    },
    {
      id: 'node-editor',
      type: 'editor',
      position: { x: 1920, y: 0 },
      data: { id: 'node-editor', agentRole: AgentRole.EDITOR, label: '剪辑师', status: 'pending', progress: 0, assets: [] },
    },
    {
      id: 'node-producer',
      type: 'review',
      position: { x: 2400, y: 0 },
      data: { id: 'node-producer', agentRole: AgentRole.PRODUCER, label: '制片人', status: 'pending', progress: 0, assets: [] },
    },
  ];
}

const EDGE_DEFS = [
  { id: 'e-writer-character', source: 'node-writer', target: 'node-character', isDirector: false },
  { id: 'e-writer-scene', source: 'node-writer', target: 'node-scene', isDirector: false },
  { id: 'e-character-storyboard', source: 'node-character', target: 'node-storyboard', isDirector: false },
  { id: 'e-scene-storyboard', source: 'node-scene', target: 'node-storyboard', isDirector: false },
  { id: 'e-storyboard-video', source: 'node-storyboard', target: 'node-video', isDirector: false },
  { id: 'e-video-editor', source: 'node-video', target: 'node-editor', isDirector: false },
  { id: 'e-editor-producer', source: 'node-editor', target: 'node-producer', isDirector: false },
  { id: 'e-director-writer', source: 'node-director', target: 'node-writer', isDirector: true },
  { id: 'e-director-character', source: 'node-director', target: 'node-character', isDirector: true },
  { id: 'e-director-scene', source: 'node-director', target: 'node-scene', isDirector: true },
  { id: 'e-director-storyboard', source: 'node-director', target: 'node-storyboard', isDirector: true },
  { id: 'e-director-video', source: 'node-director', target: 'node-video', isDirector: true },
  { id: 'e-director-editor', source: 'node-director', target: 'node-editor', isDirector: true },
];

export const initialEdges: Edge[] = EDGE_DEFS.map(e => ({
  id: e.id,
  source: e.source,
  target: e.target,
  animated: false,
  style: {
    stroke: EDGE_COLORS[e.id] || '#7C3AED',
    strokeWidth: e.isDirector ? 0.5 : 1,
    opacity: e.isDirector ? 0.06 : 0.1,
    strokeDasharray: e.isDirector ? '2 8' : '5 5',
  },
}));

function buildEdges(nodes: Node<PipelineNodeData>[]): Edge[] {
  const nodeMap = new Map(nodes.map(n => [n.id, n.data]));

  return EDGE_DEFS.map(e => {
    const sourceData = nodeMap.get(e.source);
    const targetData = nodeMap.get(e.target);
    const sourceStatus = (sourceData?.status || 'pending') as PipelineNodeStatus;
    const targetStatus = (targetData?.status || 'pending') as PipelineNodeStatus;
    const edgeStyle = getEdgeStyle(e.id, sourceStatus, targetStatus, e.isDirector);

    return {
      id: e.id,
      source: e.source,
      target: e.target,
      type: e.isDirector ? 'smoothstep' : 'default',
      ...edgeStyle,
    };
  });
}

export function PipelineCanvas({ layoutReady = true }: { layoutReady?: boolean } = {}) {
  const uiText = useWorkbenchText();
  const storeNodes = useProjectWorkspaceStore(s => s.nodes);
  const assets = useProjectWorkspaceStore(s => s.assets);
  const setActiveAgent = useProjectWorkspaceStore(s => s.setActiveAgent);
  const projectId = useProjectWorkspaceStore(s => s.currentProject?.id);

  // v12.454:拖过的位置存库、刷新还在。此前只写内存 store(纯 zustand 无持久化),刷新即回默认布局。
  const savedPositions = useRef<CanvasPositions>({});
  const [arrangement, arrange] = useState<Arrangement>({locked:[],groups:[]});
  const [boxing, box] = useState(false);
  const [undo, remember] = useState<Snapshot & {layout?:boolean}>();
  const flow = useRef<ReactFlowInstance<Node<PipelineNodeData>> | null>(null);
  const dragging = useRef<Snapshot | undefined>(undefined);
  const touched = useRef(false);
  const canvas = useRef<HTMLDivElement>(null);
  const cancelFocus = useRef<(() => void) | null>(null);
  const releaseFocus = useCallback(() => {
    cancelFocus.current?.();
    cancelFocus.current = null;
  }, []);
  useEffect(() => releaseFocus, [projectId, releaseFocus]);

  function focusSelection() {
    releaseFocus();
    const target = canvas.current;
    const selected = nodes.filter(n => n.selected);
    if (!target || !selected.length) return;
    // Streamed content can resize a card before the diagram store records its
    // measurements. Frame the rendered cards in flow coordinates.
    const fit = () => {
      const instance = flow.current;
      const frame = target.querySelector('.react-flow')?.getBoundingClientRect();
      if (!instance || !frame?.width || !frame.height) return;
      const boxes = Array.from(target.querySelectorAll('.react-flow__node.selected'),
        el => el.getBoundingClientRect()).filter(r => r.width && r.height);
      if (boxes.length !== selected.length) return;
      const corner = (x: number, y: number) => instance.screenToFlowPosition({x,y}, {snapToGrid:false});
      const start = corner(Math.min(...boxes.map(b => b.left)), Math.min(...boxes.map(b => b.top)));
      const end = corner(Math.max(...boxes.map(b => b.right)), Math.max(...boxes.map(b => b.bottom)));
      const bounds = {...start, width:end.x-start.x, height:end.y-start.y};
      void instance.setViewport(getViewportForBounds(bounds, frame.width, frame.height, 0.05, 1.15, 0.2));
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;

    // Assets arrive while the stream is running. Refit the chosen cards when their
    // sizes change, only until the user takes over the viewport.
    let pending = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(fit);
    });
    target.querySelectorAll('.react-flow, .react-flow__node.selected').forEach(el => observer.observe(el));
    cancelFocus.current = () => {
      observer.disconnect();
      cancelAnimationFrame(pending);
    };
  }
  const { showToast } = useToast();
  // 存不上要说出来:真机验证时拖太远被接口按范围拒(400),界面却毫无反馈 —— 刷新才发现没存
  const saver = useRef(createLayoutSaver(500, undefined, (reason) => {
    showToast({ title: uiText("画布布局没保存上"), description: reason, type: 'warning', duration: 6000 });
  }));

  const [nodes, setNodes, onNodesChange] = useNodesState<Node<PipelineNodeData>>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);

  // 换项目就把存下来的位置拉回来(只读接口,失败静默退回默认布局 —— 布局是增强项,不能挡住画布)
  useEffect(() => {
    arrange({locked:[],groups:[]});
    box(false);
    remember(undefined);
    dragging.current = undefined;
    touched.current = false;
    savedPositions.current = {};
    // 换项目必须连本地节点一起清:八个节点 id 在所有项目里都一样,不清的话下面那个 posMap
    // 会拿**上一个项目**的坐标喂给新项目,新项目永久顶着别人的布局(对抗复查挖出)
    setNodes([]);
  }, [projectId, setNodes]);

  useEffect(() => {
    if (!projectId || !layoutReady) return;
    // An early drag belongs to this project. Persist it once the project exists,
    // without replacing it with the layout read back from the server.
    if (touched.current) {
      if (Object.keys(savedPositions.current).length) saver.current.schedule(projectId, savedPositions.current);
      return;
    }
    let alive = true;
    (async () => {
      try {
        const tok = getToken();
        const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/canvas-layout`, tok ? { headers: { Authorization: `Bearer ${tok}` } } : undefined);
        if (!res.ok) return;
        const body = await res.json();
        if (!alive || touched.current || !body?.positions || typeof body.positions !== 'object') return;
        savedPositions.current = body.positions as CanvasPositions;
        setNodes(prev => applyCanvasPositions(prev, savedPositions.current));
      } catch { /* 拉不到就用默认布局 */ }
    })();
    return () => { alive = false; };
  }, [projectId, layoutReady, setNodes]);

  useEffect(() => {
    if (storeNodes.length === 0) return;
    setNodes(prev => {
      const posMap = new Map(prev.map(n => [n.id, n.position]));
      const selected = new Map(prev.map(n => [n.id, n.selected]));
      // 已经拖过的位置 > 本次渲染里的位置 > store 给的默认位置
      return storeNodes.map(sn => ({
        ...sn,
        selected: selected.get(sn.id) ?? false,
        position: savedPositions.current[sn.id] ? { ...savedPositions.current[sn.id] } : (posMap.get(sn.id) || sn.position),
      }));
    });
  }, [storeNodes, setNodes, projectId]);

  useEffect(() => {
    if (nodes.length === 0) return;
    const newEdges = buildEdges(nodes as Node<PipelineNodeData>[]);
    setEdges(newEdges);
  }, [nodes, setEdges]);

  const setStoreNodes = useProjectWorkspaceStore(s => s.setNodes);
  // Persist coordinates only. Edit history must never restore old asset data or pipeline edges.
  const persist = useCallback((latest: Node<PipelineNodeData>[]) => {
    touched.current = true;
    const positions = roundPositions(latest);
    savedPositions.current = positions;
    setNodes(latest);
    setStoreNodes(latest.map(({selected, ...node}) => node));
    if (projectId && layoutReady) saver.current.schedule(projectId, positions);
  }, [projectId,layoutReady,setNodes,setStoreNodes]);

  function startDrag() {
    touched.current = true;
    dragging.current = snapshot(nodes,arrangement);
  }
  function stopDrag(moved: Node<PipelineNodeData>[]) {
    if (dragging.current) remember({...dragging.current,layout:true});
    dragging.current = undefined;
    persist(moveUnlocked(nodes,moved,arrangement.locked));
  }
  function align(axis:'row'|'column') {
    const next = alignSelection(nodes,arrangement.locked,axis);
    if (!next) {
      showToast({title:'无法对齐',description:'请选取至少两个未锁定节点，并检查布局范围。',type:'warning'});
      return;
    }
    remember({...snapshot(nodes,arrangement),layout:true});
    persist(next);
  }
  function restore() {
    if (!undo) return;
    const {positions,groups,locked} = undo;
    arrange({groups,locked});
    remember(undefined);
    if (undo.layout && nodes.some(n=>positions[n.id] && (positions[n.id].x!==n.position.x||positions[n.id].y!==n.position.y)))
      persist(applyCanvasPositions(nodes,positions));
  }
  const shown = useMemo(()=>nodes.map(n=>arrangement.locked.includes(n.id)
    ? {...n,draggable:false,className:((n.className??'')+' wc-pinned').trim()} : n), [nodes,arrangement.locked]);

  // 卸载(切页/切项目)时把还没发出去的那次**补发**而不是丢掉 —— 拖完立刻离开是常见操作,
  // keepalive 保证请求仍能送达(对抗复查挖出)
  useEffect(() => { const s = saver.current; return () => s.flush(); }, [projectId]);

  const onNodeClick = useCallback((_event: any, node: Node<PipelineNodeData>) => {
    if (node.data.agentRole) {
      setActiveAgent(node.data.agentRole);
    }
  }, [setActiveAgent]);

  return (
    <div ref={canvas} className="w-full h-full pipeline-canvas flex flex-col"
      onPointerDownCapture={releaseFocus} onWheelCapture={releaseFocus} onKeyDownCapture={releaseFocus}>
      <CanvasSelectionBar items={nodes} arrangement={arrangement} boxing={boxing} toggle={()=>box(v=>!v)}
        focus={focusSelection}
        undo={undo?restore:undefined} align={align}
        update={next=>{remember(snapshot(nodes,arrangement));arrange(next);}}
        select={ids=>setNodes(prev=>prev.map(n=>({...n,selected:ids.includes(n.id)})))}/>
      <div className="min-h-0 flex-1">
      <ReactFlow<Node<PipelineNodeData>>
        onInit={instance=>{flow.current=instance;}}
        nodes={shown}
        edges={edges}
        onNodesChange={changes=>onNodesChange(changes.filter(c=>c.type!=='position'||!arrangement.locked.includes(c.id)))}
        selectionOnDrag={boxing}
        panOnDrag={!boxing}
        deleteKeyCode={null}
        onNodeDragStart={startDrag}
        onSelectionDragStart={startDrag}
        onSelectionDragStop={(_,batch)=>stopDrag(batch)}
        onEdgesChange={onEdgesChange}
        onNodeDragStop={(_,dragged,batch)=>stopDrag(batch?.length?batch:dragged?[dragged]:[])}
        onNodeClick={onNodeClick}
        nodeTypes={nodeTypes}
        connectionLineType={ConnectionLineType.SmoothStep}
        fitView
        fitViewOptions={{ padding: 0.3 }}
        minZoom={0.05}
        maxZoom={1.5}
        proOptions={{ hideAttribution: true }}
        className="bg-transparent"
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={24}
          size={0.8}
          color="rgba(255,255,255,0.03)"
        />
        <Controls
          className="!bg-[#141414]/90 !backdrop-blur-xl !border-white/[0.06] !rounded-lg !shadow-xl [&>button]:!bg-transparent [&>button]:!border-white/[0.06] [&>button]:!text-white/50 [&>button:hover]:!bg-white/[0.06] [&>button:hover]:!text-white/80"
          showInteractive={false}
        />
        <MiniMap
          className="hidden lg:block !bg-[#141414]/90 !backdrop-blur-xl !border-white/[0.06] !rounded-lg !shadow-xl"
          nodeColor={(node) => {
            const data = node.data as PipelineNodeData;
            if (data?.status === 'running') return '#10B981';
            if (data?.status === 'completed') return '#3B82F6';
            if (data?.status === 'error') return '#EF4444';
            return '#374151';
          }}
          maskColor="rgba(0,0,0,0.6)"
        />
      </ReactFlow>
      </div>

      <style jsx global>{`
        .pipeline-canvas .react-flow__node.wc-pinned {outline:3px dashed #ffc857;outline-offset:6px}
        .pipeline-canvas .react-flow__node.selected {box-shadow:0 0 0 3px #75ceee;border-radius:10px}
        /* ═══ 数据流连线动画 ═══ */
        .pipeline-canvas .react-flow__edge.animated path {
          animation: flowDash 1.2s linear infinite;
        }
        .pipeline-canvas .react-flow__edge.data-edge-active path {
          animation: flowDash 0.8s linear infinite, dataEdgePulse 2.5s ease-in-out infinite;
        }
        .pipeline-canvas .react-flow__edge.data-edge-done path {
          transition: all 0.6s ease;
        }

        /* ═══ 导演监控连线动画 ═══ */
        .pipeline-canvas .react-flow__edge.director-edge-active path {
          animation: directorFlowDash 1.8s linear infinite, directorPulse 3s ease-in-out infinite;
        }
        .pipeline-canvas .react-flow__edge.director-edge-done path {
          animation: directorBreath 5s ease-in-out infinite;
        }
        .pipeline-canvas .react-flow__edge.director-edge-idle path {
          transition: all 0.8s ease;
        }

        @keyframes flowDash {
          to { stroke-dashoffset: -20; }
        }
        @keyframes directorFlowDash {
          to { stroke-dashoffset: -20; }
        }
        @keyframes directorPulse {
          0%, 100% {
            filter: drop-shadow(0 0 2px rgba(232,197,71,0.2));
            stroke-width: 1.5;
          }
          50% {
            filter: drop-shadow(0 0 6px rgba(232,197,71,0.4));
            stroke-width: 2;
          }
        }
        @keyframes directorBreath {
          0%, 100% { opacity: 0.15; }
          50% { opacity: 0.3; }
        }
        @keyframes dataEdgePulse {
          0%, 100% { filter: drop-shadow(0 0 3px currentColor); }
          50% { filter: drop-shadow(0 0 8px currentColor); }
        }

        /* ═══ 节点优化 ═══ */
        .pipeline-canvas .react-flow__node {
          transition: filter 0.3s ease, transform 0.2s ease;
        }
        .pipeline-canvas .react-flow__node:hover {
          filter: brightness(1.04);
        }
      `}</style>
    </div>
  );
}
