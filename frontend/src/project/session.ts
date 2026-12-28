/**
 * Follows the project. It asks the local service what the newest build is and
 * shows that build's viewer in a frame, carrying the engineer's view across.
 */
import { refresh } from '../shared/store';
import { feedbackPolicyLoaded, loadFeedbackPolicy } from './feedback';

export interface Build {
  artifact?: string;
  label?: string;
  message?: string;
  geometry_available?: boolean;
  revision_id?: string | null;
  status?: string;
  version?: number;
  view_id?: string;
  viewer_config?: ViewerUpdate | null;
}

interface ViewerUpdate {
  config_nonce?: string;
}

/** Saved checks and diagnostics of one retained candidate. */
export interface EvidenceView {
  message?: string;
  revision?: string;
  checks?: { title: string; text: string }[];
  diagnostics?: string[];
  notes?: string[];
  accepted?: string;
  comparisonText?: string;
  comparison?: unknown;
}

/** What the service answers at `state`. */
interface ProjectState {
  /** What a view Claude opened is called, while it takes the place of the latest build. */
  active_view?: string | null;
  building?: { label?: string | null; started_at: number } | null;
  project?: string;
  accepted?: Build | null;
  attempt?: Build | null;
  experimental_changes?: boolean;
  latest?: Build | null;
  latest_build?: Build | null;
  pinned_version?: Build | null;
  pinned_view?: Build | null;
  selected?: Build | null;
  viewer_config?: ViewerUpdate | null;
  viewer_config_reset_nonce?: string | null;
}

/** A build that has a frame on the page. */
interface Shown extends Build {
  artifact: string;
  /** The frame's address, which also says what the build is compared with. */
  source: string;
  /** The engineer asked for this comparison, so open it side by side. */
  showComparison?: boolean;
  element: HTMLIFrameElement;
  activity?: Activity;
  ready?: boolean;
  snapshotBlobUrl?: string | null;
  snapshotCaching?: boolean;
  timer?: number;
}

/** One row of the revisions list (see agentcad/viewer/revisions.py). */
export interface Revision {
  id: string;
  kind: 'build' | 'candidate';
  label: string;
  page: string;
  latest: boolean;
  version?: number;
  approved?: boolean;
  created?: string | null;
  source?: string | null;
}

/** Whose turn it is, as the viewer reports it from the comments. */
interface Activity {
  drafts: number;
  forEngineer: number;
  forClaude: number;
  /** Sent comments Claude has not received and is not waiting for. */
  unseen: number;
  exporting: string | null;
  comparedVersion: number | null;
}

const frames = document.getElementById('frames')!;
const token = location.pathname.split('/')[2];
const client = crypto.randomUUID();
const OFFLINE_GRACE_FAILURES = 3;
const OFFLINE_BACKOFF_MS = [1000, 1000, 2000, 5000, 15000];
let current: Shown | null = null, pending: Shown | null = null;
let latestState: ProjectState | null = null;
let connectionState: 'live' | 'offline' | 'archived' = 'live';
let archivedReason = '';
let missingViewerReason = '';
let consecutiveFailures = 0;
let pollTimer: number | null = null;
let pollInFlight = false;
let restoreWarning = '';
let lastAppliedConfigNonce: string | null = null;
let lastAppliedResetNonce: string | null | undefined;
const address = new URL(location.href).searchParams;
let pinnedRevision = address.get('revision');
let pinnedView = address.get('view');
let pinnedVersion = address.get('version');
let against = /^\d+$/.test(address.get('against') ?? '') ? Number(address.get('against')) : null;
/** The newest build was chosen over Claude's view: still follow later builds. */
let pinnedToNewest = false;
let comparisonRequested = false;
let revisions: Revision[] = [];
let revisionsKey: string | null = null;
let activity: Activity | null = null;
let approvalError = '';
/** Kept until the engineer chooses something else to look at. */
let comparisonError = '';
let evidenceOpen = false;
let evidenceView: EvidenceView = { message: 'Loading saved checks…' };
let evidenceKey: string | null = null;
let evidenceInFlight: string | null = null, evidenceSequence = 0;

