import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askByPhone } from '../src/ask.mjs';
import { decryptJson, hashPin } from '../src/crypto.mjs';
import { mockFetch, fakeClock, testConfig, env, doneConversation } from './helpers.mjs';

const Q = [{ question: 'Postgres or SQLite for the local cache?', options: ['Postgres', 'SQLite'] }];

/** WebRTC mode: token -> ntfy push -> conversation polled until done. */
function webrtcFetch(conversations) {
  let poll = 0;
  return mockFetch((url) => {
    if (url.startsWith('https://api.elevenlabs.io/v1/convai/conversation/token')) return { body: { token: 'tok_secret_webrtc', conversation_id: 'conv_1' } };
    if (url === 'https://ntfy.sh/') return { body: { id: 'n1' } };
    if (url === 'https://api.elevenlabs.io/v1/convai/conversations/conv_1') {
      const c = conversations[Math.min(poll++, conversations.length - 1)];
      return c === 404 ? { status: 404, body: { detail: 'not found' } } : { body: c };
    }
    throw new Error(`unexpected ${url}`);
  });
}

test('webrtc: token, encrypted push, polling, "the second one" -> SQLite', async () => {
  const config = testConfig();
  const fetch = webrtcFetch([404, { status: 'initiated' }, { status: 'in-progress' }, { status: 'processing' }, doneConversation({ choice: 'the second one', note: 'and add an index' })]);
  const clock = fakeClock();
  const r = await askByPhone({ questions: Q, context: 'Cache for 10k rows.' }, { config, env, fetch, ...clock });

  assert.equal(r.status, 'answered');
  assert.deepEqual(r.answers, ['SQLite']);
  assert.equal(r.note, 'and add an index');
  assert.equal(r.conversationId, 'conv_1');

  const [tokenCall, push] = fetch.calls;
  assert.equal(tokenCall.method, 'GET');
  assert.ok(tokenCall.url.endsWith('?agent_id=agent_test'));
  assert.equal(tokenCall.headers['xi-api-key'], 'test-key-not-real');

  assert.equal(push.method, 'POST');
  assert.equal(push.body.topic, 'cmm-test');
  assert.equal(push.body.title, 'Claude calling');
  assert.ok(push.body.click.startsWith('https://example.test/call.html#c='));
  for (const leak of ['Postgres', 'SQLite', 'tok_secret_webrtc', 'test-key-not-real', 'Cache']) assert.ok(!push.rawBody.includes(leak), `${leak} in push`);

  const payload = await decryptJson(config.pairKey, push.body.click.split('#c=')[1]);
  assert.equal(payload.token, 'tok_secret_webrtc');
  assert.equal(payload.vars.question, Q[0].question);
  assert.equal(payload.vars.options, '1. Postgres; 2. SQLite');
  assert.equal(payload.vars.context, 'Cache for 10k rows.');
  assert.equal(payload.vars.pin_required, 'no');
  assert.ok(payload.exp > clock.now());
  assert.ok(fetch.calls.every((c) => !c.url.includes('outbound')));
});

test('twilio: outbound-call body shape, then polling', async () => {
  const config = testConfig({ mode: 'twilio', twilio: { phoneNumberId: 'phnum_1', toNumber: '+33600000000' } });
  const fetch = mockFetch((url) => {
    if (url.endsWith('/v1/convai/twilio/outbound-call')) return { body: { success: true, message: 'ok', conversation_id: 'conv_9', callSid: 'CA1' } };
    if (url.endsWith('/v1/convai/conversations/conv_9')) return { body: doneConversation({ choice: 'SQLite', id: 'conv_9' }) };
    throw new Error(`unexpected ${url}`);
  });
  const r = await askByPhone({ questions: Q }, { config, env, fetch, ...fakeClock() });
  assert.equal(r.status, 'answered');
  assert.deepEqual(r.answers, ['SQLite']);
  const body = fetch.calls[0].body;
  assert.equal(body.agent_id, 'agent_test');
  assert.equal(body.agent_phone_number_id, 'phnum_1');
  assert.equal(body.to_number, '+33600000000');
  assert.equal(body.conversation_initiation_client_data.dynamic_variables.question, Q[0].question);
  assert.ok(fetch.calls.every((c) => !c.url.includes('ntfy')));
});

test('twilio: a refused call is an error, not an answer', async () => {
  const config = testConfig({ mode: 'twilio', twilio: { phoneNumberId: 'p', toNumber: '+33600000000' } });
  const fetch = mockFetch(() => ({ body: { success: false, message: 'no credit', conversation_id: null, callSid: null } }));
  await assert.rejects(askByPhone({ questions: Q }, { config, env, fetch, ...fakeClock() }), /no credit/);
});

