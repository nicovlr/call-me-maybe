// Minimal ElevenLabs Agents API client (global fetch, no SDK). The API key is read from the
// environment by the caller and is never logged or written to disk.

export const DEFAULT_BASE = 'https://api.elevenlabs.io';

export class ApiError extends Error {
  constructor(status, body, path) {
    const detail = typeof body === 'string' ? body : JSON.stringify(body);
    super(`ElevenLabs ${path} -> HTTP ${status}: ${String(detail).slice(0, 300)}`);
    this.status = status;
  }
}

export function makeClient({ apiKey, baseUrl = DEFAULT_BASE, fetch = globalThis.fetch }) {
  async function call(method, path, body) {
    const headers = { 'xi-api-key': apiKey, accept: 'application/json' };
    if (body) headers['content-type'] = 'application/json';
    const res = await fetch(baseUrl + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) throw new ApiError(res.status, json ?? text, path.split('?')[0]);
    return json;
  }

  return {
    // https://elevenlabs.io/docs/api-reference/agents/create -> { agent_id }
    createAgent: (payload) => call('POST', '/v1/convai/agents/create', payload),

    // https://elevenlabs.io/docs/api-reference/conversations/get-webrtc-token -> { token, conversation_id }
    getWebrtcToken: (agentId) => call('GET', `/v1/convai/conversation/token?agent_id=${encodeURIComponent(agentId)}`),

    // https://elevenlabs.io/docs/api-reference/twilio/outbound-call
    // -> { success, message, conversation_id, callSid }
    outboundCall: ({ agentId, phoneNumberId, toNumber, dynamicVariables }) =>
      call('POST', '/v1/convai/twilio/outbound-call', {
        agent_id: agentId,
        agent_phone_number_id: phoneNumberId,
        to_number: toNumber,
        conversation_initiation_client_data: { dynamic_variables: dynamicVariables },
      }),

    // https://elevenlabs.io/docs/api-reference/conversations/get
    // status: initiated | in-progress | processing | done | failed
    getConversation: (id) => call('GET', `/v1/convai/conversations/${encodeURIComponent(id)}`),

    // Fallback if a token response ever comes without conversation_id: the newest conversation of
    // this agent started after `afterUnix` (GET /v1/convai/conversations, call_start_after_unix).
    findConversation: (agentId, afterUnix) =>
      call(
        'GET',
        `/v1/convai/conversations?agent_id=${encodeURIComponent(agentId)}&call_start_after_unix=${afterUnix}&page_size=1`,
      ),
  };
}

/**
 * Polls a conversation until it is done or failed.
 * A 404 or "initiated" means nobody picked up yet: after ringTimeoutMs that is "no_answer".
 * Returns { outcome: 'done' | 'failed' | 'no_answer' | 'timeout', conversation }.
 */
export async function pollConversation(client, getId, { timeoutMs, ringTimeoutMs, intervalMs = 3000, now = Date.now, sleep }) {
  const start = now();
  let picked = false;
  let conversation = null;
  for (;;) {
    const id = await getId();
    if (id) {
      try {
        conversation = await client.getConversation(id);
      } catch (e) {
        if (e.status !== 404) throw e;
        conversation = null;
      }
    }
    const status = conversation?.status;
    if (status === 'done') return { outcome: 'done', conversation };
    if (status === 'failed') return { outcome: 'failed', conversation };
    if (status === 'in-progress' || status === 'processing') picked = true;
    const elapsed = now() - start;
    if (!picked && elapsed >= ringTimeoutMs) return { outcome: 'no_answer', conversation };
    if (elapsed >= timeoutMs) return { outcome: 'timeout', conversation };
    await sleep(intervalMs);
  }
}
