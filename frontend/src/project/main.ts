/**
 * The live project page. It asks the local service what the newest build is and
 * shows that build's viewer in a frame, carrying the engineer's view across.
 */
import './styles.css';
import { byId } from '../viewer/dom';
import { feedbackPolicyLoaded, loadFeedbackPolicy } from './feedback';

interface Build {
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

/** What the service answers at `state`. */
interface ProjectState {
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
  element: HTMLIFrameElement;
  ready?: boolean;
  snapshotBlobUrl?: string | null;
  snapshotCaching?: boolean;
  timer?: number;
}

loadFeedbackPolicy();
const status = byId('status');
const frames = byId('frames');
const snapshot = byId<HTMLAnchorElement>('snapshot');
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
let pinnedRevision = new URL(location.href).searchParams.get('revision');
let pinnedView = new URL(location.href).searchParams.get('view');
let pinnedVersion = new URL(location.href).searchParams.get('version');
let evidenceKey: string | null = null;
let evidenceInFlight: string | null = null, evidenceSequence = 0;

function acceptedIdentity(value: Build | null | undefined) {
  return JSON.stringify([value?.revision_id ?? null, value?.version ?? null]);
}

function evidenceContext() {
  return JSON.stringify([latestState?.selected?.revision_id, latestState?.selected?.status,
    pinnedRevision, acceptedIdentity(latestState?.accepted)]);
}

const pin = byId('pin'), follow = byId('follow');
const accepted = byId<HTMLAnchorElement>('accepted');
const latestBuildLink = byId<HTMLAnchorElement>('latest-build');
const evidenceToggle = byId('evidence-toggle');
const evidencePanel = byId('evidence-panel');

function setPin(revision: string | null) {
  pinnedRevision = revision;
  const url = new URL(location.href);
  if (revision) url.searchParams.set('revision', revision); else url.searchParams.delete('revision');
  history.replaceState(null, '', url);
  discardPending(''); evidenceKey = null; showStatus();
}
pin.onclick = () => { if (current?.revision_id) setPin(current.revision_id); };
follow.onclick = () => setPin(null);

evidenceToggle.onclick = () => { evidencePanel.hidden = !evidencePanel.hidden; if (!evidencePanel.hidden) loadEvidence(); };

async function loadEvidence() {
  const revision = latestState?.selected?.revision_id;
  if (!revision || (pinnedRevision && pinnedRevision !== revision)) return;
  const key = evidenceContext();
  if (key === evidenceKey || key === evidenceInFlight) return;
  const baseline = acceptedIdentity(latestState?.accepted);
  const sequence = ++evidenceSequence;
  evidenceInFlight = key;
  const container = byId('evidence-content');
  container.textContent = 'Loading saved checks…';
  try {
    const response = await fetch('evidence/' + revision + '.json', {cache:'no-store', signal:AbortSignal.timeout(4000)});
    if (!response.ok) throw new Error('Saved evidence unavailable');
    const data = await response.json();
    // A late response must not replace evidence for a newer accepted target,
    // including legacy accepted versions that have no retained revision ID.
    if (sequence !== evidenceSequence || key !== evidenceContext()
        || acceptedIdentity(data.accepted) !== baseline) return;
    container.textContent = '';
    const text = (tag: string, value: string) => { const node = document.createElement(tag); node.textContent = value; container.appendChild(node); };
    text('p', 'Revision ' + revision + '. Viewing does not accept this candidate.');
    for (const check of data.checks.results || []) {
      const observed = check.observed;
      text('strong', check.check_id + ' — ' + check.state);
      text('p', observed?.expected_mm !== undefined
        ? `Expected ${observed.expected_mm} mm ± ${observed.tolerance_mm} mm; measured ${observed.measured_mm ?? 'unavailable'} mm.`
        : observed?.reason || (typeof observed === 'object' ? JSON.stringify(observed) : String(observed ?? 'unavailable')));
    }
    text('h3', 'Diagnostics');
    for (const name of ['message','error','script_output','traceback']) {
      if (data.diagnostics[name]) text('pre', data.diagnostics[name]);
    }
    if (data.diagnostics.static_checks?.length) {
      for (const check of data.diagnostics.static_checks) text('p', check.message);
    }
    const acceptedLabel = data.accepted?.revision_id || (data.accepted?.version ? 'v' + data.accepted.version : 'none');
    text('h3', 'Compared with accepted ' + acceptedLabel);
    text('p', data.comparison ? data.notes.join(' ') : 'No retained accepted revision is available for comparison.');
    if (data.comparison) { const details = document.createElement('details'); const title = document.createElement('summary'); title.textContent = 'Saved measurement and check differences'; details.appendChild(title); const pre = document.createElement('pre'); pre.textContent = JSON.stringify(data.comparison, null, 2); details.appendChild(pre); container.appendChild(details); }
    evidenceKey = key;
  } catch (_) {
    if (sequence === evidenceSequence && key === evidenceContext()) {
      container.textContent = 'Saved evidence unavailable. Retry after checking the retained revision.';
    }
  } finally {
    if (sequence === evidenceSequence) evidenceInFlight = null;
  }
}

/** The same view as one file that opens without this server. */
function standaloneUrl(item: Shown) {
  return item.artifact.replace(/viewer\.html$/, 'snapshot.html');
}

function snapshotFilename(item: Shown) {
  const raw = (item?.label || (item?.version ? 'v' + item.version : '') || item?.view_id || 'snapshot')
    .toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return `agentcad-${raw || 'snapshot'}.html`;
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
    if (current === item) syncSnapshotLink();
  } catch (_) {}
  finally {
    item.snapshotCaching = false;
  }
}

