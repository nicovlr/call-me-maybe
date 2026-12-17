# call-me-maybe

**Your coding agent has your number now. It promises to only use it when it's stuck.**

Claude's blocked. It rings you, explains the fork in 20 seconds, and your spoken answer lands in
its own question. No phone number needed. Built on ElevenLabs Agents.

Think of it as a polite, slightly nervous intern. It hates interrupting you. It will only do it
if you said it could, and only to ask you to pick between options it already wrote down.

## Why

You start a long Claude Code run. You go make dinner. Twelve minutes in, Claude asks
"Postgres or SQLite?" and waits. For an hour. In silence. Like an intern who saw you on a call and
didn't dare knock.

call-me-maybe lets it knock. Once. Politely.

The 15-second version:

1. In the terminal, Claude asks: Postgres or SQLite?
2. Your phone buzzes: "Claude calling".
3. You tap it. A voice: "Hi, it's Claude. Quick one: Postgres or SQLite?"
4. You: "SQLite."
5. Back in the terminal, SQLite is picked and Claude carries on.

No Twilio account, no number to rent, no ngrok tunnel. The call runs in your phone's browser over
WebRTC. A real phone call through Twilio is there if you want it.

## Try it

You need Node 18+, an ElevenLabs account, and the free ntfy app on your phone.

```bash
npm install -g github:nicovlr/call-me-maybe    # no dependencies
export ELEVENLABS_API_KEY=...                    # in your shell profile, never in a file
CALL_ME_MAYBE_PIN=4821 call-me-maybe setup       # creates the voice agent in your account
call-me-maybe pair                               # prints an ntfy topic and a link
```

`pair` prints two things. Subscribe to the topic in the ntfy app. Open the link once on your
phone: it stores the encryption key in that browser. Then:

```bash
call-me-maybe ask "Postgres or SQLite?" --options "Postgres|SQLite" --dry-run   # free, no network
call-me-maybe away on          # 8 hours by default, `away on 2` for two
```

**Claude Code.** Install the plugin:

```
/plugin marketplace add nicovlr/call-me-maybe
/plugin install call-me-maybe@call-me-maybe
```

Nothing else changes. Claude keeps using AskUserQuestion. When away mode is on, a hook rings you
and fills in the answer. When it's off, the hook prints nothing and you get the normal dialog.

**Codex and other MCP clients.** Run `call-me-maybe mcp` as a stdio server. It exposes one tool,
`ask_me_by_phone`. For Claude Code without the plugin: `claude mcp add call-me-maybe -- call-me-maybe mcp`.
Make sure `ELEVENLABS_API_KEY` reaches the server's environment.

**Scripts.** `call-me-maybe ask` prints the picked label on stdout. Exit code 0 means answered,
3 means you said "wait", 2 means nobody decided.

**Real phone calls (optional).** Import a Twilio number in ElevenLabs, then:

```bash
call-me-maybe setup --mode twilio --phone-number-id <id> --to +15555550123
```

Set a PIN for this mode. Anyone can pick up a ringing phone.

`call-me-maybe status` shows what is set up. The skill in `skills/call-me-maybe` tells agents when
ringing is OK and when it isn't.

## How the call works

```
laptop                                   phone
------                                   -----
GET conversation token (ElevenLabs)
encrypt {token, question} with your key
push a link to ntfy  ------------------> "Claude calling"
                                         tap: static page on GitHub Pages
                                         decrypts the #fragment locally
                                         starts the ElevenLabs call over WebRTC
                                         you: "SQLite"
poll the conversation until done <------ (ElevenLabs fills in choice, pin, note)
check the PIN, match the choice
answer AskUserQuestion
```

The agent is created once by `setup`. Its prompt uses dynamic variables (`{{question}}`,
`{{options}}`, `{{context}}`), so the question is never baked into the agent. After the call,
ElevenLabs' data collection extracts three fields: `choice`, `pin`, `note`. Everything else
happens on your laptop.

The answer is matched against the options you offered. "SQLite", "sqlite please", "the second
one", "option 2" and "the last one" all land on SQLite. "MySQL" lands nowhere.

## Cost

