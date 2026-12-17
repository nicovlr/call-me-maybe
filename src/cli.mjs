import { parseArgs } from 'node:util';
import { loadConfig, saveConfig, isAway, configPath } from './config.mjs';
import { buildAgentPayload } from './agent.mjs';
import { makeClient, DEFAULT_BASE } from './elevenlabs.mjs';
import { hashPin, newKey, randomId } from './crypto.mjs';
import { askByPhone } from './ask.mjs';
import { runClaudeHook } from './hook.mjs';
import { runMcpStdio } from './mcp.mjs';

const HELP = `call-me-maybe: answer Claude Code questions by phone while you are away.

  call-me-maybe setup [--pin 1234] [--voice-id ID] [--language en] [--llm NAME] [--dry-run]
                      [--mode webrtc|twilio] [--phone-number-id ID --to +33...] [--force]
  call-me-maybe pair [--new] [--page-url URL] [--ntfy-server URL]
  call-me-maybe away on [hours] | off | status
  call-me-maybe ask "Postgres or SQLite?" --options "Postgres|SQLite" [--context "..."]
                    [--mode webrtc|twilio] [--dry-run] [--json]
  call-me-maybe status
  call-me-maybe hook claude      (Claude Code PreToolUse hook: JSON on stdin)
  call-me-maybe mcp              (stdio MCP server with the ask_me_by_phone tool)

The API key comes only from ELEVENLABS_API_KEY. Config: ${configPath()}`;

const OPTIONS = {
  pin: { type: 'string' },
  'no-pin': { type: 'boolean' },
  'voice-id': { type: 'string' },
  language: { type: 'string' },
  llm: { type: 'string' },
  mode: { type: 'string' },
  'phone-number-id': { type: 'string' },
  to: { type: 'string' },
  'page-url': { type: 'string' },
  'ntfy-server': { type: 'string' },
  force: { type: 'boolean' },
  new: { type: 'boolean' },
  options: { type: 'string' },
  context: { type: 'string' },
  'dry-run': { type: 'boolean' },
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
};

const out = (s) => process.stdout.write(s + '\n');
const errOut = (s) => process.stderr.write(s + '\n');

async function readStdin() {
  let s = '';
  for await (const chunk of process.stdin) s += chunk;
  return s;
}

export async function main(argv, env = process.env) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (e) {
    errOut(`${e.message}\n\n${HELP}`);
    return 1;
  }
  const { values: o, positionals: [cmd, ...rest] } = parsed;
  if (o.version) return out('0.1.0'), 0;
  if (!cmd || o.help || cmd === 'help') return out(HELP), 0;

  try {
    switch (cmd) {
      case 'setup':
        return await setup(o, env);
      case 'pair':
        return pair(o, env);
      case 'away':
        return away(rest, env);
      case 'status':
        return status(env);
      case 'ask':
        return await ask(rest, o, env);
      case 'hook': {
        if (rest[0] !== 'claude') throw new Error('Usage: call-me-maybe hook claude');
        const res = await runClaudeHook(await readStdin(), { config: loadConfig(env), env, log: errOut });
        if (res) out(res);
        return 0; // never block Claude Code because of us
      }
      case 'mcp':
        runMcpStdio({ loadConfig: () => loadConfig(env), env });
        return new Promise(() => {}); // runs until stdin closes
      default:
        errOut(`Unknown command: ${cmd}\n\n${HELP}`);
        return 1;
    }
  } catch (e) {
    errOut(`call-me-maybe: ${e.message}`);
    return 1;
  }
}

async function setup(o, env) {
  const cfg = loadConfig(env);
  if (o.mode) {
    if (!['webrtc', 'twilio'].includes(o.mode)) throw new Error('--mode is webrtc or twilio');
    cfg.mode = o.mode;
  }
  if (o['page-url']) cfg.pageUrl = o['page-url'];
  if (o['phone-number-id']) cfg.twilio.phoneNumberId = o['phone-number-id'];
  if (o.to) {
    if (!/^\+\d{6,15}$/.test(o.to)) throw new Error('--to must look like +15555550123');
    cfg.twilio.toNumber = o.to;
  }
  const pin = o.pin ?? env.CALL_ME_MAYBE_PIN;
  if (o['no-pin']) cfg.pinHash = null;
  else if (pin) cfg.pinHash = hashPin(String(pin));

  if (!cfg.agentId || o.force) {
    const payload = buildAgentPayload({ language: o.language, voiceId: o['voice-id'], llm: o.llm });
    if (o['dry-run']) {
      out(`Would POST ${DEFAULT_BASE}/v1/convai/agents/create with:\n${JSON.stringify(payload, null, 2)}`);
      return 0;
    }
    if (!env.ELEVENLABS_API_KEY) throw new Error('Set ELEVENLABS_API_KEY first (ElevenLabs > Developers > API keys).');
    const client = makeClient({ apiKey: env.ELEVENLABS_API_KEY, baseUrl: env.ELEVENLABS_BASE_URL || DEFAULT_BASE });
    const r = await client.createAgent(payload);
    if (!r?.agent_id) throw new Error('ElevenLabs returned no agent_id.');
    cfg.agentId = r.agent_id;
    out(`Agent created: ${cfg.agentId}`);
  } else if (o['dry-run']) {
    out(`Agent already set (${cfg.agentId}). Use --force to create a new one.`);
    return 0;
  }
  const file = saveConfig(cfg, env);
  out(`Saved ${file}`);
  if (!cfg.pinHash) out('No PIN set. Strongly advised for Twilio mode: call-me-maybe setup --pin <4-8 digits>');
  if (cfg.mode === 'webrtc' && !cfg.pairKey) out('Next: call-me-maybe pair');
  else out('Next: call-me-maybe away on');
  return 0;
}

