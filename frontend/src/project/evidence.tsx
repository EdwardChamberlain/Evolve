/** Saved checks and diagnostics of a retained candidate revision. */
import { Icon } from '../shared/icons';
import { usePageState } from '../shared/store';
import { snapshotOfPage, toggleEvidence } from './session';

export function EvidencePanel() {
  usePageState();
  const { evidence } = snapshotOfPage();
  if (!evidence) return null;
  return (
    <aside id="evidence-panel" className="side-panel" aria-label="Checks and diagnostics">
      <div className="side-panel-head">
        <h2>Checks and diagnostics</h2>
        <button type="button" className="button icon-button" aria-label="Close" onClick={toggleEvidence}><Icon name="close" size={16} /></button>
      </div>
      <div id="evidence-content">
        {evidence.message ?? (
          <>
            <p>Revision {evidence.revision}. Viewing does not accept this candidate.</p>
            {evidence.checks?.map(check => <div key={check.title}><strong>{check.title}</strong><p>{check.text}</p></div>)}
            <h3>Diagnostics</h3>
            {evidence.diagnostics?.map((text, index) => <pre key={index}>{text}</pre>)}
            {evidence.notes?.map((text, index) => <p key={index}>{text}</p>)}
            <h3>Compared with accepted {evidence.accepted}</h3>
            <p>{evidence.comparisonText}</p>
            {Boolean(evidence.comparison) && (
              <details>
                <summary>Saved measurement and check differences</summary>
                <pre>{JSON.stringify(evidence.comparison, null, 2)}</pre>
              </details>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
