# Checked Twice

**A Santa on a Fly.io Sprite that lists promises found in your GitHub and sent mail, and checks them twice. No quote, no charge.**

Live: <https://http--santa--default--mevlana.sprites.app/> (also <https://santa-camb4.sprites.app/>)

Demo post (video, tags @flydotio): <https://x.com/birmorvanpir/status/2136827837554524589>

> Checked Twice is a Santa on a Fly.io Sprite that reads my GitHub and sent mail through Sprites connectors, lists promises it finds from 2026, and drops any charge it can't quote byte-for-byte. It re-checks the list nightly, drafts the fix for my approval, and displays it all as a knitted sweater that gets uglier when you pull a thread.

Built for **Fly.io Hack-mas 2026** (Dec 26, 2026 – Jan 1, 2027).

## What it does

1. **Prosecutor** — reads the owner's 2026 GitHub activity (public repos only) and sent mail, and pulls out promises the owner made ("I'll guard it with `pytest.importorskip` before moving #2826 out of Draft", "happy to do the case study").
2. **Verifier** — every charge must be an **exact substring** of the stored source; the quote's SHA-256 must equal the SHA-256 of that exact byte range of the source blob. Anything that does not match byte-for-byte is **dropped** ("Dropped charges: N" on the page). No quote, no charge.
3. **Defense** — chooses its own searches across GitHub issues/PRs/commits and the mail relay, and must quote fulfilment evidence byte-for-byte too. The receipt shows every search it ran and its result count.
4. **Judge** — weighs only the verified quotes and reports a confidence and the evidence that would flip the verdict.
5. **Verdicts** — `Kept` (quoted evidence) · `Broken` (deadline passed, no evidence found) · `Still owed` (explicit promise with no resolvable deadline, 30+ days old, no evidence after an adequate search) · `Open` (not due yet, or no deadline and under 30 days old) · `Unclear` (not enough coverage to judge).
6. **Make it right** — for a GitHub promise, the agent drafts a short reply; the owner approves the exact text and the Sprite posts it as a GitHub comment through the connector. The promise becomes **Reply sent** — not Kept. Only a later check that finds quotable evidence turns it Kept.
7. **Nightly rounds** — a scheduled Sprites automation wakes the Sprite, pulls new activity, re-checks open promises, then lets it sleep.

## Why it is a *personal* agent

