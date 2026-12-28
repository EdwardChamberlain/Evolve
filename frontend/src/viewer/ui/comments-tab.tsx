import { useEffect, useRef } from 'react';
import {
  deleteDraftComment,
  humanReply,
  humanTransition,
  reviewEnabled,
  savePendingComment,
  sendDraftComment,
  submitReviewDrafts,
} from '../comment-api';
import {
  cancelCommentPlacement,
  commentPartsForRole,
  editDraftComment,
  setPendingCommentPart,
  setPendingCommentScope,
} from '../comment-composer';
import {
  commentPinRoles,
  commentScope,
  commentScopeDescription,
  commentScopeLabel,
  commentWorldPoint,
  waitsForEngineer,
} from '../comment-model';
import { restoreCommentView } from '../comment-pins';
import type { Comment, Scope } from '../comment-types';
import { publishViewerDebugState } from '../debug';
import { partLabel } from '../parts';
import { COMMENT_PARTS, LABEL_A, LABEL_B, hasB } from '../payload';
import { state } from '../state';
import { commentNumber } from './comment-pins';

function Composer() {
  const anchor = state.pendingCommentAnchor;
  const text = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (anchor) text.current?.focus(); }, [Boolean(anchor)]);
  if (!anchor) return null;
  const parts = commentPartsForRole(anchor.role);
  const scopes: Scope[] = ['a', 'b', 'both'];
  return (
    <form id="comment-composer" className="open" onSubmit={event => { event.preventDefault(); savePendingComment({ send: true }); }}>
      <label className="field" htmlFor="comment-text">{state.editingCommentId ? 'Edit draft' : 'What should change?'}</label>
      <textarea id="comment-text" ref={text} rows={3} value={state.commentText} onChange={event => {
        state.commentText = event.target.value;
        publishViewerDebugState();
      }} onKeyDown={event => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) savePendingComment({ send: true });
      }} />
      {parts.length > 0 && (
        <label id="comment-part-field" className="field">Part
          <select id="comment-part-select" value={anchor.part_id ?? ''} onChange={event => setPendingCommentPart(event.target.value)}>
            {parts.map(part => (
              <option key={part.id} value={part.id}>
                {partLabel(part) === part.id ? part.id : `${partLabel(part)} · ${part.id}`}
              </option>
            ))}
          </select>
        </label>
      )}
      {hasB && (
        <div id="comment-scope-field" className="field" role="group" aria-label="Applies to">Applies to
          <div className="segments">
            {scopes.map(scope => (
              <button key={scope} type="button" data-comment-scope={scope} aria-pressed={(anchor.scope ?? anchor.role) === scope}
                title={{ a: LABEL_A, b: LABEL_B, both: `${LABEL_A} and ${LABEL_B}`, previous: '' }[scope]}
                onClick={() => setPendingCommentScope(scope)}>{commentScopeLabel(scope)}</button>
            ))}
          </div>
        </div>
      )}
      <div className="actions">
        <button type="submit" id="send-comment-btn" className="button primary">Send to Claude</button>
        <button type="button" id="save-comment-btn" className="button" onClick={() => savePendingComment()}>
          {state.editingCommentId ? 'Save changes' : 'Save draft'}
        </button>
        <button type="button" id="cancel-comment-btn" className="button" onClick={cancelCommentPlacement}>Cancel</button>
      </div>
    </form>
  );
}

function ReplyForm({ comment }: { comment: Comment }) {
  const resolved = comment.status === 'resolved';
  const text = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { text.current?.focus(); }, []);
  const value = state.replyTexts[comment.id] ?? '';
  return (
    <div className="thread-composer" onClick={event => event.stopPropagation()}>
      <textarea ref={text} className="comment-reply-text" rows={2} value={value}
        aria-label={resolved ? 'Why are you reopening this comment?' : 'Reply'}
        placeholder={resolved ? 'Why are you reopening this?' : 'Reply to Claude'}
        onChange={event => {
          state.replyTexts[comment.id] = event.target.value;
          publishViewerDebugState();
        }} />
      <div className="actions">
        {resolved
          ? <button type="button" className="button primary" onClick={() => humanTransition(comment.id, 'reopen', value)}>Reopen</button>
          : (
            <>
              <button type="button" className="button primary" onClick={() => humanReply(comment.id, value)}>Send reply</button>
              <button type="button" className="button" title="Send this and mark the comment as done"
                onClick={() => humanTransition(comment.id, 'resolve', value)}>Send and resolve</button>
            </>
          )}
        <button type="button" className="button" onClick={() => {
          delete state.replyTexts[comment.id];
          publishViewerDebugState();
        }}>Cancel</button>
      </div>
    </div>
  );
}

