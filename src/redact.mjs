// Everything sent to ElevenLabs or into a push goes through redact() first.
// It is a best-effort filter for common secret shapes, not a guarantee.

const R = '[redacted]';

const RULES = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, R],
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi, `$1${R}@`],
  [/\b((?:[A-Za-z0-9]+[_-])*(?:SECRET|TOKEN|PASSWORD|PASSWD|PWD|API[_-]?KEY|ACCESS[_-]?KEY|PRIVATE[_-]?KEY|CREDENTIALS?)(?:[_-][A-Za-z0-9]+)*)(\s*[=:]\s*)(['"]?)[^\s'"]{3,}\3/gi, `$1$2${R}`],
  [/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{12,}/g, `$1 ${R}`],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, R],
  [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}/g, R],
  [/\b(?:sk|pk|rk)_(?:live_|test_)?[A-Za-z0-9]{16,}/g, R],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, R],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, R],
  [/\bglpat-[A-Za-z0-9_-]{16,}/g, R],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, R],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, R],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, R],
  [/\bnpm_[A-Za-z0-9]{30,}/g, R],
  [/\b[a-f0-9]{32,}\b/gi, R],
  [/[A-Za-z0-9+/_-]{40,}={0,2}/g, R],
];

export function redact(text, max = 2000) {
  let s = String(text ?? '');
  for (const [re, rep] of RULES) s = s.replace(re, rep);
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}
