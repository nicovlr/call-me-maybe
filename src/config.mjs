import { readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const DEFAULTS = {
  mode: 'webrtc', // 'webrtc' (no phone number) or 'twilio'
  pageUrl: 'https://nicovlr.github.io/call-me-maybe/call.html',
  ntfyServer: 'https://ntfy.sh',
  ntfyTopic: null,
  pairKey: null,
  agentId: null,
  pinHash: null,
  twilio: { phoneNumberId: null, toNumber: null },
  awayUntil: null,
  ringTimeoutSec: 150, // how long to wait for you to pick up
  timeoutSec: 540, // the whole ask, under the 600 s hook timeout
};

export function configDir(env = process.env) {
  if (env.CALL_ME_MAYBE_CONFIG_DIR) return env.CALL_ME_MAYBE_CONFIG_DIR;
  return join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'call-me-maybe');
}

export const configPath = (env = process.env) => join(configDir(env), 'config.json');

export function loadConfig(env = process.env) {
  let saved = {};
  try {
    saved = JSON.parse(readFileSync(configPath(env), 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`Cannot read ${configPath(env)}: ${e.message}`);
  }
  return { ...DEFAULTS, ...saved, twilio: { ...DEFAULTS.twilio, ...(saved.twilio || {}) } };
}

export function saveConfig(cfg, env = process.env) {
  const dir = configDir(env);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = configPath(env);
  writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
  chmodSync(file, 0o600);
  return file;
}

export function isAway(cfg, now = Date.now()) {
  return Boolean(cfg.awayUntil) && Date.parse(cfg.awayUntil) > now;
}
