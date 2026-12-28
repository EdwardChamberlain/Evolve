/** Spec, validation and change-check results. */
import type { Evidence } from './payload';
import type { CheckReport, CheckRow, Tone } from './check-types';
import { fmtNumber } from './format';
import { REVIEW, hasReview } from './payload';

export function findMeasuredBucket(feature: Evidence) {
  const buckets = (REVIEW.measure && REVIEW.measure.cylindrical_features) || [];
  const measured = feature.measured || {};
  return buckets.find((b: Evidence) => {
    const diameterOk = Math.abs(Number(b.diameter_mm) - Number(measured.diameter_mm)) < 0.0001;
    const axisOk = !measured.axis || b.axis === measured.axis;
    return diameterOk && axisOk;
  }) || null;
}

export function positionedSummary(target: Evidence, measured: Evidence, reason?: string) {
  const expected = target || {};
  const observed = measured || {};
  const positions = expected.positions_mm || observed.positions_mm || [];
  const diameter = expected.diameter_mm !== undefined ? expected.diameter_mm : observed.diameter_mm;
  const axis = expected.axis || observed.axis || "?";
  const expectedCount = observed.expected_count !== undefined ? observed.expected_count : positions.length;
  const measuredCount = observed.measured_count !== undefined ? observed.measured_count : "unavailable";
  const tolerance = expected.position_tolerance_mm !== undefined
    ? expected.position_tolerance_mm
    : observed.position_tolerance_mm;
  const label = `expected ${expectedCount} Ø${fmtNumber(diameter)} mm ${axis}-axis cylinders at ${positions.length ? positions.map((p: number[]) => `(${p.map(fmtNumber).join(', ')})`).join(', ') : 'no declared positions'}`;
  if (reason) return `${label} · unavailable: ${reason}`;
  const error = observed.max_position_error_mm;
  const missing = (observed.missing_positions_mm || []).length;
  const extra = (observed.extra_cylinders || []).length;
  return `${label} · matched ${measuredCount} · max position error ${fmtNumber(error)} mm ± ${fmtNumber(tolerance)} mm`
    + `${missing ? ` · ${missing} missing` : ""}${extra ? ` · ${extra} extra` : ""}`;
}

export function probeSummary(target: Evidence, measured: Evidence, reason?: string) {
  const expected = target || {};
  const observed = measured || {};
  const kind = expected.kind || observed.kind || "material";
  const box = expected.box_mm || observed.box_mm || [];
  const threshold = kind === "keepout"
    ? (expected.max_volume_mm3 !== undefined ? expected.max_volume_mm3 : observed.max_volume_mm3)
    : (expected.min_volume_mm3 !== undefined ? expected.min_volume_mm3 : observed.min_volume_mm3);
  const relation = kind === "keepout" ? "≤" : "≥";
  const label = `${kind} ${relation} ${fmtNumber(threshold)} mm³ in box [${box.map(fmtNumber).join(', ')}]`;
  if (reason) return `${label} · unavailable: ${reason}`;
  const volume = observed.volume_mm3;
  const margin = kind === "keepout" ? threshold - volume : volume - threshold;
  return `${label} · measured ${fmtNumber(volume)} mm³ · margin ${fmtNumber(margin)} mm³`;
}

export function rowSummary(feature: Evidence, bucket: Evidence) {
  if (feature.type === "positioned_cylinders") {
    return positionedSummary(feature.target, feature.measured, feature.reason);
  }
  if (feature.type === "keepout" || feature.type === "material") {
    return probeSummary(feature.target, feature.measured, feature.reason);
  }
  const target = feature.target || {};
  const measured = feature.measured || {};
  const expected = `expected Ø${fmtNumber(target.diameter_mm)} ×${fmtNumber(target.count)}`;
  const actual = measured.diameter_mm === undefined
    ? "measured none"
    : `measured Ø${fmtNumber(measured.diameter_mm)} ×${fmtNumber(measured.count)}`;
  const err = feature.count_error === undefined ? "" : ` · count_error ${feature.count_error}`;
  const centers = bucket && bucket.representative_centers ? ` · ${bucket.representative_centers.length} centers` : "";
  const reason = feature.reason ? ` · ${feature.reason}` : "";
  return `${expected} · ${actual}${err}${centers}${reason}`;
}

