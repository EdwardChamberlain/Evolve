/** What the page is currently showing. Everything here can change while it is open. */
import type { Mesh, Object3D, Scene, Vector3 } from 'three';
import type { CheckRow } from './check-types';
import type { Comment, PendingAnchor, HoverPoint } from './comment-types';
import { PART_REVIEW, VIEWER_CONFIG, hasB } from './payload';
import type { ModelRole, ViewerConfig, ViewerMode } from './payload';

/** What the viewport draws. */
export type View = 'single-a' | 'single-b' | 'side-by-side' | 'overlay';
/** What the inspector shows beside it. */
export type Tab = 'parts' | 'changes' | 'checks' | 'comments';
/** The toolbar button whose options are open. */
export type Tool = 'compare' | 'section' | 'measure';

type Model = Object3D | null;

export interface MeasuredPoint {
  /** Position in the scene, for drawing. */
  world: Vector3;
  /** Position in CAD coordinates, in mm. */
  cad: number[];
  role: ModelRole;
}

export const state = {
  activeViewerConfig: VIEWER_CONFIG as ViewerConfig | null,
  currentMode: (hasB ? 'single-b' : 'single-a') as View,
  tab: (hasB ? 'changes' : 'parts') as Tab,
  inspectorOpen: true,
  tool: null as Tool | null,
  handoff: null as ViewerConfig['handoff'] | null,
  activeCheck: null as CheckRow | null,
  panning: false,
  rotating: false,
  /** Percent complete while an animation is being exported. */
  exporting: null as string | null,
  /** Set once the engineer or Claude has aimed the camera, so resizing leaves it alone. */
  cameraAimed: false,
  splitMode: false,
  viewerReady: false,
  loadFailed: false,
  hostConnectionState: 'live' as string,

  currentScene: null as unknown as Scene,
  reviewModelA: null as Model,
  reviewModelB: null as Model,
  reviewSplitModelA: null as Model,
  reviewSplitModelB: null as Model,
  overlayModelA: null as Model,
  overlayModelB: null as Model,

  overlay: {
    a: { visible: true, opacity: 45 },
    b: { visible: true, opacity: 75 },
  },
  overlayPinTarget: 'b' as ModelRole,

  measuring: false,
  measured: [] as MeasuredPoint[],

  reviewComments: [] as Comment[],
  reviewCommentsFingerprint: '',
  /** Whether Claude is waiting to be woken by what the engineer sends. */
  reviewListening: false,
  reviewCommentLoadError: false,
  reviewWrites: 0,
  commentPlacement: null as 'surface' | null,
  pendingCommentAnchor: null as PendingAnchor | null,
  selectedCommentId: null as string | null,
  editingCommentId: null as string | null,
  commentHoverPoint: null as HoverPoint | null,
  commentText: '',
  commentStatus: '',
  replyTexts: {} as Record<string, string>,
};

/** Every copy of a model that some view draws. */
export function drawnModels() {
  return [
    state.reviewModelA, state.reviewModelB, state.reviewSplitModelA,
    state.reviewSplitModelB, state.overlayModelA, state.overlayModelB,
  ].filter(model => model !== null);
}

export const partObjects = new Map<string, Mesh[]>();
export const partObjectsByRole: Record<ModelRole, Map<string, Mesh[]>> = {
  a: new Map(),
  b: new Map(),
};
export const commentPartObjectsByModel = new WeakMap<Object3D, Map<string, Mesh[]>>();

export const partState = {
  selected: PART_REVIEW?.selected || PART_REVIEW?.focus || null,
  focus: PART_REVIEW?.focus || null,
  hidden: new Set<string>(PART_REVIEW?.hidden),
  isolated: new Set<string>(PART_REVIEW?.isolated),
  ghostRest: Boolean(PART_REVIEW?.ghost_rest),
};

export type Axis = 'x' | 'y' | 'z';

export const sectionState = {
  enabled: false,
  axis: 'x' as Axis,
  offset_mm: 0,
  flip: false,
  offsetInitialized: false,
};

export function modeIs(...modes: ViewerMode[]): boolean {
  return modes.includes(state.currentMode);
}

export function commentsOpen() {
  return state.inspectorOpen && state.tab === 'comments';
}