function acceptedIdentity(value: Build | null | undefined) {
  return JSON.stringify([value?.revision_id ?? null, value?.version ?? null]);
}

function evidenceContext() {
  return JSON.stringify([latestState?.selected?.revision_id, latestState?.selected?.status,
    pinnedRevision, acceptedIdentity(latestState?.accepted)]);
}

/** Changes what the page is pinned to, in the address too so it can be shared. */
function repin(next: { revision?: string | null; version?: string | null; against?: number | null }) {
  pinnedView = null;
  pinnedToNewest = false;
  comparisonError = '';
  pinnedRevision = next.revision ?? null;
  pinnedVersion = next.version ?? null;
  if (next.against !== undefined) against = next.against;
  const url = new URL(location.href);
  for (const [name, value] of Object.entries({ view: null, revision: pinnedRevision, version: pinnedVersion, against })) {
    if (value === null) url.searchParams.delete(name); else url.searchParams.set(name, String(value));
  }
  history.replaceState(null, '', url);
  missingViewerReason = '';
  discardPending('');
  evidenceKey = null;
  refresh();
  triggerPollNow();
}

/** Shows a build. The newest one is followed, so the next build replaces it. */
export function showVersion(version: number) {
  const follow = latestState?.latest_build?.version === version && !latestState.active_view;
  repin({ version: follow ? null : String(version) });
  pinnedToNewest = !follow && latestState?.latest_build?.version === version;
}

export const showRevision = (revision: string) => repin({ revision });
export const followLatest = () => repin({});

/** Puts another build in place of the one shown as Previous. */
export function compareWith(version: number | null) {
  comparisonRequested = version !== null;
  const shown = current?.version;
  if (version !== null && shown && version > shown) {
    // The older of the two is always the one called Previous.
    repin({ version: latestState?.latest_build?.version === version ? null : String(version), against: shown });
  } else repin({ version: pinnedVersion, against: version });
}

export function toggleEvidence() {
  evidenceOpen = !evidenceOpen;
  if (evidenceOpen) loadEvidence();
  refresh();
}

export const exportGif = () => { if (current) send(current, 'agentcad:export-gif'); };
export const sendKey = (key: string) => { if (current) send(current, 'agentcad:key', { key }); };

export async function setApproval(version: number, approved: boolean) {
  approvalError = '';
  try {
    const response = await fetch('review/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-AgentCAD-Review-Token': token },
      body: JSON.stringify({ version, approved }),
    });
    if (!response.ok) throw new Error((await response.json()).message);
    await loadRevisions();
  } catch (error) {
    approvalError = ` — Approval not saved: ${(error as Error).message}`;
  }
  refresh();
}

