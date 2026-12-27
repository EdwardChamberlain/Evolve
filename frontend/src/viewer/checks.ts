/** Spec, validation and change-check results. */
import type { Evidence } from './payload';
import type { ReviewRow, ReviewRowOptions } from './check-types';
import { selectReviewRow } from './check-markers';
import { byId } from './dom';
import { fmtNumber } from './format';
import { REVIEW } from './payload';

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

export function makeReviewRow({ label, status, badge, summary, bucket, missing }: ReviewRowOptions) {
  const row = document.createElement("button") as ReviewRow;
  row.type = "button";
  row.className = `review-row ${status}`;
  row.innerHTML = `
    <div class="title"><i class="dot ${status}"></i><span></span></div>
    <span class="badge ${status}"></span>
    <div class="sub"></div>
  `;
  row.querySelector<HTMLElement>(".title span")!.textContent = label;
  row.querySelector<HTMLElement>(".badge")!.textContent = badge;
  row.querySelector<HTMLElement>(".sub")!.textContent = summary;
  row._reviewStatus = status || "info";
  row._reviewBucket = bucket || null;
  row._reviewMissing = missing || null;
  row.addEventListener("click", () => selectReviewRow(row, { focus: true }));
  return row;
}

export function setupReviewPanel() {
  if (REVIEW.change_receipt) {
    setupChangeReceiptPanel();
    return;
  }
  const measure = REVIEW.measure || {};
  const spec = REVIEW.check_spec || null;
  const dims = (spec && spec.metrics && spec.metrics.dimensions) || (measure.metrics && measure.metrics.dimensions) || {};
  const valid = (spec && spec.validity) ||
    (measure.metrics ? { is_valid: measure.metrics.is_valid } : {});
  const matched = spec ? (spec.matched_features || []) : [];
  const missing = spec ? (spec.missing_features || []) : [];

  const pill = byId("review-pill");
  pill.className = "pill " + (spec ? (spec.passed ? "pass" : "fail") : "info");
  pill.textContent = spec ? (spec.passed ? "pass" : "fail") : "measure";
  byId("review-subtitle").textContent = spec
    ? `${matched.length} matched · ${missing.length} missing`
    : "measurement inventory";
  byId("review-features").textContent = spec
    ? `${matched.length} / ${matched.length + missing.length}`
    : `${(measure.cylindrical_features || []).length}`;
  byId("review-error").textContent = spec ? fmtNumber(spec.total_abs_count_error) : "—";
  byId("review-validity").textContent = valid.is_valid === true ? "Valid" : valid.is_valid === false ? "Invalid" : "Undetermined";

  const dimGrid = byId("review-dimensions");
  for (const axis of ["x", "y", "z"]) {
    const metric = document.createElement("div");
    metric.className = "metric";
    metric.innerHTML = `<span>${axis}</span><strong>${fmtNumber(dims[axis])} mm</strong>`;
    dimGrid.appendChild(metric);
  }

  const specRows = byId("review-spec-rows");
  if (!spec) {
    byId("review-spec-section").style.display = "none";
  } else {
    for (const check of spec.structure_checks || []) {
      specRows.appendChild(makeReviewRow({
        label: check.expectation,
        status: check.passed === true ? 'pass' : check.passed === false ? 'fail' : 'info',
        badge: check.passed === true ? 'pass' : check.passed === false ? 'fail' : 'undetermined',
        summary: `expected ${check.expected}, got ${check.actual === null ? 'unknown' : check.actual}`,
      }));
    }
    for (const feature of matched) {
      const bucket = findMeasuredBucket(feature);
      specRows.appendChild(makeReviewRow({
        label: feature.name,
        status: feature.passed ? "pass" : "fail",
        badge: feature.passed ? "pass" : "fail",
        summary: rowSummary(feature, bucket),
        bucket,
      }));
    }
    for (const feature of missing) {
      specRows.appendChild(makeReviewRow({
        label: feature.name,
        status: "fail",
        badge: "missing",
        summary: rowSummary(feature, null),
        missing: feature,
      }));
    }
  }

  const measureRows = byId("review-measure-rows");
  if (REVIEW.validation) {
    const report = REVIEW.validation;
    byId('review-heading').textContent = 'Validation';
    byId('btn-spec').textContent = 'Validation';
    const closeBtn = byId('close-spec-btn');
    if (closeBtn) {
      closeBtn.setAttribute('aria-label', 'Close Validation');
      closeBtn.title = 'Close Validation (Esc)';
    }
    document.querySelector<HTMLElement>('#review-measure-section h2')!.textContent = 'Findings and next checks';
    pill.textContent = report.is_valid === true ? 'pass' : report.is_valid === false ? 'fail' : 'undetermined';
    pill.className = 'pill ' + (report.is_valid === true ? 'pass' : report.is_valid === false ? 'fail' : 'info');
    byId('review-subtitle').textContent = report.message;
    const row = makeReviewRow({label: report.first_failure ? 'What we found' : 'Validation',
      status: report.is_valid === false ? 'fail' : 'info', badge: pill.textContent,
      summary: report.message + ((REVIEW.validation_markers || []).length
        ? ' Red markers locate the reported failures. IDs refer to this file only.' : '')});
    row._validationMarkers = REVIEW.validation_markers || [];
    measureRows.appendChild(row);
    if (report.guidance) {
      measureRows.appendChild(makeReviewRow({label: "What we don't know", status: 'info',
        badge: 'unknown', summary: report.guidance.unknown}));
      for (const check of report.guidance.next_checks || []) {
        measureRows.appendChild(makeReviewRow({label: 'Check next', status: 'info',
          badge: 'inspect', summary: check}));
      }
    }
    if ((report.repairs || []).length) {
      const possible = document.createElement('details');
      possible.id = 'validation-possible-repairs';
      const heading = document.createElement('summary');
      heading.textContent = 'Possible repairs (unverified)';
      possible.appendChild(heading);
      const disclaimer = document.createElement('p');
      disclaimer.textContent = 'These are conditional options, not diagnosed causes or verified fixes. '
        + 'Confirm the conditions before editing; no repair has been applied. Revalidate after any change.';
      possible.appendChild(disclaimer);
      for (const repair of report.repairs) {
        const label = repair.kind.replaceAll('_', ' ');
        const entry = makeReviewRow({label: label.charAt(0).toUpperCase() + label.slice(1), status: 'info',
          badge: 'unverified',
          summary: [repair.evidence && ('Related finding (not proof of cause): ' + repair.evidence.message),
            'Possible explanation: ' + repair.why,
            'Only consider if: ' + (repair.precondition || 'Applicability must be established by inspection.'),
            repair.changes_intent ? 'Changes the design.' : 'Intended to preserve geometry only under these conditions; not verified.',
            'If confirmed: ' + repair.how].filter(Boolean).join(' ')});
        possible.appendChild(entry);
      }
      measureRows.appendChild(possible);
    }
  }
  for (const bucket of (REVIEW.validation ? [] : measure.cylindrical_features || [])) {
    measureRows.appendChild(makeReviewRow({
      label: `Ø${fmtNumber(bucket.diameter_mm)} cylinders`,
      status: "pass",
      badge: `${bucket.count}`,
      summary: `axis ${bucket.axis} · ${bucket.representative_centers.length} representative centers`,
      bucket,
    }));
  }
}

