import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULTS } from '../src/config.mjs';
import { newKey } from '../src/crypto.mjs';

/** fetch mock: handler(url, init, calls) -> { status, body }. Every call is recorded. No network. */
export function mockFetch(handler) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const call = { url: String(url), method: init.method || 'GET', headers: init.headers || {}, rawBody: init.body, body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const r = (await handler(call.url, call, calls)) || {};
    return new Response(r.body === undefined ? '' : JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  };
  fn.calls = calls;
  return fn;
}

export function fakeClock(start = 1_800_000_000_000) {
  let t = start;
  return { now: () => t, sleep: async (ms) => void (t += ms), elapsed: () => t - start };
}

export function testConfig(over = {}) {
  return {
    ...DEFAULTS,
    agentId: 'agent_test',
    pairKey: newKey(),
    ntfyTopic: 'cmm-test',
    pageUrl: 'https://example.test/call.html',
    ...over,
    twilio: { ...DEFAULTS.twilio, ...(over.twilio || {}) },
  };
}

export const env = { ELEVENLABS_API_KEY: 'test-key-not-real' };

export function doneConversation({ choice = '', pin = '', note = '', id = 'conv_1' } = {}) {
  const item = (k, value) => ({ data_collection_id: k, value, rationale: 'test' });
  return {
    conversation_id: id,
    status: 'done',
    transcript: [],
    analysis: { call_successful: 'success', data_collection_results: { choice: item('choice', choice), pin: item('pin', pin), note: item('note', note) } },
  };
}

export const tempDir = () => mkdtempSync(join(tmpdir(), 'cmm-test-'));