function syncSnapshotLink() {
  if (!current?.artifact) {
    snapshot.hidden = true;
    return;
  }
  if (connectionState === 'live') {
    snapshot.hidden = false;
    snapshot.textContent = 'Version snapshot ↗';
    snapshot.href = standaloneUrl(current);
    snapshot.target = '_blank';
    snapshot.rel = 'noopener';
    snapshot.removeAttribute('download');
    snapshot.title = 'Open standalone static snapshot in a new tab';
    return;
  }
  if (current.snapshotBlobUrl) {
    snapshot.hidden = false;
    snapshot.textContent = 'Save snapshot (.html)';
    snapshot.href = current.snapshotBlobUrl;
    snapshot.removeAttribute('target');
    snapshot.removeAttribute('rel');
    snapshot.setAttribute('download', snapshotFilename(current));
    snapshot.title = 'Download the loaded standalone HTML snapshot (works offline)';
  } else {
    snapshot.hidden = true;
  }
}

function connectionStatusSuffix(liveSuffix: string) {
  if (connectionState === 'offline') return current ? ' — Offline · Static view' : ' — Offline';
  if (connectionState === 'archived') return current ? ' — Archived · Static view' : ' — Project unavailable';
  return liveSuffix;
}

function applyConnectionMeta(isWarning: boolean) {
  status.dataset.connectionState = connectionState;
  status.classList.toggle('warning', Boolean(isWarning));
  status.classList.toggle('static-mode', connectionState !== 'live' && !isWarning);
  if (connectionState === 'offline') {
    status.title = current
      ? 'Live server is offline. The loaded 3D view remains interactive; run "agentcad viewer open" to resume live updates and comments.'
      : 'Live server is offline. Run "agentcad viewer open" to start it.';
  } else if (connectionState === 'archived') {
    status.title = current
      ? `${archivedReason || 'Project is no longer available'}. Live updates stopped; the loaded 3D view remains interactive and can be saved as a standalone HTML snapshot.`
      : `${archivedReason || 'Project is no longer available'}. Live updates stopped.`;
  } else {
    status.removeAttribute('title');
  }
}

function notifyFrameConnection(targetFrame = current) {
  if (targetFrame?.element?.contentWindow) {
    send(targetFrame, 'agentcad:connection', {state: connectionState});
  }
}

