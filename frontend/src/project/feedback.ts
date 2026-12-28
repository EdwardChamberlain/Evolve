/** Asks whether observations and diagnostics may be shared; nothing is sent without it. */
import { byId } from '../viewer/dom';

interface FeedbackPolicy {
  enabled: boolean;
  recipient: string;
  scope: string;
}

const feedbackPanel = byId('feedback-panel');
const feedbackToggle = byId<HTMLButtonElement>('feedback-toggle');
const feedbackEnabled = byId<HTMLInputElement>('feedback-enabled');
const feedbackSave = byId<HTMLButtonElement>('feedback-save');
const feedbackPayload = byId<HTMLTextAreaElement>('feedback-payload');
const feedbackAuthorize = byId<HTMLInputElement>('feedback-authorize');
const feedbackSend = byId<HTMLButtonElement>('feedback-send');
const feedbackResult = byId('feedback-result');
let feedbackPolicy: FeedbackPolicy | null = null;
let feedbackFileSequence = 0;

const feedbackToken = location.pathname.split('/')[2];

async function feedbackRequest(route: string, payload?: object) {
  const response = await fetch('feedback/' + route, {
    method:payload ? 'POST' : 'GET', cache:'no-store',
    headers:{'Content-Type':'application/json', 'X-AgentCAD-Feedback-Token':feedbackToken},
    ...(payload ? {body:JSON.stringify({...payload, human_authorized:true, recipient:feedbackPolicy?.recipient})} : {})
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Feedback unavailable');
  return data;
}

export function feedbackPolicyLoaded() {
  return feedbackPolicy !== null;
}

export async function loadFeedbackPolicy() {
  feedbackSave.disabled = true; feedbackEnabled.disabled = true;
  try {
    const policy: FeedbackPolicy = await feedbackRequest('policy');
    feedbackPolicy = policy;
    feedbackEnabled.checked = policy.enabled;
    feedbackToggle.textContent = 'Feedback sharing: ' + (policy.enabled ? 'on' : 'off');
    byId('feedback-recipient').textContent = 'Recipient: AgentCAD team — ' + policy.recipient;
    byId('feedback-scope').textContent = 'Build root: ' + policy.scope;
    feedbackSave.disabled = false; feedbackEnabled.disabled = false;
    feedbackSend.disabled = !feedbackAuthorize.checked;
  } catch (error) {
    feedbackPolicy = null; feedbackSend.disabled = true;
    feedbackToggle.textContent = 'Feedback sharing: unavailable';
    feedbackResult.textContent = (error as Error).message;
  }
}

feedbackToggle.onclick = () => { feedbackPanel.hidden = !feedbackPanel.hidden; if (!feedbackPanel.hidden) loadFeedbackPolicy(); };

byId('feedback-close').onclick = () => { feedbackPanel.hidden = true; };

feedbackSave.onclick = async () => {
  feedbackSave.disabled = true;
  try {
    await feedbackRequest('policy', {enabled:feedbackEnabled.checked});
    await loadFeedbackPolicy();
    feedbackResult.textContent = 'Sharing choice saved.';
  } catch (error) { feedbackResult.textContent = (error as Error).message; feedbackSave.disabled = false; }
};

function resetDiagnosticAuthorization() { feedbackAuthorize.checked = false; feedbackSend.disabled = true; }

feedbackPayload.oninput = resetDiagnosticAuthorization;

byId('feedback-file').onchange = async (event: Event) => {
  resetDiagnosticAuthorization();
  const file = (event.target as HTMLInputElement).files?.[0], sequence = ++feedbackFileSequence;
  if (!file) return;
  try {
    if (file.size > 2_000_000) throw new Error('Choose diagnostic JSON smaller than 2 MB.');
    const text = await file.text();
    if (sequence !== feedbackFileSequence) return;
    feedbackPayload.value = text;
    resetDiagnosticAuthorization();
  } catch (error) { feedbackResult.textContent = (error as Error).message; }
};

feedbackAuthorize.onchange = () => { feedbackSend.disabled = !feedbackPolicy || !feedbackAuthorize.checked; };

feedbackSend.onclick = async () => {
  feedbackSend.disabled = true;
  try {
    const payload = JSON.parse(feedbackPayload.value);
    if (!payload || Array.isArray(payload) || typeof payload !== 'object' || !Object.keys(payload).length) throw new Error('Enter a nonempty JSON object.');
    const result = await feedbackRequest('diagnostics', {payload});
    feedbackResult.textContent = result.remote === 'sent'
      ? 'Diagnostics stored remotely. Notification: ' + (result.discord || 'unknown') + '.'
      : 'Upload not confirmed; local copy saved. ' + result.remote;
    resetDiagnosticAuthorization();
  } catch (error) { feedbackResult.textContent = (error as Error).message; resetDiagnosticAuthorization(); }
};
