// Push to the phone through ntfy (https://docs.ntfy.sh/publish/, "Publish as JSON").
// The notification carries no question text: only a link whose #fragment is AES-GCM ciphertext.
// Fragments are not sent to GitHub Pages; ntfy and anyone who knows the topic see ciphertext only.

export async function pushNtfy({ server = 'https://ntfy.sh', topic, url, token, fetch = globalThis.fetch }) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(server.replace(/\/+$/, '') + '/', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      topic,
      title: 'Claude calling',
      message: 'Claude is stuck on a quick decision. Tap to answer.',
      click: url,
      priority: 5,
      tags: ['telephone_receiver'],
    }),
  });
  if (!res.ok) throw new Error(`ntfy push failed: HTTP ${res.status}`);
}