function showStatus() {
  if (missingViewerReason && connectionState === 'live') {
    document.body.classList.remove('experimental');
    pin.hidden = follow.hidden = accepted.hidden = evidenceToggle.hidden = true;
    evidencePanel.hidden = true;
    latestBuildLink.href = location.pathname;
    latestBuildLink.hidden = false;
    status.textContent = `${missingViewerReason} — Open Latest build to view the active project.`;
    status.dataset.connectionState = 'live';
    status.classList.add('warning');
    status.classList.remove('static-mode');
    status.title = 'This pinned version or view does not exist in the current project.';
    return;
  }
  if (latestState?.experimental_changes) {
    document.body.classList.add('experimental');
    const selected = latestState.selected, shown = current;
    const target = latestState.latest;
    pin.hidden = !shown?.revision_id || Boolean(pinnedRevision);
    follow.hidden = !pinnedRevision;
    accepted.hidden = !latestState.accepted?.revision_id;
    accepted.href = '?revision=' + (latestState.accepted?.revision_id ?? '');
    evidenceToggle.hidden = !selected?.revision_id;
    const identity = (item: Build | null | undefined) => item?.revision_id || (item?.version ? 'v' + item.version : 'none');
    const older = shown && shown.revision_id !== selected?.revision_id;
    status.textContent = `${pinnedRevision ? 'Pinned' : 'Working'} — ${selected?.status || 'Checking'} · ${selected?.label || ''} · ${identity(selected)}`
      + ` — ${older ? 'Showing older geometry' : 'Showing'} ${identity(shown)}`
      + ` — Accepted deliverable: ${identity(latestState.accepted)}`
      + (selected?.geometry_available === false ? ' — Candidate has no usable geometry; see diagnostics' : '')
      + connectionStatusSuffix(target?.artifact !== shown?.artifact ? ' — Loading candidate…' : '')
      + (selected?.message ? ' — ' + selected.message : '') + restoreWarning;
    status.dataset.selectedRevision = selected?.revision_id || '';
    status.dataset.displayedRevision = shown?.revision_id || '';
    status.dataset.acceptedRevision = latestState.accepted?.revision_id || '';
    applyConnectionMeta(Boolean(older) || ['Failed','Unavailable','Not accepted'].includes(selected?.status ?? ''));
    if (!evidencePanel.hidden) loadEvidence();
    return;
  }
  document.body.classList.remove('experimental');
  pin.hidden = follow.hidden = accepted.hidden = evidenceToggle.hidden = true;
  evidencePanel.hidden = true;
  if (pinnedView) {
    latestBuildLink.hidden = !latestState?.latest_build || connectionState !== 'live';
    if (!latestBuildLink.hidden) latestBuildLink.href = location.pathname;
    const item = current || latestState?.pinned_view;
    const label = item ? `Viewing ${item.label || item.view_id}` : 'Loading view…';
    status.textContent = label + connectionStatusSuffix(' — Live comments enabled') + restoreWarning;
    applyConnectionMeta(Boolean(restoreWarning));
    return;
  }
  if (pinnedVersion) {
    latestBuildLink.hidden = !latestState?.latest_build || latestState.latest_build.version === Number(pinnedVersion) || connectionState !== 'live';
    if (!latestBuildLink.hidden) latestBuildLink.href = location.pathname;
    const item = current || latestState?.pinned_version;
    const label = item ? `Showing v${item.version} · ${item.label}` : `Loading v${pinnedVersion}…`;
    status.textContent = label + connectionStatusSuffix(' — Pinned version') + restoreWarning;
    applyConnectionMeta(Boolean(restoreWarning));
    return;
  }
  latestBuildLink.hidden = true;
  const attempt = latestState?.attempt;
  const failed = attempt && attempt.status !== 'success';
  const label = current ? (current.revision_id ? `Showing retained revision ${current.revision_id}` : current.view_id ? `Viewing ${current.label || current.view_id}` : `Showing v${current.version} · ${current.label}`) : 'Waiting for a completed viewer';
  const newer = latestState?.latest?.artifact !== current?.artifact;
  const checkStatuses: Record<string, string> = {
    checks_failed: 'blocked by failed checks',
    checks_pending: 'awaiting checks',
    checks_unavailable: 'blocked by unavailable checks',
    not_promoted: 'not accepted; selection or evidence changed',
    staged: 'staged; checks passed',
  };
  const checkStatus = checkStatuses[attempt?.status ?? ''];
  const liveSuffix = attempt?.status === 'preview_unavailable' ? ' — Latest build succeeded; preview unavailable'
    : attempt?.status === 'accepted_without_viewer' ? ` — Accepted ${attempt?.label}; showing previous model. Open the accepted STEP to review.`
    : checkStatus ? ` — Latest edit ${checkStatus} (${attempt?.label || 'unlabeled'}); keeping last accepted model`
    : failed ? ` — Latest build failed (${attempt.label || 'unlabeled'}); keeping last good model`
    : newer ? ' — Loading latest build…' : ' — Up to date';
  status.textContent = label + connectionStatusSuffix(liveSuffix) + restoreWarning;
  applyConnectionMeta(Boolean(failed) || Boolean(restoreWarning));
}

