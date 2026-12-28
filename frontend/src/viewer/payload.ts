/**
 * The data this page shows.
 *
 * A snapshot carries it inside the page. The live service sends the same page
 * without it and answers `data.json` next to the page's own address.
 */
import type { PartGroup, ViewerPayload } from './payload.types';

export type Part = ViewerPayload['parts'][number];
export type { PartGroup, ViewerPayload };
export type { ViewerConfig, ViewerContext, ViewerMode, ModelRole } from './payload.types';

/** Evidence JSON comes from several commands; each panel reads its own part. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Evidence = any;

export async function readPayload(): Promise<ViewerPayload> {
  const embedded = JSON.parse(document.getElementById('viewer-payload')?.textContent || 'null');
  if (embedded) return embedded;
  const response = await fetch(`data.json${location.search}`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Viewer data request failed (${response.status})`);
  return response.json();
}

function reportMissingData(error: unknown): never {
  if (parent !== window && location.protocol !== 'file:') {
    parent.postMessage({ type: 'agentcad:load-error' }, location.origin);
  }
  const message = document.createElement('p');
  message.setAttribute('role', 'alert');
  message.style.cssText = 'position:fixed;inset:40% 0 auto;text-align:center';
  message.textContent = 'This model could not be loaded. Reopen it with `agentcad viewer open`.';
  document.body.append(message);
  throw error;
}

export const payload = await readPayload().catch(reportMissingData);

const { models, images } = payload;
export const MODEL_A_URL = models.a.url;
export const MODEL_B_URL = models.b?.url ?? '';
export const LABEL_A = models.a.label;
export const LABEL_B = models.b?.label ?? '';
export const PREVIEW_PNG_URL = images.preview ?? '';
export const DIFF_SIDE_PNG_URL = images.diff_side ?? '';
export const DIFF_OVERLAY_PNG_URL = images.diff_overlay ?? '';
export const DIFF_VOLUME_PNG_URL = images.diff_volume ?? '';
export const DEFAULT_MODE = payload.default_mode;
export const PARTS_MODEL = payload.parts_model;
export const PARTS = payload.parts;
export const PREVIOUS_PARTS = payload.previous_parts;
export const PART_CHANGES = payload.part_changes;
export const GROUPS = payload.groups;
export const REVIEW: Evidence = payload.review;
export const PART_REVIEW = payload.part_review;
export const VIEWER_CONTEXT = payload.context;
export const VIEWER_CONFIG = payload.config;

/** Every part a comment can refer to; the current name wins over the previous one. */
export const COMMENT_PARTS = [
  ...new Map([...PREVIOUS_PARTS, ...PARTS].map(part => [part.id, part])).values(),
];

export const hasB = MODEL_B_URL.length > 0;
export const liveProject =
  parent !== window && new URLSearchParams(location.search).get('live') === '1';
export const hasAgentImgs = Boolean(
  PREVIEW_PNG_URL || DIFF_SIDE_PNG_URL || DIFF_OVERLAY_PNG_URL || DIFF_VOLUME_PNG_URL,
);
export const hasAgentView = hasAgentImgs || Boolean(PART_REVIEW);
export const hasParts = PARTS.length > 0;
export const hasPartsView = hasParts || Boolean(PART_CHANGES) || (hasB && PREVIOUS_PARTS.length > 0);
export const hasGroups = GROUPS.length > 0;
export const hasReview = Boolean(
  REVIEW && (REVIEW.measure || REVIEW.check_spec || REVIEW.change_receipt),
);
export const singleModelRole = REVIEW?.change_receipt ? 'Retained' : 'Current';