function progress(comment: Comment) {
  if (comment.status === 'draft') return 'Draft';
  if (comment.status === 'resolved') return 'Accepted';
  if (!waitsForEngineer(comment)) {
    return comment.seen === false && !state.reviewListening ? 'Not seen by Claude yet' : 'Waiting for Claude';
  }
  return comment.author === 'agent' && !comment.replies?.length ? 'From Claude' : 'Answered';
}

function CommentRow({ comment }: { comment: Comment }) {
  const partId = comment.target?.part_id;
  const part = COMMENT_PARTS.find(entry => entry.id === partId);
  const scope = commentScope(comment);
  const unplaced = state.viewerReady && comment.anchor?.kind !== 'view'
    && !commentPinRoles(comment).some(role => commentWorldPoint(comment, role));
  const replying = comment.id in state.replyTexts;
  const act = (action: () => void) => (event: React.MouseEvent) => { event.stopPropagation(); action(); };
  const openReply = act(() => {
    state.replyTexts[comment.id] = '';
    state.selectedCommentId = comment.id;
    publishViewerDebugState();
  });
  const revision = comment.source_revision
    || (comment.source_version != null ? `v${comment.source_version}` : comment.source_path || 'this model');
  return (
    <article className={`comment-row ${comment.status}${state.selectedCommentId === comment.id ? ' selected' : ''}`}
      data-comment-id={comment.id} onClick={() => restoreCommentView(comment)}>
      <div className="meta">
        <button type="button" className="comment-number" aria-label={`Show comment ${commentNumber(comment)} on the model`}>
          {commentNumber(comment)}
        </button>
        <strong className="target">{part ? partLabel(part) : partId || comment.source_label || 'Model'}</strong>
        {hasB && <span className="comment-scope-badge muted small" title={commentScopeDescription(scope)}>{commentScopeLabel(scope)}</span>}
        <span className="status muted small" title={`Written on ${revision}${comment.status === 'draft' ? '. Claude cannot see it until you send it.' : ''}`}>{progress(comment)}</span>
      </div>
      <p>{comment.text}</p>
      {unplaced && <p className="comment-unplaced muted small">Not on the model: the version shown does not have this place.</p>}
      {(comment.replies ?? []).map((reply, index) => (
        <div key={index} className={`comment-reply ${reply.actor === 'agent' ? 'agent' : 'human'}`}>
          <strong>{reply.actor === 'agent' ? 'Claude' : 'You'}</strong> <span>{reply.text}</span>
          {reply.version !== undefined && reply.version !== null && (
            <span className="muted small"> {typeof reply.version === 'number' ? `in v${reply.version}` : reply.version}</span>
          )}
        </div>
      ))}
      {comment.status === 'draft' ? (
        <div className="actions">
          <button type="button" className="button" onClick={act(() => sendDraftComment(comment.id))}>Send</button>
          <button type="button" className="button" onClick={act(() => editDraftComment(comment))}>Edit</button>
          <button type="button" className="button danger" onClick={act(() => deleteDraftComment(comment.id))}>Delete</button>
        </div>
      ) : replying ? <ReplyForm comment={comment} /> : (
        <div className="actions">
          {comment.status === 'resolved'
            ? <button type="button" className="button" onClick={openReply}>Reopen</button>
            : (
              <>
                <button type="button" className="button" title="Mark this as done"
                  onClick={act(() => humanTransition(comment.id, 'resolve'))}>{waitsForEngineer(comment) ? 'Accept' : 'Resolve'}</button>
                <button type="button" className="button" onClick={openReply}>Reply</button>
              </>
            )}
        </div>
      )}
    </article>
  );
}

export function CommentsTab() {
  const open = state.reviewComments.filter(comment => comment.status !== 'resolved');
  const done = state.reviewComments.filter(comment => comment.status === 'resolved');
  const drafts = open.filter(comment => comment.status === 'draft').length;
  return (
    <div id="comments-panel">
      <div className="comments-scroll">
        <Composer />
        <div id="comments-list">
          {!state.reviewComments.length && !state.pendingCommentAnchor && (
            <p className="empty" id="comments-empty">
              {reviewEnabled
                ? <>No comments yet. Press <kbd>C</kbd> or choose Comment, then click the place you mean.</>
                : 'Comments are kept in the live workbench and are not part of this file.'}
            </p>
          )}
          {open.map(comment => <CommentRow key={comment.id} comment={comment} />)}
          {done.length > 0 && (
            <details id="comments-done">
              <summary>{done.length} accepted</summary>
              {done.map(comment => <CommentRow key={comment.id} comment={comment} />)}
            </details>
          )}
        </div>
      </div>
      <p id="comment-status" role="status" hidden={!state.commentStatus}>{state.commentStatus}</p>
      {drafts > 0 && !state.pendingCommentAnchor && (
        <div className="panel-footer">
          <button id="submit-review-btn" type="button" className="button strong" onClick={submitReviewDrafts}>
            Send {drafts} {drafts === 1 ? 'comment' : 'comments'} to Claude
          </button>
        </div>
      )}
    </div>
  );
}
