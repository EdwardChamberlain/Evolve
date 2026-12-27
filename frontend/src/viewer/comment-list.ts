/** The comment panel, threads, and pins on the model. */
import type { ModelRole } from './payload';
import type { Comment } from './comment-types';
import { deleteDraftComment, humanReply, humanTransition, sendDraftComment } from './comment-api';
import {
  editDraftComment,
  projectCommentPoint,
  setCommentPanel,
  updateCommentTargetPreview,
} from './comment-composer';
import {
  commentPartVisible,
  commentPinRoles,
  commentRoleVisible,
  commentScope,
  commentScopeDescription,
  commentScopeLabel,
  commentWorldPoint,
  sameViewerVersion,
} from './comment-model';
import { button, byId, byInput } from './dom';
import { setMode } from './modes';
import { syncOverlayPinTargetUI } from './overlay';
import { partLabel, selectPart } from './parts';
import { COMMENT_PARTS, PARTS_MODEL, hasB } from './payload';
import { camera, canvas, controls } from './scene';
import { partObjects, state } from './state';

export function restoreCommentView(comment: Comment) {
  state.selectedCommentId = comment.id;
  const view = comment.view || {};
  const scope = commentScope(comment);
  const carriedMode = hasB && scope === 'a' ? 'single-a'
    : (hasB && scope === 'b' ? 'single-b' : (PARTS_MODEL === 'b' && hasB ? 'single-b' : 'single-a'));
  const mode = comment.target?.scope
    ? (view.mode === 'overlay' && hasB
        ? 'overlay'
        : (scope === 'both' && hasB ? 'side-by-side' : carriedMode))
    : (sameViewerVersion(comment) ? view.mode : carriedMode);
  if (mode && !['agent-view', 'parts'].includes(mode)) setMode(mode);
  if (state.currentMode === 'overlay' && hasB) {
    const rolesToShow = scope === 'both' ? ['a', 'b'] : [scope];
    for (const role of rolesToShow) {
      if (role !== 'a' && role !== 'b') continue;
      const checkbox = byInput(role === 'b' ? 'visible-b' : 'visible-a');
      const slider = byInput(role === 'b' ? 'opacity-b' : 'opacity-a');
      if (checkbox && !checkbox.checked) {
        checkbox.checked = true;
        checkbox.dispatchEvent(new Event('change'));
      }
      if (slider && Number(slider.value) <= 0) {
        slider.value = role === 'b' ? '75' : '45';
        slider.dispatchEvent(new Event('input'));
      }
    }
    syncOverlayPinTargetUI();
  }
  if (Array.isArray(view.position) && Array.isArray(view.target)) {
    camera.position.fromArray(view.position);
    controls.target.fromArray(view.target);
    camera.lookAt(controls.target);
    controls.update();
  }
  const partId = (comment.target || {}).part_id;
  if (partId && partObjects.has(partId)) selectPart(partId, { focus: false });
  renderReviewComments();
}

export function makeCommentThread(comment: Comment) {
  const thread = document.createElement('div');
  thread.className = 'comment-thread';
  for (const reply of (comment.replies || [])) {
    const item = document.createElement('div');
    item.className = `comment-reply ${reply.actor === 'agent' ? 'agent' : 'human'}`;
    const byline = document.createElement('div');
    byline.className = 'byline';
    const actor = reply.actor === 'agent' ? 'Agent' : 'Human';
    const action = reply.action ? ` · ${reply.action}` : '';
    const version = reply.version !== undefined ? ` · Revision ${reply.version}` : '';
    byline.textContent = `${actor}${action}${version}`;
    const text = document.createElement('p');
    text.textContent = reply.text;
    item.append(byline, text);
    thread.appendChild(item);
  }
  return thread;
}

export function makeThreadComposer(comment: Comment) {
  const composer = document.createElement('div');
  composer.className = 'thread-composer';
  const textarea = document.createElement('textarea');
  textarea.className = 'comment-reply-text';
  textarea.placeholder = comment.status === 'resolved'
    ? 'Why are you reopening this comment?'
    : 'Reply to this thread…';
  const actions = document.createElement('div');
  actions.className = 'actions';
  const cancel = document.createElement('button');
  cancel.textContent = 'Cancel';
  cancel.addEventListener('click', event => {
    event.stopPropagation();
    state.selectedCommentId = null;
    renderReviewComments();
  });
  actions.appendChild(cancel);
  if (comment.status === 'resolved') {
    const reopen = document.createElement('button');
    reopen.className = 'primary';
    reopen.textContent = 'Reopen';
    reopen.addEventListener('click', event => {
      event.stopPropagation();
      humanTransition(comment.id, 'reopen', textarea.value);
    });
    actions.appendChild(reopen);
  } else {
    const reply = document.createElement('button');
    reply.className = 'primary';
    reply.textContent = 'Send reply';
    reply.addEventListener('click', event => {
      event.stopPropagation();
      humanReply(comment.id, textarea.value);
    });
    const resolve = document.createElement('button');
    resolve.textContent = 'Resolve';
    resolve.title = 'Resolve now, optionally adding the text above as a closing reply.';
    resolve.addEventListener('click', event => {
      event.stopPropagation();
      humanTransition(comment.id, 'resolve', textarea.value);
    });
    actions.append(reply, resolve);
  }
  composer.addEventListener('click', event => event.stopPropagation());
  composer.append(textarea, actions);
  return composer;
}