function pair(o, env) {
  const cfg = loadConfig(env);
  if (o['page-url']) cfg.pageUrl = o['page-url'];
  if (o['ntfy-server']) cfg.ntfyServer = o['ntfy-server'];
  if (!cfg.pairKey || o.new) cfg.pairKey = newKey();
  if (!cfg.ntfyTopic || o.new) cfg.ntfyTopic = `cmm-${randomId(12)}`;
  saveConfig(cfg, env);
  const url = `${cfg.pageUrl}#pair=${cfg.pairKey}.${cfg.ntfyTopic}`;
  out(`1. Install the ntfy app on your phone and subscribe to this topic (server ${cfg.ntfyServer}):

     ${cfg.ntfyTopic}

2. Open this link once on the same phone. It stores the encryption key in that browser.
   It holds the key: do not paste it anywhere else.

     ${url}

3. Turn on away mode when you leave: call-me-maybe away on
   Run "call-me-maybe pair --new" to rotate the key and topic.`);
  return 0;
}

function away([action = 'status', hours], env) {
  const cfg = loadConfig(env);
  if (action === 'on') {
    const h = hours === undefined ? 8 : Number(hours);
    if (!(h > 0 && h <= 72)) throw new Error('Hours must be between 0 and 72.');
    cfg.awayUntil = new Date(Date.now() + h * 3600e3).toISOString();
    saveConfig(cfg, env);
    out(`Away mode on until ${cfg.awayUntil}. Claude may ring you when it is stuck.`);
  } else if (action === 'off') {
    cfg.awayUntil = null;
    saveConfig(cfg, env);
    out('Away mode off. Questions stay in the terminal.');
  } else if (action === 'status') {
    out(isAway(cfg) ? `Away until ${cfg.awayUntil}.` : 'Away mode is off.');
  } else throw new Error('Usage: call-me-maybe away on [hours] | off | status');
  return 0;
}

function status(env) {
  const c = loadConfig(env);
  const yn = (b) => (b ? 'yes' : 'no');
  out(`agent:        ${c.agentId ?? 'none (run setup)'}
mode:         ${c.mode}
phone paired: ${yn(c.pairKey && c.ntfyTopic)}
twilio:       ${c.twilio.phoneNumberId ? `${c.twilio.phoneNumberId} -> ${c.twilio.toNumber}` : 'not set'}
PIN:          ${yn(c.pinHash)}
away:         ${isAway(c) ? `until ${c.awayUntil}` : 'off'}
API key env:  ${yn(env.ELEVENLABS_API_KEY)}`);
  return 0;
}

async function ask([question], o, env) {
  if (!question || !o.options) throw new Error('Usage: call-me-maybe ask "<question>" --options "A|B|C"');
  const options = o.options.split('|').map((s) => s.trim()).filter(Boolean);
  const config = loadConfig(env);
  if (!o['dry-run']) errOut('Ringing your phone...');
  const r = await askByPhone({ questions: [{ question, options }], context: o.context, mode: o.mode, dryRun: o['dry-run'] }, { config, env });
  if (o.json || r.status === 'dry_run') {
    out(JSON.stringify(r, null, 2));
  } else if (r.status === 'answered') {
    out(r.answers[0]);
    if (r.note) errOut(`Note (untrusted): ${r.note}`);
  } else {
    errOut(`No answer: ${r.status}${r.heard ? ` (heard "${r.heard}")` : ''}`);
  }
  if (r.status === 'answered' || r.status === 'dry_run') return 0;
  return r.status === 'wait' ? 3 : 2;
}