const featureRow = (feature: Evidence, bucket: Evidence): CheckRow => ({
  label: feature.name,
  status: feature.passed ? 'pass' : 'fail',
  badge: feature.passed ? 'pass' : 'fail',
  summary: rowSummary(feature, bucket),
  bucket,
});

const tri = (value: unknown, yes: string, no: string, unknown: string) =>
  value === true ? yes : value === false ? no : unknown;

const passState = (value: unknown) => tri(value, 'pass', 'fail', 'info') as Tone;

function measuredReport(): CheckReport {
  const measure = REVIEW.measure || {};
  const spec = REVIEW.check_spec || null;
  const dims = spec?.metrics?.dimensions || measure.metrics?.dimensions || {};
  const valid = spec?.validity || (measure.metrics ? { is_valid: measure.metrics.is_valid } : {});
  const matched: Evidence[] = spec?.matched_features || [];
  const missing: Evidence[] = spec?.missing_features || [];
  const cylinders: Evidence[] = measure.cylindrical_features || [];
  const report: CheckReport = {
    title: 'Spec check',
    verdict: spec ? (spec.passed ? 'pass' : 'fail') : 'measure',
    tone: spec ? passState(Boolean(spec.passed)) : 'info',
    subtitle: spec ? `${matched.length} matched · ${missing.length} missing` : 'Measured features',
    stats: [
      { id: 'review-features', label: 'Features', value: spec ? `${matched.length} / ${matched.length + missing.length}` : `${cylinders.length}` },
      { id: 'review-error', label: 'Count error', value: spec ? fmtNumber(spec.total_abs_count_error) : '—' },
      { id: 'review-validity', label: 'Validity', value: tri(valid.is_valid, 'Valid', 'Invalid', 'Undetermined') },
    ],
    requirements: {
      title: 'Spec checklist',
      rows: [
        ...(spec?.structure_checks || []).map((check: Evidence): CheckRow => ({
          label: check.expectation,
          status: passState(check.passed),
          badge: tri(check.passed, 'pass', 'fail', 'undetermined'),
          summary: `expected ${check.expected}, got ${check.actual === null ? 'unknown' : check.actual}`,
        })),
        ...matched.map(feature => featureRow(feature, findMeasuredBucket(feature))),
        ...missing.map((feature): CheckRow => ({
          label: feature.name, status: 'fail', badge: 'missing', summary: rowSummary(feature, null), missing: feature,
        })),
      ],
    },
    findings: {
      title: 'Cylindrical features',
      rows: cylinders.map((bucket): CheckRow => ({
        label: `Ø${fmtNumber(bucket.diameter_mm)} cylinders`,
        status: 'info',
        badge: `${bucket.count}`,
        summary: `axis ${bucket.axis} · ${bucket.representative_centers.length} representative centers`,
        bucket,
      })),
    },
    repairs: [],
    dimensions: ['x', 'y', 'z'].map(axis => ({ axis, value: `${fmtNumber(dims[axis])} mm` })),
  };
  if (REVIEW.validation) describeValidation(report, REVIEW.validation);
  return report;
}

function describeValidation(report: CheckReport, validation: Evidence) {
  const markers = REVIEW.validation_markers || [];
  report.title = 'Validation';
  report.verdict = tri(validation.is_valid, 'pass', 'fail', 'undetermined');
  report.tone = passState(validation.is_valid);
  report.subtitle = validation.message;
  report.findings = {
    title: 'Findings and next checks',
    rows: [
      {
        label: validation.first_failure ? 'What we found' : 'Validation',
        status: report.tone,
        badge: report.verdict,
        summary: validation.message + (markers.length
          ? ' Red markers locate the reported failures. IDs refer to this file only.' : ''),
        markers,
      },
      ...(validation.guidance ? [{
        label: "What we don't know", status: 'info' as const, badge: 'unknown', summary: validation.guidance.unknown,
      }] : []),
      ...(validation.guidance?.next_checks || []).map((check: string): CheckRow => ({
        label: 'Check next', status: 'info', badge: 'inspect', summary: check,
      })),
    ],
  };
  report.repairs = (validation.repairs || []).map((repair: Evidence): CheckRow => {
    const label = repair.kind.replaceAll('_', ' ');
    return {
      label: label.charAt(0).toUpperCase() + label.slice(1),
      status: 'info',
      badge: 'unverified',
      summary: [repair.evidence && ('Related finding (not proof of cause): ' + repair.evidence.message),
        'Possible explanation: ' + repair.why,
        'Only consider if: ' + (repair.precondition || 'Applicability must be established by inspection.'),
        repair.changes_intent ? 'Changes the design.' : 'Intended to preserve geometry only under these conditions; not verified.',
        'If confirmed: ' + repair.how].filter(Boolean).join(' '),
    };
  });
}