/** The caption above one of the panel's three headline numbers. */
function labelOf(selector: string) {
  return document.querySelector(selector)!.parentElement!.querySelector('span')!;
}

export function setupChangeReceiptPanel() {
  const number = (value: unknown) => value === null || value === undefined ? 'unavailable' : String(value);
  const receipt = REVIEW.change_receipt;
  const verdict = receipt.validation_state;
  const tone = verdict === 'valid' ? 'pass' : verdict === 'invalid' ? 'fail' : 'info';
  byId('review-heading').textContent = 'Change checks';
  byId('btn-spec').textContent = 'Change checks';
  const closeBtn = byId('close-spec-btn');
  if (closeBtn) {
    closeBtn.setAttribute('aria-label', 'Close Change checks');
    closeBtn.title = 'Close Change checks (Esc)';
  }
  const pill = byId('review-pill');
  pill.textContent = verdict;
  pill.className = 'pill ' + tone;
  byId('review-subtitle').textContent =
    `Retained snapshot ${receipt.candidate.revision_id}. This view does not change acceptance. Reopen to refresh the receipt.`;
  byId('review-features').textContent = `${receipt.checks.filter((c: Evidence) => c.state === 'pass').length} / ${receipt.checks.length}`;
  byId('review-error').textContent = String(receipt.blockers.length);
  labelOf('#review-features').textContent = 'Checks passed';
  labelOf('#review-error').textContent = 'Blockers';
  labelOf('#review-validity').textContent = 'Check state';
  document.querySelector<HTMLElement>('#review-spec-section h2')!.textContent = 'Requirements';
  byId('review-dimensions').closest<HTMLElement>('section')!.style.display = 'none';
  byId('review-validity').textContent = verdict;
  byId('review-measure-section').style.display = 'none';
  const rows = byId('review-spec-rows');
  const required = new Set(REVIEW.check_policy.checks.filter((c: Evidence) => c.require_completion).map((c: Evidence) => c.check_id));
  for (const check of receipt.checks) {
    const observed = check.observed || {};
    const kind = (check.settings && check.settings.kind) || observed.kind;
    let summary = observed.reason || JSON.stringify(observed);
    if ((kind === 'keepout' || kind === 'material') && observed.box_mm !== undefined) {
      summary = probeSummary(observed, observed);
    } else if (observed.positions_mm !== undefined) {
      summary = positionedSummary(observed, observed);
    } else if (observed.expected_mm !== undefined) {
      summary = `Expected ${number(observed.expected_mm)} mm ± ${number(observed.tolerance_mm)} mm; measured ${number(observed.measured_mm)} mm.`;
    } else if (observed.expected_count !== undefined) {
      const diameters = [...new Set<number>((observed.cylinders || []).map((c: Evidence) => c.diameter_mm))]
        .sort((a, b) => Math.abs(a - observed.expected_diameter_mm) - Math.abs(b - observed.expected_diameter_mm));
      summary = `Expected ${observed.expected_count} cylinders at diameter ${number(observed.expected_diameter_mm)} mm ± ${number(observed.tolerance_mm)} mm; matched ${observed.matched_count}. Measured axis diameters: ${diameters.slice(0, 6).map(number).join(', ') || 'none'} mm${diameters.length > 6 ? ' (more in receipt)' : ''}.`;
    } else if (observed.expected_displacement_mm !== undefined) {
      summary = `Expected unchanged axes; maximum center displacement ${number(observed.max_displacement_mm)} mm; diameter change ${number(observed.max_diameter_change_mm)} mm; tolerance ${number(observed.tolerance_mm)} mm.`;
    }
    rows.appendChild(makeReviewRow({label: `${check.check_id} (${required.has(check.check_id) ? 'required' : 'advisory'})`,
      status: check.state === 'pass' ? 'pass' : check.state === 'fail' ? 'fail' : 'info',
      badge: check.state, summary}));
  }
}
