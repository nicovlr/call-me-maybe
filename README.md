# call-me-maybe

When Claude Code asks you a question and you're away from the keyboard, call-me-maybe calls your
phone. An ElevenLabs voice agent reads the question and the options, you answer out loud, and the
answer goes back into Claude's own AskUserQuestion.

No phone number is needed: the call runs in your phone's browser over WebRTC. A real phone call
through Twilio is optional. It only rings when you've turned away mode on.

Node 18+, no dependencies. Also works as an MCP tool for Codex and other clients.

## Example

1. Claude asks in the terminal: Postgres or SQLite?
2. Your phone gets a notification. You tap it.
3. The agent: "Quick one: Postgres or SQLite?" You: "SQLite."
4. In the terminal, SQLite is picked and Claude continues.

## Install

You need an ElevenLabs account and the ntfy app on your phone.

```bash
npm install -g github:nicovlr/call-me-maybe
export ELEVENLABS_API_KEY=...                  # in your shell profile
CALL_ME_MAYBE_PIN=4821 call-me-maybe setup     # creates the voice agent in your account
call-me-maybe pair                             # prints an ntfy topic and a pairing link
```

Subscribe to the topic in ntfy, and open the pairing link once on your phone (it stores the
encryption key in the browser). Then:

```bash
call-me-maybe ask "Postgres or SQLite?" --options "Postgres|SQLite" --dry-run   # no network
call-me-maybe away on      # 8 hours by default
call-me-maybe away off
```

Claude Code plugin:

```
/plugin marketplace add nicovlr/call-me-maybe
/plugin install call-me-maybe@call-me-maybe
```

The plugin adds a hook on AskUserQuestion. Away mode off: the hook does nothing and you get the
normal dialog. Away mode on: it calls you and fills in the answer.

Codex or another MCP client: run `call-me-maybe mcp` as a stdio server. It exposes one tool,
`ask_me_by_phone`.

Twilio instead of WebRTC: import a Twilio number in ElevenLabs, then
`call-me-maybe setup --mode twilio --phone-number-id <id> --to +15555550123`. Set a PIN in this mode.

## How it works

```
laptop                                   phone
GET conversation token (ElevenLabs)
encrypt {token, question}
push a link to ntfy  ------------------> notification
                                         static page on GitHub Pages
                                         decrypts the link locally
                                         starts the ElevenLabs call
poll the conversation until done <------ choice, pin, note
check the PIN, match the choice
answer AskUserQuestion
```

The spoken answer is matched against the options: "SQLite", "the second one" and "option 2" all
give SQLite. Anything that isn't an option counts as no answer.

## Safety

- It only answers AskUserQuestion, never a permission prompt.
- The voice can only pick an offered option or say "wait".
- The PIN is checked on your laptop against a scrypt hash. It's never in the agent's prompt.
- ntfy only sees a link. The question and the call token are AES-GCM encrypted in the URL
  fragment, which browsers don't send to servers.
- API keys, tokens and passwords are redacted from the question before it leaves your laptop.
- A free-text note from the call is passed to Claude marked as untrusted.
- The agent is created with audio recording off and 7-day transcript retention.

## Cost

ElevenLabs Agents cost about $0.08 a minute, plus LLM tokens. A call is capped at 3 minutes. ntfy is
free. `--dry-run` costs nothing.

## Limits

- Not tested against the real ElevenLabs, ntfy or Twilio APIs yet. The 28 tests use mocked
  requests; endpoints were checked against the docs.
- Things that could break on the first real call: ElevenLabs refusing part of the agent config, the
  call token expiring before you tap, the phone page's CSP blocking WebRTC, iOS Safari and the
  microphone.
- The PIN is spoken, so it ends up in the ElevenLabs transcript.
- Multi-select questions stay in the terminal.
- The hook waits about 9 minutes for the call (its timeout is 600 s).
- The phone page is served from nicovlr.github.io. You can host your own copy of `docs/` and use
  `pair --page-url`.
- Spoken answers are matched in English and some French.

## Related

[ZeframLou/call-me](https://github.com/ZeframLou/call-me) calls you on a real phone line (Telnyx or
Twilio number, OpenAI, ngrok) for open conversations with Claude.

## License

MIT
