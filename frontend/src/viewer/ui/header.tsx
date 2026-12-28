/** The slim header of a viewer opened on its own, such as a snapshot file. */
import { Icon } from '../../shared/icons';
import { usePageState } from '../../shared/store';
import { ThemeButton } from '../../shared/theme-button';
import { isOfflineFile, liveUrl } from '../comments';
import { exportGif } from '../gif';
import { LABEL_A, LABEL_B, VIEWER_CONTEXT } from '../payload';
import { state } from '../state';

export function Header() {
  usePageState();
  const live = liveUrl();
  return (
    <header className="page-header">
      <strong className="wordmark">Evolve</strong>
      <span className="muted page-title">{VIEWER_CONTEXT.label || LABEL_B || LABEL_A}</span>
      {isOfflineFile && (
        <span id="offline-snapshot-banner" className="chip">
          <strong>Offline snapshot</strong>
          <span id="offline-snapshot-text">
            {live
              ? 'Read-only. Comment in the live workbench; if it has stopped, run agentcad viewer open.'
              : 'Read-only. Run agentcad viewer open in the project to comment.'}
          </span>
        </span>
      )}
      <span className="spacer" />
      {isOfflineFile && live && (
        <a id="offline-live-link" className="button" href={live} target="_blank" rel="noopener">Open workbench</a>
      )}
      <button id="export-gif-btn" type="button" className="button" disabled={Boolean(state.exporting)} onClick={exportGif}>
        <Icon name="export" size={16} />{state.exporting ? `GIF ${state.exporting}` : 'Export GIF'}
      </button>
      <ThemeButton />
    </header>
  );
}
