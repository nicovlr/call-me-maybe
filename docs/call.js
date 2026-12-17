// Phone side of call-me-maybe. Static page on GitHub Pages: no server ever sees the question.
// #pair=<key>.<topic>  stores the AES-GCM key in this browser (localStorage).
// #c=<ciphertext>      decrypts { token, vars } and starts the ElevenLabs conversation over WebRTC.
// SDK: @elevenlabs/client, Conversation.startSession({ conversationToken, connectionType: 'webrtc', dynamicVariables })
// https://elevenlabs.io/docs/agents-platform/libraries/java-script (version pinned below).
import { decryptJson } from './cmm-crypto.js';

const SDK_URL = 'https://cdn.jsdelivr.net/npm/@elevenlabs/client@1.44.0/+esm';
const $ = (id) => document.getElementById(id);
const say = (id, text) => ($(id).textContent = text);
const status = (text) => say('status', text);

function idle() {
  const topic = localStorage.getItem('cmm.topic');
  say('question', topic ? 'This phone is paired.' : 'This phone is not paired yet.');
  say('options', topic ? `ntfy topic: ${topic}. Claude will ring here when it is stuck.` : 'On your laptop, run: call-me-maybe pair');
}

function pair(value) {
  const [key, topic] = String(value).split('.');
  if (!/^[A-Za-z0-9_-]{43}$/.test(key || '') || !/^[A-Za-z0-9_-]{1,64}$/.test(topic || '')) {
    say('question', 'That pairing link looks broken.');
    say('options', 'Run call-me-maybe pair again and copy the whole link.');
    return;
  }
  localStorage.setItem('cmm.key', key);
  localStorage.setItem('cmm.topic', topic);
  say('question', 'Paired.');
  say('options', `Now subscribe to "${topic}" in the ntfy app. Then you can close this tab.`);
}

async function ring(ciphertext) {
  const key = localStorage.getItem('cmm.key');
  if (!key) return idle();
  let p;
  try {
    p = await decryptJson(key, ciphertext);
  } catch {
    say('question', 'This call is not for this phone.');
    say('options', 'Wrong key, or the link was changed on the way. Pair again if you rotated the key.');
    return;
  }
  const used = JSON.parse(localStorage.getItem('cmm.used') || '[]');
  if (p.v !== 1 || typeof p.exp !== 'number' || Date.now() > p.exp) {
    say('question', 'This call expired.');
    say('options', 'Claude is waiting for you at the keyboard.');
    return;
  }
  if (used.includes(p.id)) {
    say('question', 'Already answered.');
    say('options', '');
    return;
  }
  say('question', p.vars.question);
  say('options', p.vars.options);
  $('pickup').hidden = false;
  $('decline').hidden = false;

  $('decline').onclick = () => {
    markUsed(used, p.id);
    $('pickup').hidden = $('decline').hidden = true;
    status('Okay. Claude will wait for you at the keyboard.');
  };

  $('pickup').onclick = async () => {
    markUsed(used, p.id);
    $('pickup').hidden = $('decline').hidden = true;
    status('Connecting…');
    try {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
      mic.getTracks().forEach((t) => t.stop());
      const { Conversation } = await import(SDK_URL);
      const conv = await Conversation.startSession({
        conversationToken: p.token,
        connectionType: 'webrtc',
        dynamicVariables: p.vars,
        onConnect: () => status('On the line. Speak normally.'),
        onModeChange: ({ mode }) => status(mode === 'speaking' ? 'Claude is talking…' : 'Listening…'),
        onError: (message) => status(`Error: ${message}`),
        onDisconnect: () => {
          $('hangup').hidden = true;
          status('Call ended. Claude has your answer. You can close this tab.');
        },
      });
      $('hangup').hidden = false;
      $('hangup').onclick = () => conv.endSession();
    } catch (e) {
      status(`Could not start the call: ${e.message || e}. Claude will wait for you at the keyboard.`);
    }
  };
}

function markUsed(used, id) {
  localStorage.setItem('cmm.used', JSON.stringify([...used, id].slice(-50)));
}

const params = new URLSearchParams(location.hash.slice(1));
// The fragment holds a key or a token: take it out of the address bar and the history right away.
history.replaceState(null, '', location.pathname);
if (params.has('pair')) pair(params.get('pair'));
else if (params.has('c')) ring(params.get('c'));
else idle();
