import { redact } from './redact.mjs';
import { matchAnswers, normalizePin } from './match.mjs';
import { verifyPin, encryptJson, randomId } from './crypto.mjs';
import { makeClient, pollConversation, DEFAULT_BASE } from './elevenlabs.mjs';
import { pushNtfy } from './notify.mjs';

const LIMITS = { question: 300, option: 80, context: 400, note: 300 };
const PAYLOAD_TTL_MS = 10 * 60 * 1000;

export function validateQuestions(questions) {
  if (!Array.isArray(questions) || questions.length < 1 || questions.length > 4) throw new Error('Ask 1 to 4 questions.');
  for (const q of questions) {
    if (!q || typeof q.question !== 'string' || !q.question.trim()) throw new Error('Each question needs text.');
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6) throw new Error('Each question needs 2 to 6 options.');
    if (q.options.some((o) => typeof o !== 'string' || !o.trim())) throw new Error('Options must be non-empty strings.');
  }
}

/** What the agent hears. Everything is redacted and trimmed first. */
export function buildVariables(questions, context, pinRequired) {
  const qs = questions.map((q) => ({
    question: redact(q.question, LIMITS.question),
    options: q.options.map((o) => redact(o, LIMITS.option)),
  }));
  const list = (opts) => opts.map((o, i) => `${i + 1}. ${o}`).join('; ');
  const one = qs.length === 1;
  const question = one ? qs[0].question : qs.map((q, i) => `Question ${i + 1}: ${q.question}`).join(' ');
  const options = one ? list(qs[0].options) : qs.map((q, i) => `Question ${i + 1}: ${list(q.options)}`).join('. ');
  let opening;
  if (pinRequired) opening = 'Sorry to interrupt. Your PIN first, please.';
  else if (one) opening = `Quick one: ${question}`;
  else opening = `Sorry, ${qs.length} quick questions. First one: ${qs[0].question}`;
  return {
    vars: { question, options, context: redact(context, LIMITS.context), opening, pin_required: pinRequired ? 'yes' : 'no' },
    labels: qs.map((q) => q.options),
  };
}

/** Turns a finished conversation into a decision. Only offered options, "wait", or nothing. */
export function interpretConversation(polled, { pinHash, labels, originalLabels }) {
  const conv = polled.conversation;
  const base = { conversationId: conv?.conversation_id ?? null, callSuccessful: conv?.analysis?.call_successful ?? null };
  if (polled.outcome !== 'done') return { ...base, status: polled.outcome };
  const dc = conv.analysis?.data_collection_results || {};
  const field = (k) => (dc[k]?.value == null ? '' : String(dc[k].value).trim());
  // PIN first: if it is wrong we ignore everything else that was said, the note included.
  if (pinHash && !verifyPin(normalizePin(field('pin')), pinHash)) return { ...base, status: 'pin_failed' };
  const note = redact(field('note'), LIMITS.note);
  const m = matchAnswers(field('choice'), labels);
  if (!m) return { ...base, status: 'unclear', heard: redact(field('choice'), 120), note };
  if (m.wait) return { ...base, status: 'wait', note };
  return { ...base, status: 'answered', indexes: m.indexes, answers: m.indexes.map((i, q) => originalLabels[q][i]), note };
}

/**
 * Rings the phone and waits for the decision.
 * input: { questions: [{ question, options: [label] }], context, mode, dryRun }
 * deps:  { config, env, fetch, now, sleep, intervalMs }
 * Returns { status: answered | wait | unclear | pin_failed | no_answer | timeout | failed | dry_run, ... }
 */
export async function askByPhone(input, deps) {
  const { questions, context = '', dryRun = false } = input;
  const { config, env = process.env, fetch = globalThis.fetch, now = Date.now } = deps;
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  validateQuestions(questions);
  const mode = input.mode || config.mode || 'webrtc';
  if (mode !== 'webrtc' && mode !== 'twilio') throw new Error(`Unknown mode "${mode}" (webrtc or twilio).`);

  const { vars, labels } = buildVariables(questions, context, Boolean(config.pinHash));
  const problems = [];
  if (!config.agentId) problems.push('no agent yet: run `call-me-maybe setup`');
  if (!dryRun && !env.ELEVENLABS_API_KEY) problems.push('ELEVENLABS_API_KEY is not set');
  if (mode === 'webrtc' && (!config.pairKey || !config.ntfyTopic)) problems.push('no paired phone: run `call-me-maybe pair`');
  if (mode === 'twilio' && (!config.twilio.phoneNumberId || !config.twilio.toNumber))
    problems.push('Twilio mode needs `setup --phone-number-id <id> --to <+number>`');

  if (dryRun) {
    const steps =
      mode === 'webrtc'
        ? [
            `GET /v1/convai/conversation/token?agent_id=${config.agentId ?? '<agent>'}`,
            `POST ${config.ntfyServer} topic=${config.ntfyTopic ?? '<topic>'} click=${config.pageUrl}#c=<AES-GCM ciphertext>`,
            'GET /v1/convai/conversations/{conversation_id} every 3 s until done',
          ]
        : [
            `POST /v1/convai/twilio/outbound-call to=${config.twilio.toNumber ?? '<number>'}`,
            'GET /v1/convai/conversations/{conversation_id} every 3 s until done',
          ];
    return { status: 'dry_run', mode, problems, steps, dynamicVariables: vars };
  }
  if (problems.length) throw new Error(problems.join('; '));

  const client = makeClient({ apiKey: env.ELEVENLABS_API_KEY, baseUrl: env.ELEVENLABS_BASE_URL || DEFAULT_BASE, fetch });
  let getId;
  if (mode === 'webrtc') {
    const startedUnix = Math.floor(now() / 1000) - 5;
    const t = await client.getWebrtcToken(config.agentId);
    if (!t?.token) throw new Error('ElevenLabs returned no conversation token.');
    let conversationId = t.conversation_id || null;
    const payload = { v: 1, id: randomId(), exp: now() + PAYLOAD_TTL_MS, token: t.token, vars };
    const url = `${config.pageUrl}#c=${await encryptJson(config.pairKey, payload)}`;
    await pushNtfy({ server: config.ntfyServer, topic: config.ntfyTopic, url, token: env.NTFY_TOKEN, fetch });
    getId = async () => {
      if (!conversationId) {
        const r = await client.findConversation(config.agentId, startedUnix);
        conversationId = r?.conversations?.[0]?.conversation_id || null;
      }
      return conversationId;
    };
  } else {
    const r = await client.outboundCall({
      agentId: config.agentId,
      phoneNumberId: config.twilio.phoneNumberId,
      toNumber: config.twilio.toNumber,
      dynamicVariables: vars,
    });
    if (!r?.success || !r.conversation_id) throw new Error(`Twilio call not started: ${r?.message ?? 'no conversation_id'}`);
    getId = async () => r.conversation_id;
  }

  const polled = await pollConversation(client, getId, {
    timeoutMs: config.timeoutSec * 1000,
    ringTimeoutMs: config.ringTimeoutSec * 1000,
    intervalMs: deps.intervalMs ?? 3000,
    now,
    sleep,
  });
  return interpretConversation(polled, { pinHash: config.pinHash, labels, originalLabels: questions.map((q) => q.options) });
}