function send(frame: Shown, type: string, extra: object = {}) {
  frame.element.contentWindow?.postMessage({type, ...extra}, location.origin);
}

function discardPending(message: string) {
  if (!pending) return;
  clearTimeout(pending.timer);
  revokeSnapshotBlob(pending);
  pending.element.remove(); pending = null;
  restoreWarning = message; showStatus();
}

function load(latest: Build & { artifact: string }) {
  const element = document.createElement('iframe');
  element.className = 'pending'; element.title = latest.version ? `Version ${latest.version}` : (latest.label || latest.view_id || 'Model viewer');
  const item: Shown = {...latest, element};
  pending = item;
  item.timer = window.setTimeout(() => discardPending(' — Preview did not load; retrying'), 45000);
  element.src = latest.artifact + '?live=1';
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
  if (fromCurrent && data.type === 'agentcad:configured') {
    if (data.busy) {
      restoreWarning = ' — ' + (data.busyReason || 'Finish current action to apply viewer update');
      showStatus(); return;
    }
    lastAppliedConfigNonce = data.reset
      ? null
      : (data.nonce || latestState?.viewer_config?.config_nonce || lastAppliedConfigNonce);
    if (data.reset) {
      lastAppliedResetNonce = latestState?.viewer_config_reset_nonce || null;
    }
    restoreWarning = Array.isArray(data.warnings) && data.warnings.length ? ' — ' + data.warnings[0] : '';
    showStatus();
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
      showStatus(); return;
    }
    send(pending, 'agentcad:restore', {
      state: data.state,
      handoff: Boolean(pending.view_id || current?.view_id),
    });
  } else if (fromPending && data.type === 'agentcad:restored') {
    const old = current;
    current = pending; pending = null;
    clearTimeout(current.timer);
    current.element.classList.remove('pending');
    if (old) {
      revokeSnapshotBlob(old);
      old.element.remove();
    }
    syncSnapshotLink();
    cacheSnapshotBlob(current);
    notifyFrameConnection(current);
    if (current.viewer_config?.config_nonce) {
      lastAppliedConfigNonce = current.viewer_config.config_nonce;
    } else if (!latestState?.viewer_config) {
      lastAppliedConfigNonce = null;
    }
    restoreWarning = data.fallback ? ' — Previous mode unavailable; showing current model' : '';
    showStatus();
    maybeApplyViewerConfig();
  } else if (fromPending && data.type === 'agentcad:load-error') {
    discardPending(' — Preview did not load; keeping last good model');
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
        showStatus();
        syncSnapshotLink();
        if (prevConnectionState !== connectionState) notifyFrameConnection();
        return;
      }
      connectionState = 'archived';
      archivedReason = errBody?.error || 'Project is no longer available';
      missingViewerReason = '';
      consecutiveFailures = 0;
      try { navigator.sendBeacon('leave', JSON.stringify({client})); } catch (_) {}
      showStatus();
      syncSnapshotLink();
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
      if (wasOffline && !feedbackPolicyLoaded()) loadFeedbackPolicy();
      const latest = result.latest?.artifact ? { ...result.latest, artifact: result.latest.artifact } : null;
      if (pending && latest && pending.artifact !== latest.artifact) discardPending('');
      if (latest && latest.artifact !== current?.artifact && !pending) load(latest);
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
  showStatus();
  syncSnapshotLink();
  if (prevConnectionState !== connectionState) notifyFrameConnection();
  schedulePoll(nextDelay);
}
poll();

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (connectionState === 'live') consecutiveFailures = 0;
    triggerPollNow({ allowArchived: true });
  }
});

window.addEventListener('online', () => triggerPollNow());

window.addEventListener('pagehide', () => {
  revokeSnapshotBlob(pending);
  revokeSnapshotBlob(current);
  navigator.sendBeacon('leave', JSON.stringify({client}));
});
