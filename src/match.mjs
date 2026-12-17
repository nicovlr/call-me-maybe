// Turns what the caller said (as filled in by the agent's data collection) into one of the offered
// options. The voice can only pick an offered option or say "wait": anything else is no answer.

const norm = (s) =>
  String(s ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const hasPhrase = (hay, needle) => needle.length > 0 && ` ${hay} `.includes(` ${needle} `);

const WAIT = ['wait', 'later', 'not now', 'hold on', 'decide later', 'i ll decide', 'i ll check', 'ask me later', 'attends', 'attendez', 'plus tard'];

const ORDINALS = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6,
  '1st': 1, '2nd': 2, '3rd': 3, '4th': 4, '5th': 5, '6th': 6,
  premier: 1, premiere: 1, deuxieme: 2, troisieme: 3, quatrieme: 4,
  last: -1, dernier: -1, derniere: -1,
};
const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, un: 1, une: 1, deux: 2, trois: 3, quatre: 4 };

export function isWait(spoken) {
  const s = norm(spoken);
  return WAIT.some((w) => s === w || hasPhrase(s, w));
}

function byOrdinal(s, count) {
  const toks = s.split(' ');
  const pick = (vals) => {
    const uniq = [...new Set(vals.map((v) => (v === -1 ? count : v)))];
    return uniq.length === 1 && uniq[0] >= 1 && uniq[0] <= count ? uniq[0] - 1 : null;
  };
  // "the second one": an ordinal word wins over the "one" that follows it.
  const ords = toks.filter((t) => t in ORDINALS).map((t) => ORDINALS[t]);
  if (ords.length) return pick(ords);
  // "option 2", "number two", "2".
  const nums = toks.filter((t) => /^\d$/.test(t) || t in NUMBERS).map((t) => (/^\d$/.test(t) ? Number(t) : NUMBERS[t]));
  if (nums.length) return pick(nums);
  return null;
}

/** Returns the index of the matching option, or null. */
export function matchOption(spoken, labels) {
  const s = norm(spoken);
  if (!s) return null;
  const L = labels.map(norm);
  // 1. Exact label.
  const exact = L.indexOf(s);
  if (exact !== -1) return exact;
  // 2. A label said inside the sentence ("SQLite please"). A label nested in a longer one that was
  //    also said ("SQL" in "SQL Server") does not count. Two different labels said: ambiguous.
  const inside = L.map((_, i) => i).filter((i) => hasPhrase(s, L[i]));
  const outer = inside.filter((i) => !inside.some((j) => j !== i && L[j] !== L[i] && hasPhrase(L[j], L[i])));
  if (inside.length) return outer.length === 1 ? outer[0] : null;
  // 3. The sentence is part of exactly one label ("postgres" for "Postgres (recommended)").
  if (!/^(the|a|an|one|option|it|that|this)$/.test(s)) {
    const partOf = L.map((_, i) => i).filter((i) => hasPhrase(L[i], s));
    if (partOf.length === 1) return partOf[0];
  }
  // 4. Ordinals: "the second one", "option 2", "the last one".
  return byOrdinal(s, labels.length);
}

/**
 * Matches the agent's `choice` field against one or more questions.
 * Several questions: the agent is told to separate the labels with " | ", in order.
 * Returns { wait: true } | { indexes: number[] } | null.
 */
export function matchAnswers(choice, optionLists) {
  const raw = String(choice ?? '').trim();
  if (!raw) return null;
  if (optionLists.length === 1) {
    const i = matchOption(raw, optionLists[0]);
    if (i !== null) return { indexes: [i] };
    return isWait(raw) ? { wait: true } : null;
  }
  const parts = raw.split(/\s*[|;\n]\s*/).filter(Boolean);
  if (parts.length !== optionLists.length) return isWait(raw) ? { wait: true } : null;
  const indexes = parts.map((p, q) => matchOption(p, optionLists[q]));
  if (indexes.some((i) => i === null)) return isWait(raw) ? { wait: true } : null;
  return { indexes };
}

const DIGIT_WORDS = { zero: '0', oh: '0', o: '0', one: '1', two: '2', three: '3', four: '4', for: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9' };

/** "four eight two one", "4 8 2 1", "4821." -> "4821" */
export function normalizePin(spoken) {
  return norm(spoken)
    .split(' ')
    .map((t) => (/^\d+$/.test(t) ? t : DIGIT_WORDS[t] ?? ''))
    .join('');
}
