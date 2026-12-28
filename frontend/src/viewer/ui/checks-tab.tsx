import { selectCheck } from '../check-markers';
import type { CheckRow } from '../check-types';
import { checkReport } from '../checks';
import { hasReview } from '../payload';
import { state } from '../state';

function Rows({ id, rows }: { id: string; rows: CheckRow[] }) {
  return (
    <div className="check-rows" id={id}>
      {rows.map((row, index) => (
        <button key={index} type="button" aria-pressed={state.activeCheck === row}
          className={`review-row ${row.status}${state.activeCheck === row ? ' active' : ''}`}
          onClick={() => selectCheck(row, { focus: true })}>
          <span className="title">{row.label}</span>
          <span className={`badge ${row.status}`}>{row.badge}</span>
          <span className="sub muted small">{row.summary}</span>
        </button>
      ))}
    </div>
  );
}

export function ChecksTab() {
  if (!hasReview) {
    return (
      <p className="empty">
        No check results are saved with this version. If Claude has just checked it, the results are
        under “Claude’s view” in the revisions list. Otherwise ask Claude to check it, or
        run <code>agentcad view output.step --spec spec.json</code>.
      </p>
    );
  }
  const report = checkReport();
  return (
    <div id="spec-panel">
      <div className="verdict">
        <span id="review-pill" className={`badge ${report.tone}`}>{report.verdict}</span>
        <h2 id="review-heading">{report.title}</h2>
        <p id="review-subtitle" className="muted small">{report.subtitle}</p>
      </div>
      <dl className="stats">
        {report.stats.map(({ id, label, value }) => <div key={id}><dt>{label}</dt><dd id={id}>{value}</dd></div>)}
      </dl>
      {report.requirements.rows.length > 0 && (
        <section id="review-spec-section">
          <h3 className="section-title">{report.requirements.title}</h3>
          <Rows id="review-spec-rows" rows={report.requirements.rows} />
        </section>
      )}
      {report.findings.rows.length > 0 && (
        <section id="review-measure-section">
          <h3 className="section-title">{report.findings.title}</h3>
          <Rows id="review-measure-rows" rows={report.findings.rows} />
          {report.repairs.length > 0 && (
            <details id="validation-possible-repairs">
              <summary>Possible repairs (unverified)</summary>
              <p className="small">
                These are conditional options, not diagnosed causes or verified fixes. Confirm the conditions before
                editing; no repair has been applied. Revalidate after any change.
              </p>
              <Rows id="review-repair-rows" rows={report.repairs} />
            </details>
          )}
        </section>
      )}
      {report.dimensions.length > 0 && (
        <section>
          <h3 className="section-title">Dimensions</h3>
          <dl className="stats" id="review-dimensions">
            {report.dimensions.map(({ axis, value }) => <div key={axis}><dt>{axis.toUpperCase()}</dt><dd>{value}</dd></div>)}
          </dl>
        </section>
      )}
    </div>
  );
}