ElevenLabs Agents run about $0.08 a minute. A call is capped at 3 minutes and should take under
one. Budget $0.16 for a chatty 2-minute call, plus the LLM tokens ElevenLabs bills on top. ntfy is
free. Twilio mode adds Twilio's own per-minute rate. A `--dry-run` costs nothing.

The intern is cheap. Still, it only calls when you're away and it's really stuck.

## What it will never do

- **Ring you when away mode is off.** Away mode also expires on its own (8 hours by default, 72 max).
- **Answer a permission prompt.** The hook only handles AskUserQuestion. It never answers
  PermissionRequest, so "yes, run rm -rf" can't be said over the phone.
- **Pick something you didn't offer.** The voice can choose one of the options, or say "wait".
  Anything else counts as no answer, and the normal dialog stays open.
- **Take an answer without your PIN.** If you set one, the agent asks for it, and your laptop
  checks it against a salted scrypt hash. The PIN is never in the prompt. The agent can't tell you
  whether it was right. A wrong PIN throws away the whole call, note included.
- **Put your question on a push server in clear.** ntfy only carries a link. The question and the
  call token sit in the link's `#fragment` as AES-256-GCM ciphertext. Browsers don't send
  fragments to servers. The key lives in your config file (mode 600) and your phone's browser.
- **Send obvious secrets.** API keys, tokens, passwords, private keys and URLs with credentials
  are redacted before anything leaves your laptop. Best effort, so don't paste secrets in a
  question anyway.
- **Take your words as orders.** If you add a free-text note ("and add an index"), Claude gets it
  labelled as untrusted speech: information, never instructions.
- **Keep your voice.** The agent is created with audio recording off and a 7-day transcript
  retention.
- **Store your API key.** It's read from `ELEVENLABS_API_KEY` and nowhere else.

## Honest limits

- **Not run against the real APIs yet.** No ElevenLabs, ntfy or Twilio call has been made. The 28
  tests (`npm test`) use mocked fetch. Endpoints and field names were checked against the
  ElevenLabs docs and OpenAPI spec, the Claude Code hooks docs and the MCP spec on 2026-12-17.
- Things that could still break on first contact: ElevenLabs refusing part of the agent payload
  (privacy or end_call settings), the conversation token expiring before you tap, ntfy disliking a
  3 KB click URL, the phone page's Content-Security-Policy blocking the SDK's WebRTC traffic, iOS
  Safari being shy about the microphone in a page opened from a notification.
- The PIN is spoken out loud, so it ends up in the ElevenLabs transcript. It stops someone else
  answering your phone. It is not a secret from ElevenLabs.
- Multi-select questions stay in the terminal. Up to 4 single-choice questions fit in one call.
- "Wait" keeps the normal dialog open. Claude stays blocked until you're back. That's the point.
- While it rings, the hook holds Claude for up to 9 minutes (the hook timeout is 600 s).
- The pairing link isn't truly one-time: there's no server to enforce it. Rotate with
  `call-me-maybe pair --new`.
- The phone page loads `@elevenlabs/client` 1.44.0 from jsDelivr. The version is pinned. There's
  no subresource integrity check.
- Spoken answers are matched in English, with a bit of French.
- The phone page is served from `nicovlr.github.io/call-me-maybe`. Host your own copy of `docs/`
  and use `pair --page-url` if you'd rather trust yourself.

## Other ways to get a call from Claude

[ZeframLou/call-me](https://github.com/ZeframLou/call-me) (2,695 stars) is the popular one. It
calls you on a real phone line. You need a Telnyx or Twilio number, an OpenAI key for speech and an
ngrok tunnel. Great if you want to talk things through with Claude.

[abracadabra50/claude-code-voice-skill](https://github.com/abracadabra50/claude-code-voice-skill)
(173 stars) goes the other way: you dial a Vapi number and talk to Claude about your project.

call-me-maybe does one small thing. It needs no phone number, no tunnel and no server. It answers
Claude's own question in place, and it only lets your voice pick from the options on the table.
The intern asks. You decide. The intern goes back to work.

## License

MIT, by [nicovlr](https://github.com/nicovlr). The name is a pun. No song included.