export function openCommentThread(comment: Comment) {
  state.selectedCommentId = comment.id;
  renderReviewComments();
  document.querySelector<HTMLElement>(
    `.comment-row[data-comment-id="${comment.id}"] .comment-reply-text`
  )?.focus();
}

export function makeCommentRow(comment: Comment) {
  const row = document.createElement('article');
  row.className = `comment-row ${comment.status}${state.selectedCommentId === comment.id ? ' selected' : ''}`;
  row.dataset.commentId = comment.id;
  row.addEventListener('click', () => restoreCommentView(comment));
  const meta = document.createElement('div');
  meta.className = 'meta';
  const id = document.createElement('span'); id.textContent = comment.id;
  const scope = document.createElement('span');
  scope.className = 'comment-scope-badge';
  scope.textContent = commentScopeLabel(commentScope(comment));
  scope.title = commentScopeDescription(commentScope(comment));
  id.appendChild(scope);
  const status = document.createElement('span');
  const latestReply = (comment.replies || []).at(-1);
  const latestActor = (comment.events || []).at(-1)?.actor || latestReply?.actor || comment.author || 'human';
  status.textContent = comment.status === 'draft'
    ? 'Draft · Not sent'
    : comment.status === 'resolved'
      ? 'Resolved'
      : latestActor === 'agent' || comment.status === 'addressed'
        ? 'Open · Human response needed'
        : 'Open · Agent response needed';
  meta.append(id, status);
  const author = document.createElement('div');
  author.className = 'author';
  author.textContent = comment.author === 'agent' ? 'Agent' : 'Human';
  author.title = `Created on ${comment.source_revision || (comment.source_version != null ? 'revision ' + comment.source_version : comment.source_path || 'model')} · ${comment.source_label || ''}`;
  const text = document.createElement('p'); text.textContent = comment.text;
  const target = document.createElement('div');
  target.className = 'target';
  const partId = (comment.target || {}).part_id;
  const part = COMMENT_PARTS.find(p => p.id === partId);
  target.textContent = part
    ? `Part · ${partLabel(part)} (${part.id})`
    : `${(comment.anchor || {}).kind || 'comment'} · ${comment.source_label || 'saved view'}`;
  row.append(meta, author, text, target);
  if (state.viewerReady && (comment.anchor || {}).kind !== 'view'
      && !commentPinRoles(comment).some(role => commentWorldPoint(comment, role))) {
    const unplaced = document.createElement('div');
    unplaced.className = 'comment-unplaced';
    unplaced.textContent = 'Unplaced · part or revision is not present in this view';
    row.appendChild(unplaced);
  }
  if (comment.status === 'draft') {
    const note = document.createElement('div');
    note.className = 'draft-note';
    note.textContent = 'Not visible to the agent yet';
    row.appendChild(note);
  }
  if ((comment.replies || []).length) row.appendChild(makeCommentThread(comment));
  const actions = document.createElement('div'); actions.className = 'actions';
  if (comment.status === 'draft') {
    const send = document.createElement('button'); send.className = 'primary'; send.textContent = 'Send';
    send.addEventListener('click', event => { event.stopPropagation(); sendDraftComment(comment.id); });
    const edit = document.createElement('button'); edit.textContent = 'Edit';
    edit.addEventListener('click', event => { event.stopPropagation(); editDraftComment(comment); });
    const remove = document.createElement('button'); remove.className = 'danger'; remove.textContent = 'Delete';
    remove.addEventListener('click', event => { event.stopPropagation(); deleteDraftComment(comment.id); });
    actions.append(send, edit, remove);
  } else if (state.selectedCommentId !== comment.id) {
    const reply = document.createElement('button');
    reply.textContent = comment.status === 'resolved' ? 'Reopen…' : 'Reply…';
    reply.addEventListener('click', event => { event.stopPropagation(); openCommentThread(comment); });
    actions.appendChild(reply);
    if (comment.status !== 'resolved') {
      const resolve = document.createElement('button'); resolve.textContent = 'Resolve';
      resolve.addEventListener('click', event => {
        event.stopPropagation(); humanTransition(comment.id, 'resolve');
      });
      actions.appendChild(resolve);
    }
  }
  if (actions.children.length) row.appendChild(actions);
  if (state.selectedCommentId === comment.id && comment.status !== 'draft') {
    row.appendChild(makeThreadComposer(comment));
  }
  return row;
}

