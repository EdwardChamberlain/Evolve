/** What the page is currently showing. Everything here can change while it is open. */
import type { Mesh, Object3D, Scene } from 'three';
import type { Comment, PendingAnchor, HoverPoint } from './comment-types';
import { PART_REVIEW, VIEWER_CONFIG } from './payload';
import type { ModelRole, ViewerConfig, ViewerMode } from './payload';

type Model = Object3D | null;

export const state = {
  activeViewerConfig: VIEWER_CONFIG as ViewerConfig | null,
  currentMode: null as ViewerMode | null,
  lastNonSpecMode: null as ViewerMode | null,
  splitMode: false,
  viewerReady: false,
  hostConnectionState: 'live' as string,

  currentScene: null as unknown as Scene,
  reviewModelA: null as Model,
  reviewModelB: null as Model,
  reviewSplitModelA: null as Model,
  reviewSplitModelB: null as Model,
  overlayModelA: null as Model,
  overlayModelB: null as Model,

  overlayPinTarget: 'b' as ModelRole,
  reviewComments: [] as Comment[],
  reviewCommentsFingerprint: '',
  reviewCommentLoadError: false,
  reviewWrites: 0,
  commentPlacement: null as 'surface' | null,
  pendingCommentAnchor: null as PendingAnchor | null,
  selectedCommentId: null as string | null,
  editingCommentId: null as string | null,
  commentHoverPoint: null as HoverPoint | null,
};

export const partObjects = new Map<string, Mesh[]>();
export const partObjectsByRole: Record<ModelRole, Map<string, Mesh[]>> = {
  a: new Map(),
  b: new Map(),
};
export const commentPartObjectsByModel = new WeakMap<Object3D, Map<string, Mesh[]>>();
export const partRows = new Map<string, HTMLElement>();
export const groupRows = new Map<string, HTMLElement>();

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
  return state.currentMode !== null && modes.includes(state.currentMode);
}
