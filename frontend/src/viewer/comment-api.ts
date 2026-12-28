/** Reading and changing review comments through the local service. */
import type { Comment } from './comment-types';
import { cancelCommentPlacement, pendingCommentPayload } from './comment-composer';
import { publishViewerDebugState } from './debug';
import { reportActivity } from './host';
import { state } from './state';

export const reviewProject = location.pathname.match(
  /^\/projects\/([a-f0-9]{64})\/(?:artifacts\/\d+|revisions\/r_[a-f0-9]{32}\/[a-f0-9]{64}|views\/[a-zA-Z0-9_-]{1,80})\/(?:viewer|snapshot)\.html$/
);
export const reviewToken = reviewProject?.[1] || '';
export const reviewBase = `/projects/${reviewToken}/review`;
export const reviewEnabled = location.protocol === 'http:' && Boolean(reviewToken);

export function reviewBusy() {
  return state.reviewWrites > 0 || Boolean(state.commentPlacement || state.pendingCommentAnchor)
    || Object.values(state.replyTexts).some(text => text.trim());
}

export function setCommentStatus(message: string) {
  state.commentStatus = message || '';
  publishViewerDebugState();
}

export async function reviewFetch(path: string, options: RequestInit = {}) {
  const headers: Record<string, string> = { 'X-AgentCAD-Review-Token': reviewToken };
  if (options.body) headers['Content-Type'] = 'application/json';
  const writing = options.method === 'POST';
  if (writing) state.reviewWrites++;
  try {
    let response;
    try {
      response = await fetch(reviewBase + path, { ...options, headers });
    } catch (_) {
      throw new Error('Cannot reach local review service. Restart it with `agentcad viewer open` and retry.');
    }
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.message || payload.error || `Review request failed (${response.status})`);
    return payload;
  } finally {
    if (writing) state.reviewWrites--;
  }
}

/** Say what really happened: sending only saves unless Claude is waiting. */
function sentMessage(what: string, ids: string[]) {
  const seen = state.reviewComments.filter(comment => ids.includes(comment.id)).every(comment => comment.seen);
  return state.reviewListening || seen
    ? `Sent ${what} to Claude.`
    : `Saved ${what}. Claude isn't listening: if it's idle, ask it to check your comments.`;
}

export async function savePendingComment({ send = false } = {}) {
  if (state.reviewWrites) return;
  const payload = pendingCommentPayload();
  if (!payload) return;
  state.reviewWrites++;
  let persisted: Comment | undefined;
  try {
    const result = state.editingCommentId
      ? await reviewFetch(`/comments/${encodeURIComponent(state.editingCommentId)}/update`, {
          method: 'POST', body: JSON.stringify(payload),
        })
      : await reviewFetch('/comments', { method: 'POST', body: JSON.stringify({ ...payload, send }) });
    const comment: Comment = result.comment;
    persisted = comment;
    if (send && state.editingCommentId) {
      await reviewFetch('/submit', {
        method: 'POST', body: JSON.stringify({ comment_ids: [comment.id] }),
      });
    }
    cancelCommentPlacement();
    await loadReviewComments();
    setCommentStatus(send ? sentMessage(comment.id, [comment.id]) : `Saved ${comment.id} as a draft. It has not been sent.`);
  } catch (error) {
    if (persisted && send) {
      cancelCommentPlacement();
      await loadReviewComments();
      setCommentStatus(`${persisted.id} was saved as a draft but could not be sent: ${(error as Error).message}`);
      return;
    }
    setCommentStatus((error as Error).message);
  } finally {
    state.reviewWrites--;
  }
}

export async function sendDraftComment(commentId: string) {
  if (state.reviewWrites) return;
  try {
    await reviewFetch('/submit', {
      method: 'POST', body: JSON.stringify({ comment_ids: [commentId] }),
    });
    await loadReviewComments();
    setCommentStatus(sentMessage(commentId, [commentId]));
  } catch (error) {
    setCommentStatus((error as Error).message);
  }
}

export async function deleteDraftComment(commentId: string) {
  if (state.reviewWrites) return;
  if (!window.confirm(`Delete unsent draft ${commentId}?`)) return;
  try {
    await reviewFetch(`/comments/${encodeURIComponent(commentId)}/delete`, {
      method: 'POST', body: '{}',
    });
    await loadReviewComments();
    setCommentStatus(`Deleted draft ${commentId}.`);
  } catch (error) {
    setCommentStatus((error as Error).message);
  }
}

export async function submitReviewDrafts() {
  if (state.reviewWrites) return;
  const ids = state.reviewComments.filter(comment => comment.status === 'draft').map(comment => comment.id);
  if (!ids.length) return;
  try {
    const result = await reviewFetch('/submit', {
      method: 'POST', body: JSON.stringify({ comment_ids: ids }),
    });
    await loadReviewComments();
    setCommentStatus(sentMessage(`${result.comments.length} draft${result.comments.length === 1 ? '' : 's'}`, ids));
  } catch (error) {
    setCommentStatus((error as Error).message);
  }
}

export async function humanReply(commentId: string, message: string) {
  if (state.reviewWrites) return;
  const text = String(message || '').trim();
  if (!text) {
    setCommentStatus('Write a reply before sending.');
    return;
  }
  try {
    await reviewFetch(`/comments/${encodeURIComponent(commentId)}/reply`, {
      method: 'POST', body: JSON.stringify({ message: text }),
    });
    delete state.replyTexts[commentId];
    await loadReviewComments();
    setCommentStatus(`Reply added to ${commentId}.`);
  } catch (error) {
    setCommentStatus((error as Error).message);
  }
}

export async function humanTransition(commentId: string, action: 'resolve' | 'reopen', message = '') {
  if (state.reviewWrites) return;
  try {
    await reviewFetch(`/comments/${encodeURIComponent(commentId)}/${action}`, {
      method: 'POST', body: JSON.stringify({ message: String(message || '').trim() }),
    });
    delete state.replyTexts[commentId];
    await loadReviewComments();
  } catch (error) {
    setCommentStatus((error as Error).message);
  }
}

export async function loadReviewComments({ onlyIfChanged = false } = {}) {
  if (!reviewEnabled) return;
  try {
    const result = await reviewFetch('/comments');
    if (state.reviewCommentLoadError) {
      state.reviewCommentLoadError = false;
      setCommentStatus('');
    }
    const listening = Boolean(result.listening);
    if (listening !== state.reviewListening) {
      state.reviewListening = listening;
      publishViewerDebugState();
      reportActivity();
    }
    if (onlyIfChanged && reviewBusy()) return;
    const fingerprint = JSON.stringify(result.comments || []);
    if (onlyIfChanged && fingerprint === state.reviewCommentsFingerprint) return;
    state.reviewComments = result.comments || [];
    state.reviewCommentsFingerprint = fingerprint;
    publishViewerDebugState();
    reportActivity();
  } catch (error) {
    state.reviewCommentLoadError = true;
    setCommentStatus((error as Error).message);
  }
}