- It only judges its owner (GitHub `mevlanayalcin` + the owner's sent mail).
- It remembers between runs: SQLite ledger at `~/twice/ledger.db`, content-addressed source blobs at `~/twice/blobs/<sha256>.txt`.
- It sleeps when idle and wakes on a knock or on its nightly schedule.
- The header shows **last seen** (gap since last recorded activity) and wake latency **measured from outside** (n samples, median, min/max) — never a hardcoded number.
- Public view is read-only and redacted: private mail items appear as counts/redacted rows; only the owner sees full email quotes, hashes and Make-it-right buttons. Only public GitHub repositories are ever shown.

## Connectors (no provider API keys on the Sprite)

| Purpose | Sprites connector | Credential |
|---|---|---|
| Read GitHub activity, post owner-approved replies | **GitHub** (OAuth, `repo` + `read:org`, prefix `santa`) | OAuth token stored by Sprites; gateway injects it |
| Prosecutor / Defense / Judge LLM | **Custom API** → Azure Foundry `DeepSeek-V4.1-Flash-1017` (custom header `api-key`) | key stored by Sprites; gateway injects it |
| Read sent mail / thread / search | **Custom API** → read-only Gmail relay on the dev box (HTTPS, bearer secret) | relay secret stored by Sprites; the Gmail OAuth token stays in the relay, off the Sprite |
| "Hear Santa read this charge" (TTS, only after a click) | **Deepgram** (`/v1/speak`, Aura-2) | Deepgram API key stored by Sprites; gateway injects it |

From inside the Sprite everything is called as `http://sprite.internal/v1/gateway/<provider>/<connection_id>/<path>` with no `Authorization` header. Connectors used: GitHub (OAuth), Custom API ×2 (Azure DeepSeek LLM, Gmail relay), Deepgram (TTS). `grep`ing the Sprite for credential patterns finds nothing — see `scripts/scan-secrets.sh`.

The Gmail relay (`relay/relay.mjs`) is a fixed read-only proxy: `GET /sent`, `GET /thread`, `GET /search`, `GET /get`, `GET /ids`; bearer auth required (401 otherwise); HTTPS only; result caps; logs contain no message bodies.

## Architecture

```
                 ┌──────────────────────────── Fly.io Sprite "santa" ───────────────────────────┐
  browser ──────▶│  Node + Hono server (service "http", port 8080, public URL)                  │
                 │    ├── SQLite ledger  ~/twice/ledger.db                                       │
                 │    ├── source blobs   ~/twice/blobs/<sha256>.txt                              │
                 │    ├── Prosecutor → Defense → Judge  (via Custom API connector → LLM gateway) │
                 │    └── Make-it-right (draft → owner approval → GitHub connector → comment)   │
                 │                                                                               │
                 │  nightly automation: `node src/rounds.mjs` (cron, --wake)                     │
                 └───────────────┬──────────────────────────────┬────────────────────────────────┘
                                 │ gateway (no auth header)     │ gateway (no auth header)
                     ┌───────────▼──────────┐        ┌──────────▼─────────────┐
                     │ GitHub connector     │        │ Custom API connectors  │
                     │ api.github.com       │        │  ├─ Azure DeepSeek     │
                     └──────────────────────┘        │  └─ Gmail relay (HTTPS)│
                                                     └────────────────────────┘
```

Key files: `src/prosecutor.mjs` (charges), `src/defense.mjs` (searches + evidence), `src/judge.mjs` (verdict rules), `src/verifier.mjs` (SHA-256 + exact substring), `src/rounds.mjs` (nightly round), `src/server.mjs` (web), `src/ui.mjs` + `src/static/` (knitted sweater UI + Ugly Mode), `src/knitfont.mjs` (V-stitch SVG font), `relay/relay.mjs` (Gmail relay).

## The knitted sweater & Ugly Mode

The default interface is a restrained knitted ledger: cream wool, ink red, pine green; the heading type is a pixel font built from V-shaped knit stitches in SVG; each verdict is a sweater band; receipts are sewn-in care labels ("100% VERBATIM · SHA-256 … · do not tumble-dry").

Pull the loose thread in the corner (drag it, click/tap it, press `U`, or open `?ugly=1`) and the same ledger re-knits in clashing neon: blinking lights, tinsel stripes, a marquee, snow, a jingle (only after a click) and Comic Sans. The data and receipts are identical. `prefers-reduced-motion` disables the animation.

## Real numbers (post-ingest, live DB)

- Sources ingested: **895** (GitHub public activity + candidate sent mail). Promises extracted: **75**.
- **Dropped charges: 24** — quotes that failed the byte-exact SHA-256 check never reach the list.
- Verdicts: **Kept 3 · Still owed 26 · Broken 1 · Open 40 · Unclear 5**.
- Hand-verified naughty (Still owed + Broken): **27** (≥ 5, so the Coal pending list leads the ledger).
- Kept examples (public, quoted): `ScrollPrize/villa#2826` "I'll guard it with `pytest.importorskip("zarr")` before moving #2826 out of Draft" → evidence in the same PR thread ("replaced bare import zarr with zarr = pytest.importorskip("zarr")"); same for #2825 and #2822. A London-stack promise ("…let you know when production load is live") was **downgraded from Kept to Open** because the quoted evidence only showed the stack was *ready* for production load, not live.
- Still owed examples: `mevlanayalcin/yanki#1` "Add TR/EN cases to `benchmarks/grounding_suite_tr_en.jsonl`…" (37 days old, no deadline); `mevlanayalcin/yanki#2` "Keep a `results/README.md` table…" (37 days old; `results/` does not exist). Real replies were posted through Make-it-right (markers `<!-- checked-twice:5d2afb37fc845a7f -->`, `<!-- checked-twice:5c4f9c339a09436e -->`, `<!-- checked-twice:fae6f1ea25652dce -->`).
- Nightly automation verified on the Sprite: one run added 13 sources via the connectors, extracted 2 promises and judged them in ~60 s, then exited.
- **Wake latency (measured from outside, n=20 cycles): median 1415 ms, min 1298 ms, max 2737 ms** — every sample went from `suspended` (confirmed out-of-band with `fly sprites info`, which did not wake it) to HTTP 200 on one timed HTTPS request.

## Data gate (hand-labeled, before UI work)

- 2026 sent mail: 591 messages; random sample of 50 (seed 42), full bodies hand-labeled → 4/50 (8%) genuine personal commitments → extrapolated ~47 (95% CI wide, ~13–114). The real count in the UI is the post-ingest count, not the extrapolation.
- GitHub 2026: 4 issues authored, 35 PRs authored, 37 comments on 11 threads (mostly technical PR status replies); 3 open self-promise issues in `mevlanayalcin/yanki` (opened 2026-11-19, still open) — e.g. #2 promises a `results/README.md` table; `results/` does not exist → **Still owed** (no deadline given, 37 days old).
- TODO/commit-message padding is not used.

## Sleep and wake

- Idle timeout: 60s (Sprites 2 `idle-timeout`).
- Wake latency measured from **outside** (the dev box): wait idle → confirm sleeping out-of-band (`fly sprites info`, no traffic) → send one timed HTTPS request → record. n ≥ 20 cycles; report median + min/max. Samples live in `wake_samples` in the Sprite's DB and are shown in the header and `/wake.json`.
- The UI shows "last seen X ago" (gap since last recorded activity) — not a guess at sleep duration.

## Run it yourself

```bash
# inside a Sprites 2 Sprite (Ubuntu, node 26 preinstalled)
git clone https://github.com/mevlanayalcin/checked-twice ~/checked-twice
cd ~/checked-twice && npm install --omit=dev
mkdir -p ~/twice && cat > ~/twice/.env <<'EOF'
LLM_BASE_URL=http://sprite.internal/v1/gateway/custom_api/<llm-connector-id>
GH_API_BASE=http://sprite.internal/v1/gateway/github/<github-connector-id>
GMAIL_RELAY_URL=http://sprite.internal/v1/gateway/custom_api/<relay-connector-id>
TWICE_PASSPHRASE=<owner passphrase>
TWICE_SESSION_SECRET=<random hex>
EOF
node src/rounds.mjs        # one full round (ingest → prosecute → defense → judge)
sprite-env services create http --cmd node --args src/server.mjs --http-port 8080 --dir /home/sprite/checked-twice
```

Dev mode (outside a Sprite) uses direct endpoints + env keys instead of gateways; `.env` is loaded from `~/twice/.env`.

## Built during Hack-mas — disclosure

Everything in this repository was written during Hack-mas (Dec 26, 2026 onward; all commits fall inside Dec 26 – Jan 1).

The byte-exact quote verifier (`src/verifier.mjs`, ~60 lines) is a small reimplementation inspired by **BedirAI** (<https://github.com/bedirai/bedir-ai>, Apache-2.0), a pre-existing project of the author's that also uses SHA-256-verified verbatim citations. BedirAI is not a dependency; no BedirAI code is vendored here.

## License

MIT