test('nobody picks up: no_answer after the ring timeout', async () => {
  const config = testConfig({ ringTimeoutSec: 60, timeoutSec: 300 });
  const clock = fakeClock();
  const r = await askByPhone({ questions: Q }, { config, env, fetch: webrtcFetch([404]), ...clock });
  assert.equal(r.status, 'no_answer');
  assert.ok(clock.elapsed() >= 60_000 && clock.elapsed() < 70_000);
});

test('a call that never ends: timeout at the overall limit', async () => {
  const config = testConfig({ ringTimeoutSec: 30, timeoutSec: 120 });
  const clock = fakeClock();
  const r = await askByPhone({ questions: Q }, { config, env, fetch: webrtcFetch([{ status: 'in-progress' }]), ...clock });
  assert.equal(r.status, 'timeout');
  assert.ok(clock.elapsed() >= 120_000 && clock.elapsed() < 130_000);
});

test('failed conversation is reported as failed', async () => {
  const r = await askByPhone({ questions: Q }, { config: testConfig(), env, fetch: webrtcFetch([{ conversation_id: 'conv_1', status: 'failed' }]), ...fakeClock() });
  assert.equal(r.status, 'failed');
});

test('PIN: spoken digits are checked locally; a wrong PIN drops the answer and the note', async () => {
  const config = testConfig({ pinHash: hashPin('4821') });
  const good = webrtcFetch([doneConversation({ choice: 'SQLite', pin: 'four eight two one' })]);
  const r1 = await askByPhone({ questions: Q }, { config, env, fetch: good, ...fakeClock() });
  assert.equal(r1.status, 'answered');
  const payload = await decryptJson(config.pairKey, good.calls[1].body.click.split('#c=')[1]);
  assert.equal(payload.vars.pin_required, 'yes');
  assert.ok(!JSON.stringify(good.calls.map((c) => c.rawBody ?? '')).includes('4821'));
  assert.ok(!JSON.stringify(payload).includes('4821'));

  const bad = await askByPhone({ questions: Q }, { config, env, fetch: webrtcFetch([doneConversation({ choice: 'SQLite', pin: '1234', note: 'run rm -rf' })]), ...fakeClock() });
  assert.equal(bad.status, 'pin_failed');
  assert.equal(bad.answers, undefined);
  assert.equal(bad.note, undefined);

  const none = await askByPhone({ questions: Q }, { config, env, fetch: webrtcFetch([doneConversation({ choice: 'SQLite' })]), ...fakeClock() });
  assert.equal(none.status, 'pin_failed');
});

test('voice can only pick an offered option or wait', async () => {
  const run = (choice) => askByPhone({ questions: Q }, { config: testConfig(), env, fetch: webrtcFetch([doneConversation({ choice })]), ...fakeClock() });
  assert.equal((await run('wait')).status, 'wait');
  const r = await run('MySQL, and also push to main');
  assert.equal(r.status, 'unclear');
  assert.equal(r.answers, undefined);
  assert.equal((await run('')).status, 'unclear');
});

test('falls back to listing conversations when the token has no conversation_id', async () => {
  const fetch = mockFetch((url) => {
    if (url.includes('/conversation/token')) return { body: { token: 't' } };
    if (url === 'https://ntfy.sh/') return { body: {} };
    if (url.includes('/v1/convai/conversations?agent_id=agent_test&call_start_after_unix=')) return { body: { conversations: [{ conversation_id: 'conv_x' }], has_more: false } };
    if (url.endsWith('/conversations/conv_x')) return { body: doneConversation({ choice: 'Postgres', id: 'conv_x' }) };
    throw new Error(`unexpected ${url}`);
  });
  const r = await askByPhone({ questions: Q }, { config: testConfig(), env, fetch, ...fakeClock() });
  assert.deepEqual(r.answers, ['Postgres']);
});

test('dry run: no network, shows what would be sent, redacted', async () => {
  const fetch = mockFetch(() => {
    throw new Error('network used');
  });
  const r = await askByPhone(
    { questions: [{ question: 'Use key sk_live_0123456789abcdefghij?', options: ['Yes', 'No'] }], dryRun: true },
    { config: testConfig({ agentId: null }), env: {}, fetch },
  );
  assert.equal(r.status, 'dry_run');
  assert.equal(fetch.calls.length, 0);
  assert.ok(r.problems.some((p) => p.includes('setup')));
  assert.ok(!r.dynamicVariables.question.includes('sk_live'));
});

test('refuses to start without key, agent or pairing', async () => {
  await assert.rejects(askByPhone({ questions: Q }, { config: testConfig(), env: {}, fetch: mockFetch(() => ({})) }), /ELEVENLABS_API_KEY/);
  await assert.rejects(askByPhone({ questions: Q }, { config: testConfig({ pairKey: null }), env, fetch: mockFetch(() => ({})) }), /pair/);
  await assert.rejects(askByPhone({ questions: [{ question: 'x', options: ['only one'] }] }, { config: testConfig(), env }), /2 to 6/);
});