export function renderPartCommentBadges() {
  for (const badge of document.querySelectorAll<HTMLElement>('.part-comment-badge')) badge.remove();
  const byPart = new Map<string, Comment[]>();
  for (const comment of state.reviewComments) {
    const partId = (comment.target || {}).part_id;
    if (!partId || comment.status === 'resolved') continue;
    byPart.set(partId, [...(byPart.get(partId) || []), comment]);
  }
  for (const [partId, comments] of byPart) {
    const label = comments.map(comment => `${comment.id} ${commentScopeLabel(commentScope(comment))}`).join(' · ');
    for (const row of document.querySelectorAll<HTMLElement>('#parts-list [data-part-id]')) {
      if (row.dataset.partId !== partId) continue;
      const badge = document.createElement('button');
      badge.type = 'button';
      badge.className = 'part-comment-badge';
      badge.textContent = label;
      badge.title = `${comments.length} comment${comments.length === 1 ? '' : 's'} on this part`;
      badge.addEventListener('click', () => {
        restoreCommentView(comments[0]);
        setCommentPanel(true);
      });
      row.appendChild(badge);
    }
    for (const row of document.querySelectorAll<HTMLElement>('#part-control-rows [data-part-id]')) {
      if (row.dataset.partId !== partId) continue;
      const badge = document.createElement('span');
      badge.className = 'part-comment-badge';
      badge.textContent = label;
      badge.title = `${comments.length} comment${comments.length === 1 ? '' : 's'} on this part`;
      row.querySelector<HTMLElement>('.name')?.appendChild(badge);
    }
  }
}

export function renderReviewComments() {
  const list = byId('comments-list');
  list.innerHTML = '';
  if (!state.reviewComments.length) {
    const empty = document.createElement('div'); empty.id = 'comments-empty';
    empty.textContent = 'No comments yet. Choose New comment, then click the model where you want to leave feedback.';
    list.appendChild(empty);
  } else {
    for (const comment of state.reviewComments) list.appendChild(makeCommentRow(comment));
  }
  const drafts = state.reviewComments.filter(comment => comment.status === 'draft').length;
  const activeCount = state.reviewComments.filter(comment => comment.status !== 'resolved').length;
  button('comment-toggle-btn').textContent = activeCount ? `Comments (${activeCount})` : 'Comments';
  const submit = byId('submit-review-btn');
  submit.style.display = drafts ? 'block' : 'none';
  submit.textContent = `Send all drafts${drafts ? ` (${drafts})` : ''}`;

  const pins = byId('comment-pins');
  pins.innerHTML = '';
  for (const comment of state.reviewComments) {
    if (comment.status === 'resolved') continue;
    for (const role of commentPinRoles(comment)) {
      const pin = document.createElement('button');
      pin.className = `comment-pin ${comment.status}`;
      pin.dataset.commentId = comment.id;
      pin.dataset.role = role;
      pin.textContent = `${comment.id} · ${commentScopeLabel(commentScope(comment))}`;
      pin.title = `${commentScopeDescription(commentScope(comment))}: ${comment.text}`;
      pin.addEventListener('click', () => { setCommentPanel(true); restoreCommentView(comment); });
      pins.appendChild(pin);
    }
  }
  renderPartCommentBadges();
  updateCommentPins();
}

export function updateCommentPins() {
  updateCommentTargetPreview();
  const rect = canvas.getBoundingClientRect();
  for (const pin of document.querySelectorAll<HTMLElement>('.comment-pin')) {
    const comment = state.reviewComments.find(entry => entry.id === pin.dataset.commentId);
    if (!comment || canvas.style.display === 'none') { pin.style.display = 'none'; continue; }
    const role = pin.dataset.role as ModelRole;
    if (!commentRoleVisible(role, comment) || !commentPartVisible(comment, role)) {
      pin.style.display = 'none';
      continue;
    }
    const anchor = comment.anchor || {};
    if (anchor.kind === 'view') {
      if (!sameViewerVersion(comment) || (comment.view || {}).mode !== state.currentMode) {
        pin.style.display = 'none';
        continue;
      }
      const screen = anchor.screen || [0.5, 0.5];
      pin.style.left = `${rect.left + rect.width * screen[0]}px`;
      pin.style.top = `${rect.top + rect.height * screen[1]}px`;
      pin.style.display = 'block';
      continue;
    }
    const world = commentWorldPoint(comment, role);
    if (!world) { pin.style.display = 'none'; continue; }
    const position = projectCommentPoint(world, role, rect);
    if (!position) { pin.style.display = 'none'; continue; }
    pin.style.left = `${position.x}px`;
    pin.style.top = `${position.y}px`;
    pin.style.display = 'block';
  }
}