async function loadRevisions() {
  const response = await fetch('revisions', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
  if (!response.ok) return;
  revisions = (await response.json()).revisions;
  refresh();
}

/** The list changes only with a build, so it is not fetched on every poll. */
function refreshRevisions() {
  const key = JSON.stringify([latestState?.latest_build, latestState?.attempt, latestState?.selected?.revision_id]);
  if (key === revisionsKey) return;
  revisionsKey = key;
  loadRevisions().catch(() => { revisionsKey = null; });
}

async function loadEvidence() {
  const revision = latestState?.selected?.revision_id;
  if (!revision || (pinnedRevision && pinnedRevision !== revision)) return;
  const key = evidenceContext();
  if (key === evidenceKey || key === evidenceInFlight) return;
  const baseline = acceptedIdentity(latestState?.accepted);
  const sequence = ++evidenceSequence;
  evidenceInFlight = key;
  evidenceView = { message: 'Loading saved checks…' };
  try {
    const response = await fetch('evidence/' + revision + '.json', {cache:'no-store', signal:AbortSignal.timeout(4000)});
    if (!response.ok) throw new Error('Saved evidence unavailable');
    const data = await response.json();
    // A late response must not replace evidence for a newer accepted target,
    // including legacy accepted versions that have no retained revision ID.
    if (sequence !== evidenceSequence || key !== evidenceContext()
        || acceptedIdentity(data.accepted) !== baseline) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const checks = (data.checks.results || []).map((check: any) => {
      const observed = check.observed;
      return {
        title: check.check_id + ' — ' + check.state,
        text: observed?.expected_mm !== undefined
          ? `Expected ${observed.expected_mm} mm ± ${observed.tolerance_mm} mm; measured ${observed.measured_mm ?? 'unavailable'} mm.`
          : observed?.reason || (typeof observed === 'object' ? JSON.stringify(observed) : String(observed ?? 'unavailable')),
      };
    });
    evidenceView = {
      revision,
      checks,
      diagnostics: ['message', 'error', 'script_output', 'traceback'].map(name => data.diagnostics[name]).filter(Boolean),
      notes: (data.diagnostics.static_checks ?? []).map((check: { message: string }) => check.message),
      accepted: data.accepted?.revision_id || (data.accepted?.version ? 'v' + data.accepted.version : 'none'),
      comparisonText: data.comparison ? data.notes.join(' ') : 'No retained accepted revision is available for comparison.',
      comparison: data.comparison,
    };
    evidenceKey = key;
  } catch (_) {
    if (sequence === evidenceSequence && key === evidenceContext()) {
      evidenceView = { message: 'Saved evidence unavailable. Retry after checking the retained revision.' };
    }
  } finally {
    if (sequence === evidenceSequence) evidenceInFlight = null;
    refresh();
  }
}

/** The same view as one file that opens without this server. */
function standaloneUrl(item: Shown) {
  return item.artifact.replace(/viewer\.html$/, 'snapshot.html');
}

function snapshotFilename(item: Shown) {
  const raw = (item?.label || (item?.version ? 'v' + item.version : '') || item?.view_id || 'snapshot')
    .toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return `evolve-${raw || 'snapshot'}.html`;
}

function revokeSnapshotBlob(item: Shown | null) {
  if (item?.snapshotBlobUrl) {
    URL.revokeObjectURL(item.snapshotBlobUrl);
    item.snapshotBlobUrl = null;
  }
}

async function cacheSnapshotBlob(item: Shown) {
  if (!item?.artifact || item.snapshotCaching || item.snapshotBlobUrl) return;
  item.snapshotCaching = true;
  try {
    const resp = await fetch(standaloneUrl(item), {cache:'no-store', signal:AbortSignal.timeout(8000)});
    if (!resp.ok) return;
    const html = await resp.text();
    if (current !== item && pending !== item) return;
    revokeSnapshotBlob(item);
    item.snapshotBlobUrl = URL.createObjectURL(new Blob([html], {type:'text/html; charset=utf-8'}));
    refresh();
  } catch (_) {}
  finally {
    item.snapshotCaching = false;
  }
}

/** Where to get the shown model as one file; undefined when it cannot be had. */
function snapshotLink() {
  if (!current?.artifact) return undefined;
  if (connectionState === 'live') return { href: standaloneUrl(current), text: 'Open as a single file' };
  if (!current.snapshotBlobUrl) return undefined;
  return { href: current.snapshotBlobUrl, download: snapshotFilename(current), text: 'Save snapshot (.html)' };
}

function connectionStatusSuffix(liveSuffix: string) {
  if (connectionState === 'offline') return current ? ' — Offline · Static view' : ' — Offline';
  if (connectionState === 'archived') return current ? ' — Archived · Static view' : ' — Project unavailable';
  return liveSuffix;
}

function connectionHelp() {
  if (connectionState === 'offline') {
    return current
      ? 'Live server is offline. The loaded 3D view remains interactive; run "agentcad viewer open" to resume live updates and comments.'
      : 'Live server is offline. Run "agentcad viewer open" to start it.';
  }
  if (connectionState === 'archived') {
    return `${archivedReason || 'Project is no longer available'}. Live updates stopped`
      + (current ? '; the loaded 3D view remains interactive and can be saved as a standalone HTML snapshot.' : '.');
  }
  return undefined;
}

function notifyFrameConnection(targetFrame = current) {
  if (targetFrame?.element?.contentWindow) {
    send(targetFrame, 'agentcad:connection', {state: connectionState});
  }
}

const identity = (item: Build | null | undefined) => item?.revision_id || (item?.version ? 'v' + item.version : 'none');

const CHECK_STATUSES: Record<string, string> = {
  checks_failed: 'blocked by failed checks',
  checks_pending: 'awaiting checks',
  checks_unavailable: 'blocked by unavailable checks',
  not_promoted: 'not accepted; selection or evidence changed',
  staged: 'staged; checks passed',
};

function workingStatus() {
  const selected = latestState?.selected, shown = current;
  const older = Boolean(shown && shown.revision_id !== selected?.revision_id);
  return {
    text: `${pinnedRevision ? 'Pinned' : 'Working'} — ${selected?.status || 'Checking'} · ${selected?.label || ''} · ${identity(selected)}`
      + ` — ${older ? 'Showing older geometry' : 'Showing'} ${identity(shown)}`
      + ` — Accepted deliverable: ${identity(latestState?.accepted)}`
      + (selected?.geometry_available === false ? ' — Candidate has no usable geometry; see diagnostics' : '')
      + connectionStatusSuffix(latestState?.latest?.artifact !== shown?.artifact ? ' — Loading candidate…' : '')
      + (selected?.message ? ' — ' + selected.message : '') + restoreWarning,
    warning: older || ['Failed', 'Unavailable', 'Not accepted'].includes(selected?.status ?? ''),
  };
}

/** One line saying what is on screen and whether it is the newest. */
function describeStatus(): { text: string; warning: boolean } {
  if (missingViewerReason && connectionState === 'live') {
    return { text: `${missingViewerReason} — Choose another revision, or follow the latest build.`, warning: true };
  }
  if (latestState?.experimental_changes) return workingStatus();
  if (pinnedView) {
    const item = current || latestState?.pinned_view;
    return {
      text: (item ? `Viewing ${item.label || item.view_id}` : 'Loading view…') + connectionStatusSuffix('') + restoreWarning,
      warning: Boolean(restoreWarning),
    };
  }
  if (pinnedVersion) {
    const item = current || latestState?.pinned_version;
    return {
      text: (item ? `Showing ${identity(item)} · ${item.label}` : `Loading v${pinnedVersion}…`)
        + connectionStatusSuffix(' — Pinned version') + restoreWarning,
      warning: Boolean(restoreWarning),
    };
  }
  const attempt = latestState?.attempt;
  const failed = Boolean(attempt && attempt.status !== 'success');
  const label = !current ? 'Waiting for a completed viewer'
    : current.revision_id ? `Showing retained revision ${current.revision_id}`
    : current.view_id ? `Viewing ${current.label || current.view_id}`
    : `Showing v${current.version} · ${current.label}`;
  const newer = Boolean(latestState?.latest?.artifact && sourceOf(latestState.latest) !== current?.source);
  const checkStatus = CHECK_STATUSES[attempt?.status ?? ''];
  const suffix = attempt?.status === 'preview_unavailable' ? ' — Latest build succeeded; preview unavailable'
    : attempt?.status === 'accepted_without_viewer' ? ` — Accepted ${attempt?.label}; showing previous model. Open the accepted STEP to review.`
    : checkStatus ? ` — Latest edit ${checkStatus} (${attempt?.label || 'unlabeled'}); keeping last accepted model`
    : failed ? ` — Latest build failed (${attempt?.label || 'unlabeled'}); keeping last good model`
    : newer ? ' — Loading latest build…' : ' — Up to date';
  return { text: label + connectionStatusSuffix(suffix) + restoreWarning, warning: failed || Boolean(restoreWarning) };
}

export type Turn = { text: string; tone: 'you' | 'claude' | 'done' | 'failed' | 'off' };

/** Whose move it is. */
function describeTurn(approved: boolean): Turn {
  if (connectionState === 'offline') return { text: 'Offline', tone: 'off' };
  if (connectionState === 'archived') return { text: 'Archived', tone: 'off' };
  if (latestState?.building) return { text: 'Claude is building', tone: 'claude' };
  const attempt = latestState?.attempt?.status;
  if (attempt === 'failed') return { text: 'Build failed', tone: 'failed' };
  if (activity?.unseen) return { text: 'Claude hasn’t seen this', tone: 'you' };
  if (!current || activity?.forClaude) return { text: 'Waiting for Claude', tone: 'claude' };
  if (activity?.drafts || activity?.forEngineer || !approved) return { text: 'Waiting for you', tone: 'you' };
  return { text: 'Approved', tone: 'done' };
}

/** Everything the header and the revisions list show. */
export function snapshotOfPage() {
  const latest = revisions.find(item => item.latest);
  const shownVersion = current && !current.view_id && !current.revision_id ? current.version ?? null : null;
  const shown = revisions.find(item => item.version === shownVersion && shownVersion !== null);
  const status = describeStatus();
  return {
    project: latestState?.project ?? '',
    failure: connectionState === 'live' && latestState?.attempt?.status === 'failed' ? latestState.attempt : null,
    status: status.text + comparisonError + approvalError,
    warning: status.warning || Boolean(comparisonError || approvalError),
    help: connectionHelp(),
    turn: describeTurn(Boolean((shown ?? latest)?.approved)),
    connection: connectionState,
    live: connectionState === 'live',
    building: latestState?.building ?? null,
    revisions,
    shown,
    shownVersion,
    shownRevision: current?.revision_id ?? null,
    shownView: current?.view_id ? current.label || 'Claude’s view' : null,
    activeView: latestState?.active_view ?? null,
    pinned: Boolean(pinnedRevision || pinnedView || pinnedVersion),
    compared: activity?.comparedVersion ?? null,
    against,
    exporting: activity?.exporting ?? null,
    snapshot: snapshotLink(),
    step: shownVersion && connectionState === 'live' ? `artifacts/${shownVersion}/model.step` : undefined,
    experimental: Boolean(latestState?.experimental_changes),
    pinnedRevision,
    selected: latestState?.selected ?? null,
    accepted: latestState?.accepted ?? null,
    evidence: evidenceOpen && latestState?.experimental_changes ? evidenceView : null,
  };
}

/** The frame address of a build, including any chosen comparison. */
function sourceOf(item: Build) {
  const compare = against !== null && item.artifact?.startsWith('artifacts/') && (item.version ?? 0) > against;
  return `${item.artifact}?live=1${compare ? `&against=${against}` : ''}`;
}

function send(frame: Shown, type: string, extra: object = {}) {
  frame.element.contentWindow?.postMessage({type, ...extra}, location.origin);
}

function discardPending(message: string) {
  if (!pending) return;
  clearTimeout(pending.timer);
  revokeSnapshotBlob(pending);
  pending.element.remove(); pending = null;
  restoreWarning = message; refresh();
}

function load(latest: Build & { artifact: string }) {
  const element = document.createElement('iframe');
  element.className = 'pending'; element.title = latest.version ? `Version ${latest.version}` : (latest.label || latest.view_id || 'Model viewer');
  const item: Shown = {...latest, element, source: sourceOf(latest), showComparison: comparisonRequested};
  comparisonRequested = false;
  pending = item;
  item.timer = window.setTimeout(() => discardPending(' — Preview did not load; retrying'), 45000);
  element.src = item.source;
  frames.appendChild(element);
  cacheSnapshotBlob(item);
}

function maybeApplyViewerConfig() {
  if (!current || pending) return;
  const cfg = latestState?.viewer_config;
  const resetNonce = latestState?.viewer_config_reset_nonce || null;
  if (lastAppliedResetNonce === undefined) {
    lastAppliedResetNonce = resetNonce;
  }
  if (!cfg || !cfg.config_nonce) {
    const freshReset = Boolean(resetNonce && resetNonce !== lastAppliedResetNonce);
    if (lastAppliedConfigNonce !== null || freshReset) {
      send(current, 'agentcad:configure', {config: null, reset: true});
    }
    return;
  }
  if (cfg.config_nonce === lastAppliedConfigNonce) return;
  send(current, 'agentcad:configure', {config: cfg, reset: false});
}

window.addEventListener('message', event => {
  if (event.origin !== location.origin) return;
  const data = event.data || {};
  const fromCurrent = current && event.source === current.element.contentWindow;
  if (data.type === 'agentcad:activity' && (fromCurrent || (pending && event.source === pending.element.contentWindow))) {
    const frame = fromCurrent ? current! : pending!;
    frame.activity = data;
    if (fromCurrent) activity = data;
    refresh();
    return;
  }
  if (fromCurrent && data.type === 'agentcad:configured') {
    if (data.busy) {
      restoreWarning = ' — ' + (data.busyReason || 'Finish current action to apply viewer update');
      refresh(); return;
    }
    lastAppliedConfigNonce = data.reset
      ? null
      : (data.nonce || latestState?.viewer_config?.config_nonce || lastAppliedConfigNonce);
    if (data.reset) {
      lastAppliedResetNonce = latestState?.viewer_config_reset_nonce || null;
    }
    restoreWarning = Array.isArray(data.warnings) && data.warnings.length ? ' — ' + data.warnings[0] : '';
    refresh();
    return;
  }
  if (!pending) return;
  const fromPending = event.source === pending.element.contentWindow;
  if (fromPending && data.type === 'agentcad:ready') {
    pending.ready = true;
    clearTimeout(pending.timer);
    if (current) send(current, 'agentcad:capture');
    else send(pending, 'agentcad:restore', {state:null, handoff: Boolean(pending.view_id)});
  } else if (fromCurrent && data.type === 'agentcad:state') {
    if (data.busy) {
      restoreWarning = ' — ' + (data.busyReason || 'Waiting for GIF export');
      refresh(); return;
    }
    send(pending, 'agentcad:restore', {
      state: pending.showComparison
        ? { ...data.state, mode: 'side-by-side', tool: 'compare', refit: data.state?.mode !== 'side-by-side' } : data.state,
      handoff: Boolean(pending.view_id || current?.view_id),
    });
  } else if (fromPending && data.type === 'agentcad:restored') {
    const old = current;
    current = pending; pending = null;
    activity = current.activity ?? null;
    clearTimeout(current.timer);
    current.element.classList.remove('pending');
    if (old) {
      revokeSnapshotBlob(old);
      old.element.remove();
    }
    cacheSnapshotBlob(current);
    notifyFrameConnection(current);
    if (current.viewer_config?.config_nonce) {
      lastAppliedConfigNonce = current.viewer_config.config_nonce;
    } else if (!latestState?.viewer_config) {
      lastAppliedConfigNonce = null;
    }
    restoreWarning = data.fallback ? ' — Previous mode unavailable; showing current model' : '';
    refresh();
    maybeApplyViewerConfig();
  } else if (fromPending && data.type === 'agentcad:load-error') {
    if (against !== null && pending.source.includes('&against=')) {
      const missing = against;
      compareWith(null);
      comparisonError = ` — v${missing} cannot be compared; showing the usual comparison`;
      refresh();
    } else discardPending(' — Preview did not load; keeping last good model');
  }
});

function schedulePoll(delayMs: number) {
  if (connectionState === 'archived' || missingViewerReason) return;
  if (pollTimer !== null) clearTimeout(pollTimer);
  pollTimer = window.setTimeout(() => {
    pollTimer = null;
    poll();
  }, delayMs);
}

function triggerPollNow({ allowArchived = false } = {}) {
  if ((connectionState === 'archived' && !allowArchived) || missingViewerReason || pollInFlight) return;
  if (pollTimer !== null) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  poll({ allowArchived });
}

async function poll({ allowArchived = false } = {}) {
  if (pollInFlight || (connectionState === 'archived' && !allowArchived) || missingViewerReason) return;
  pollInFlight = true;
  let nextDelay = document.hidden ? 10000 : 1000;
  const prevConnectionState = connectionState;
  try {
    const requestedPin = pinnedRevision;
    const requestedView = pinnedView;
    const requestedVersion = pinnedVersion;
    const query = 'state?client=' + client
      + (requestedView ? '&view=' + encodeURIComponent(requestedView) : '')
      + (!requestedView && requestedVersion ? '&version=' + encodeURIComponent(requestedVersion) : '')
      + (!requestedView && !requestedVersion && requestedPin ? '&revision=' + encodeURIComponent(requestedPin) : '');
    const response = await fetch(query, {cache:'no-store', signal:AbortSignal.timeout(4000)});
    if (response.status === 403 || response.status === 404) {
      const errBody = await response.json().catch(() => ({}));
      if (response.status === 404 && errBody?.error === 'Unknown viewer') {
        connectionState = 'live';
        archivedReason = '';
        consecutiveFailures = 0;
        missingViewerReason = requestedVersion
          ? `Version v${requestedVersion} was not found`
          : (requestedView ? `View ${requestedView} was not found` : 'Requested viewer was not found');
        refreshRevisions();
        refresh();
        if (prevConnectionState !== connectionState) notifyFrameConnection();
        return;
      }
      connectionState = 'archived';
      archivedReason = errBody?.error || 'Project is no longer available';
      missingViewerReason = '';
      consecutiveFailures = 0;
      try { navigator.sendBeacon('leave', JSON.stringify({client})); } catch (_) {}
      refresh();
      if (prevConnectionState !== connectionState) notifyFrameConnection();
      return;
    }
    if (!response.ok) throw new Error('unavailable');
    const result: ProjectState = await response.json();
    if (requestedPin !== pinnedRevision || requestedView !== pinnedView || requestedVersion !== pinnedVersion) {
      nextDelay = 0;
    } else {
      const wasOffline = connectionState !== 'live';
      latestState = result;
      connectionState = 'live';
      archivedReason = '';
      missingViewerReason = '';
      consecutiveFailures = 0;
      if (pinnedToNewest && (result.latest_build?.version ?? 0) > Number(pinnedVersion)) {
        setTimeout(followLatest);
      }
      refreshRevisions();
      if (evidenceOpen) loadEvidence();
      if (wasOffline && !feedbackPolicyLoaded()) loadFeedbackPolicy();
      const latest = result.latest?.artifact ? { ...result.latest, artifact: result.latest.artifact } : null;
      if (pending && latest && pending.source !== sourceOf(latest)) discardPending('');
      if (latest && sourceOf(latest) !== current?.source && !pending) load(latest);
      else if (pending?.ready && current) send(current, 'agentcad:capture');
      else maybeApplyViewerConfig();
      if (current && !current.snapshotBlobUrl && !current.snapshotCaching) cacheSnapshotBlob(current);
    }
  } catch (_) {
    if (document.hidden) {
      nextDelay = 15000;
    } else {
      consecutiveFailures += 1;
      if (consecutiveFailures >= OFFLINE_GRACE_FAILURES) {
        connectionState = 'offline';
      }
      const idx = Math.min(consecutiveFailures - 1, OFFLINE_BACKOFF_MS.length - 1);
      nextDelay = OFFLINE_BACKOFF_MS[Math.max(0, idx)];
    }
  } finally {
    pollInFlight = false;
  }
  refresh();
  if (prevConnectionState !== connectionState) notifyFrameConnection();
  schedulePoll(nextDelay);
}

export function startSession() {
  loadFeedbackPolicy();
  poll();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (connectionState === 'live') consecutiveFailures = 0;
      loadRevisions().catch(() => {}); // Another tab may have approved something.
      triggerPollNow({ allowArchived: true });
    }
  });

  window.addEventListener('online', () => triggerPollNow());

  window.addEventListener('pagehide', () => {
    revokeSnapshotBlob(pending);
    revokeSnapshotBlob(current);
    navigator.sendBeacon('leave', JSON.stringify({client}));
  });
}
