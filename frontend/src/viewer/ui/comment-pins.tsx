/** Numbered pins on the model. `comment-pins.ts` moves them every frame. */
import { usePageState } from '../../shared/store';
import { commentPinRoles, commentScope, commentScopeDescription } from '../comment-model';
import { restoreCommentView } from '../comment-pins';
import type { Comment } from '../comment-types';
import { state } from '../state';

/** C12 is shown as 12. */
export const commentNumber = (comment: Comment) => comment.id.replace(/\D/g, '') || comment.id;

export function CommentPins() {
  usePageState();
  return state.reviewComments.filter(comment => comment.status !== 'resolved').flatMap(comment =>
    commentPinRoles(comment).map(role => (
      <button key={`${comment.id}-${role}`} type="button"
        className={`comment-pin ${comment.status}${state.selectedCommentId === comment.id ? ' selected' : ''}`}
        data-comment-id={comment.id} data-role={role}
        aria-label={`Comment ${commentNumber(comment)}: ${comment.text}`}
        title={`${commentScopeDescription(commentScope(comment))}: ${comment.text}`}
        onClick={() => restoreCommentView(comment)}>
        {commentNumber(comment)}
      </button>
    )));
}
