/** Asks whether observations and diagnostics may be shared; nothing is sent without it. */
import { useRef } from 'react';
import { Icon } from '../shared/icons';
import { refresh, usePageState } from '../shared/store';

interface FeedbackPolicy {
  enabled: boolean;
  recipient: string;
  scope: string;
}

const token = location.pathname.split('/')[2];
const feedback = {
  open: false,
  policy: null as FeedbackPolicy | null,
  unavailable: false,
  choice: false,
  saving: false,
  payload: '',
  authorized: false,
  sending: false,
  result: '',
};
let fileSequence = 0;

function change(next: Partial<typeof feedback>) {
  Object.assign(feedback, next);
  refresh();
}

async function request(route: string, payload?: object) {
  const response = await fetch('feedback/' + route, {
    method: payload ? 'POST' : 'GET',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-AgentCAD-Feedback-Token': token },
    ...(payload && { body: JSON.stringify({ ...payload, human_authorized: true, recipient: feedback.policy?.recipient }) }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Feedback unavailable');
  return data;
}

export function feedbackPolicyLoaded() {
  return feedback.policy !== null;
}

export async function loadFeedbackPolicy() {
  try {
    const policy: FeedbackPolicy = await request('policy');
    change({ policy, choice: policy.enabled, unavailable: false });
  } catch (error) {
    change({ policy: null, unavailable: true, result: (error as Error).message });
  }
}

async function saveChoice() {
  change({ saving: true });
  try {
    await request('policy', { enabled: feedback.choice });
    await loadFeedbackPolicy();
    change({ result: 'Sharing choice saved.' });
  } catch (error) {
    change({ result: (error as Error).message });
  }
  change({ saving: false });
}

async function readFile(file: File | undefined) {
  const sequence = ++fileSequence;
  change({ authorized: false });
  if (!file) return;
  try {
    if (file.size > 2_000_000) throw new Error('Choose diagnostic JSON smaller than 2 MB.');
    const payload = await file.text();
    if (sequence === fileSequence) change({ payload, authorized: false });
  } catch (error) {
    change({ result: (error as Error).message });
  }
}

async function sendDiagnostics() {
  change({ sending: true });
  try {
    const payload = JSON.parse(feedback.payload);
    if (!payload || Array.isArray(payload) || typeof payload !== 'object' || !Object.keys(payload).length) {
      throw new Error('Enter a nonempty JSON object.');
    }
    const result = await request('diagnostics', { payload });
    change({
      result: result.remote === 'sent'
        ? 'Diagnostics stored remotely. Notification: ' + (result.discord || 'unknown') + '.'
        : 'Upload not confirmed; local copy saved. ' + result.remote,
    });
  } catch (error) {
    change({ result: (error as Error).message });
  }
  change({ sending: false, authorized: false });
}

export function FeedbackToggle() {
  usePageState();
  const state = feedback.policy ? (feedback.policy.enabled ? 'on' : 'off') : feedback.unavailable ? 'unavailable' : 'loading…';
  return (
    <button id="feedback-toggle" type="button" className="quiet-button" aria-expanded={feedback.open} onClick={() => {
      change({ open: !feedback.open });
      if (feedback.open) loadFeedbackPolicy();
    }}>Feedback sharing: {state}</button>
  );
}

export function FeedbackPanel() {
  usePageState();
  const file = useRef<HTMLInputElement>(null);
  if (!feedback.open) return null;
  const { policy } = feedback;
  return (
    <aside id="feedback-panel" className="side-panel" aria-label="Feedback sharing">
      <div className="side-panel-head">
        <h2>Feedback sharing</h2>
        <button id="feedback-close" type="button" className="button icon-button" aria-label="Close"
          onClick={() => change({ open: false })}><Icon name="close" size={16} /></button>
      </div>
      <p>Help improve AgentCAD, the project Evolve is built on, by sharing brief tool feedback automatically.</p>
      <p id="feedback-recipient">{policy && `Recipient: AgentCAD team — ${policy.recipient}`}</p>
      <p id="feedback-scope">{policy && `Build root: ${policy.scope}`}</p>
      <p>Off by default. When enabled, future brief agent observations (up to 2,000 characters) and the AgentCAD version go to the AgentCAD team at the recipient above. No command history, results, project files, paths or runtime details are attached. Observation text itself is shared: agents should omit private design details. Files and longer reports require a separate one-off sharing request. The receiving service also records your IP address. Enabling does not upload saved observations.</p>
      <label><input id="feedback-enabled" type="checkbox" disabled={!policy || feedback.saving} checked={feedback.choice}
        onChange={event => change({ choice: event.target.checked })} /> Share brief tool feedback automatically for this build root</label>
      <button id="feedback-save" type="button" className="button" disabled={!policy || feedback.saving} onClick={saveChoice}>Save sharing choice</button>
      <p>This choice persists across restarts for this build root and recipient only. Uncheck and save to revoke it. A request already in flight may finish.</p>
      <h3>Share diagnostics separately</h3>
      <p>Prepare a local payload with <code>agentcad feedback "observation" --diagnostics</code>. Open its JSON file here. Review the complete payload below; remove fields or redact values before sending. Only this edited JSON object will be uploaded to the recipient above.</p>
      <input id="feedback-file" ref={file} type="file" accept="application/json,.json" aria-label="Open local diagnostic JSON"
        onChange={event => readFile(event.target.files?.[0])} />
      <textarea id="feedback-payload" aria-label="Complete diagnostic payload; edit to redact" spellCheck={false}
        value={feedback.payload} onChange={event => change({ payload: event.target.value, authorized: false })} />
      <label><input id="feedback-authorize" type="checkbox" checked={feedback.authorized}
        onChange={event => change({ authorized: event.target.checked })} /> I reviewed the complete edited payload and authorize this diagnostic upload to the recipient above.</label>
      <button id="feedback-send" type="button" className="button" disabled={!policy || !feedback.authorized || feedback.sending}
        onClick={sendDiagnostics}>Send reviewed diagnostics once</button>
      <p id="feedback-result" role="status">{feedback.result}</p>
    </aside>
  );
}