function observedSummary(check: Evidence) {
  const number = (value: unknown) => value === null || value === undefined ? 'unavailable' : String(value);
  const observed = check.observed || {};
  const kind = check.settings?.kind || observed.kind;
  if ((kind === 'keepout' || kind === 'material') && observed.box_mm !== undefined) {
    return probeSummary(observed, observed);
  }
  if (observed.positions_mm !== undefined) return positionedSummary(observed, observed);
  if (observed.expected_mm !== undefined) {
    return `Expected ${number(observed.expected_mm)} mm ± ${number(observed.tolerance_mm)} mm; measured ${number(observed.measured_mm)} mm.`;
  }
  if (observed.expected_count !== undefined) {
    const diameters = [...new Set<number>((observed.cylinders || []).map((c: Evidence) => c.diameter_mm))]
      .sort((a, b) => Math.abs(a - observed.expected_diameter_mm) - Math.abs(b - observed.expected_diameter_mm));
    return `Expected ${observed.expected_count} cylinders at diameter ${number(observed.expected_diameter_mm)} mm ± ${number(observed.tolerance_mm)} mm; matched ${observed.matched_count}. Measured axis diameters: ${diameters.slice(0, 6).map(number).join(', ') || 'none'} mm${diameters.length > 6 ? ' (more in receipt)' : ''}.`;
  }
  if (observed.expected_displacement_mm !== undefined) {
    return `Expected unchanged axes; maximum center displacement ${number(observed.max_displacement_mm)} mm; diameter change ${number(observed.max_diameter_change_mm)} mm; tolerance ${number(observed.tolerance_mm)} mm.`;
  }
  return observed.reason || JSON.stringify(observed);
}

function changeReport(): CheckReport {
  const receipt = REVIEW.change_receipt;
  const verdict = receipt.validation_state;
  const required = new Set(REVIEW.check_policy.checks
    .filter((check: Evidence) => check.require_completion).map((check: Evidence) => check.check_id));
  const tone = (value: string) => (value === 'pass' || value === 'fail' ? value : 'info') as Tone;
  return {
    title: 'Change checks',
    verdict,
    tone: verdict === 'valid' ? 'pass' : verdict === 'invalid' ? 'fail' : 'info',
    subtitle: `Retained snapshot ${receipt.candidate.revision_id}. This view does not change acceptance. Reopen to refresh the receipt.`,
    stats: [
      { id: 'review-features', label: 'Checks passed', value: `${receipt.checks.filter((c: Evidence) => c.state === 'pass').length} / ${receipt.checks.length}` },
      { id: 'review-error', label: 'Blockers', value: String(receipt.blockers.length) },
      { id: 'review-validity', label: 'Check state', value: verdict },
    ],
    requirements: {
      title: 'Requirements',
      rows: receipt.checks.map((check: Evidence): CheckRow => ({
        label: `${check.check_id} (${required.has(check.check_id) ? 'required' : 'advisory'})`,
        status: tone(check.state),
        badge: check.state,
        summary: observedSummary(check),
      })),
    },
    findings: { title: '', rows: [] },
    repairs: [],
    dimensions: [],
  };
}

let report: CheckReport | null = null;

/** The evidence this page carries, ready to show. Call only when it has some. */
export function checkReport() {
  report ??= REVIEW.change_receipt ? changeReport() : measuredReport();
  return report;
}

/** Results that need attention, for the count on the tab. */
export function failedChecks() {
  return hasReview
    ? [...checkReport().requirements.rows, ...checkReport().findings.rows].filter(row => row.status === 'fail').length
    : 0;
}
