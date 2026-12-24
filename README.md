# Regista

**Real-time, explained and verified match intelligence, personalized for every fan.**

Regista reads a live stream of football events and turns it into broadcast-ready overlays. It works out *why* a
moment matters: a press that suddenly bites, a spell of chaos, a record sprint, a brace that is also a 50th career
goal. A team of agents then tells that story to each viewer in their own mode, club and language. Every number on
screen is checked against computed match data before it airs.

> Entry for *Inside the Game: Developer Hackathon* (Microsoft x Premier League). All clubs, players, venues and match
> data in this repository are fictional and synthetic.

**Live demo:** <https://regista.satishjhanwer.dev/> (precomputed replay, runs in the browser).

**Demo video (1:44):** [regista-demo.mp4](regista-demo.mp4). It is a narrated recording of the live app replaying the
Foundry Local run.

[![Regista demo video](docs/img/cover.png)](regista-demo.mp4)

<https://github.com/user-attachments/assets/5b257184-0025-451e-96b0-c33d008862a6>

![Regista live view: the 64' goal on air, the press-change panel, momentum ribbon and the agent trace](docs/img/02-goal-64-trace.png)

*The Spanish fan's view of the 38' goal: the model twice called a through ball a cross, the Verifier blocked both drafts, and a verified template aired.*

![Agent trace with two drafts rejected by the Verifier](docs/img/03-goal-38-es-rejected.png)

## What it does

| Stage | In Regista |
| --- | --- |
| **Ingest** | A seeded simulator produces a football-realistic event stream (passes, carries, shots, pressures, tackles, possession changes, sprints) with player coordinates. A replay service streams it at any speed. |
| **Interpret** | A deterministic state engine computes pass difficulty, xG, momentum, control vs chaos, press intensity and player ratings on every event, in about 30 µs. |
| **Explain** | Nine detectors fire on moments that matter (goals, big chances, key passes, momentum shifts, press changes, chaos spells, speed records, milestones, period summaries). Each fires with facts and evidence. At half time and full time every player gets a rating with its breakdown (goals and shots, chances created, passing, defending, points lost to mistakes) from published weights. Momentum shifts and press changes also trigger a checkable call about the next 10 minutes, with its fitted chance, graded right or wrong from the events when it falls due. |
| **Render** | Timed, prioritized, machine-readable `OverlayPayload`s over WebSocket, drawn by a React broadcast overlay with five graphics slots. |
| **Personalize** | Analyst, casual and player-focus modes; favourite club; focus player; metric of interest; English, Spanish and Hindi. The facts never change between viewers, only the telling. |

## Architecture

```mermaid
flowchart LR
    SIM[Synthetic match<br/>simulator] -->|events| REP[Replay service<br/>shared clock]
    REP --> STATE[State engine<br/>xG, pass difficulty, momentum,<br/>control vs chaos, press CUSUM]
    STATE --> DET[9 moment detectors]
    DET -->|Insight: facts + evidence| AN[Analyst agent<br/>tools over a state snapshot]
    AN --> NA[Narrator agent<br/>per fan profile, per language]
    NA --> VE{Verifier<br/>code, not a model}
    VE -->|rejected + reasons, once| NA
    VE -->|second rejection| TPL[Verified template]
    VE -->|verified| WS[WebSocket /ws]
    TPL --> WS
    WS --> UI[React overlay<br/>fan controls, agent trace]
    STATE -.->|ticks: clock, metrics, events| WS
```

**Two tiers.** The *hot path* (state engine and detectors) is deterministic, tested and runs on every event with
no model in it. The *warm path* (agents) runs only on detected moments. Broadcast graphics already trail live action,
so a few seconds of narration latency are acceptable, and a verified template is always ready if a model is slow or
wrong.

**Facts before prose.** A detector emits one canonical `Insight` whose `facts` each carry evidence: event ids, or
metric keys with a time window. Every sentence a model writes must cite the facts it uses. The Verifier then checks
the sentence mechanically before it reaches a screen.

## The Verifier, and what a real model taught it

The Verifier is deliberately code: the gate that keeps ungrounded claims off screen must not be able to hallucinate.
For every sentence it checks:

- **Citations:** every cited fact id exists in the insight.
- **Numbers:** each one equals a cited fact's value, previous value, or a number inside it (score, clock, window
  length). Number words count too: "his **second** goal", "only **one** shot", "segundo gol".
- **Attribution:** a number taken from a fact about Northvale must say it is about Northvale.
- **Entities:** only players and teams that belong to the moment may be named.
- **Language:** Hindi must be in Devanagari, and Spanish must not drift into English, Portuguese or another script.
- **Shape:** no placeholders, and overlay length limits are respected.

A rejected draft goes back to the Narrator once, with the reasons. A second failure falls back to a verified template,
and the trace records why. Most of these rules came from real drafts written by a local `qwen2.5:3b` model. For
example, it wrote "Vukovic anota el **segundo** gol" for a first goal, put Vukovic in the wrong club, answered a
Spanish viewer in Portuguese, and on Foundry Local wrote "Shapira scores for Northvale" (he plays for Saltmere). All were
blocked. See [D28](docs/DECISIONS.md) for the full list, and for what a
mechanical check cannot catch.

## Measured results

| What | Result |
| --- | --- |
| Hot path latency (seed 7, 2,406 events) | about 80 ms for the whole match; p95 under 0.06 ms per event |
| Pass difficulty model (fitted on seeds 1-5, tested on 7) | Brier 0.129 vs 0.165 for a constant rate; calibration within 0.03 in every bin |
| xG model (same split) | expected Brier 0.136 vs 0.163 for mean xG |
| Planted storylines and scripted moments (seeds 1-5 and 7) | all acceptance tests pass: 3 goals, brace milestone, record sprint, press change in 58-66' with none before 55', chaos spell |
| Held-out seeds 8-25 (never tuned on) | 15 of 18 pass every criterion; all 3 misses are press-change timing (see [D18](docs/DECISIONS.md)) |
| Truth score: tactical changes planted at random times and sides on 48 unseen matches, 11 of them with nothing planted (`scripts/truth_score.py`) | 71% of 62 changes found (press 71%, chaos 70%, control 72%), median 3.3 min to detect, right side named 95%; 6.0 false alarms per match, almost all control / chaos re-announcements on organic swings (press 0.42 per match). Press switches starting under 12 min into a half are the main misses (see [D36](docs/DECISIONS.md)) |
| Calls about the next 10 minutes (chance fitted on seeds 1-5, graded on seeds 7-25) | momentum calls state 60%, came true 72% (42 of 58), Brier 0.215; press calls state 75%, came true 73% (19 of 26), Brier 0.197; a coin flip scores 0.25 (see [D30](docs/DECISIONS.md)) |
| Recorded agent run on Microsoft Foundry Local (`data/RGS-2026-0001.renders.foundry-local.json`, qwen2.5-3b, CPU) | 17 renders on air, 17 pass a re-check; of 12 the model attempted, 8 passed first time and 4 were blocked twice and replaced by verified templates; the Analyst called its tools in 12 traces |
| Tests | 275 backend (pytest, including a whole match narrated by a deliberately lying model: every draft rejected, none on air), 14 frontend (Vitest); CI also fails on stale generated contracts |

## Run it locally

You need Python 3.11+ and Node 20+.

```bash
# backend (first time)
cd backend
python -m venv .venv
.venv\Scripts\activate                     # macOS/Linux: source .venv/bin/activate
pip install -e ".[dev,agents,api]"

# frontend (first time)
cd ../frontend
npm install
```

Start both (two terminals), then open <http://localhost:5173>:

```bash
cd backend && python -m regista.api        # replay API + WebSocket on :8000
cd frontend && npm run dev                 # overlay app on :5173, proxies /api and /ws
```

The match replays at 10× speed. Seek with the slider (37', 60' and 87' are good moments), switch viewers with the
profile presets, open **Compare viewers** for one moment told two ways, and click any graphic to see its agent trace.

**Choose the narration** in `backend/.env` (copy `.env.example`):

| Setting | What you get |
| --- | --- |
| `REGISTA_LLM_PROVIDER=none` | Verified templates only, instant, no model needed |
| `REGISTA_LLM_PROVIDER=none REGISTA_AGENT_CACHE=../data/RGS-2026-0001.renders.foundry-local.json` | The Foundry Local recording, with its real tool calls and Verifier rejections in the trace; other moments use templates (best for a demo) |
| `REGISTA_LLM_PROVIDER=foundry_local` + `FOUNDRY_LOCAL_MODEL` | Live narration on Microsoft Foundry Local, on this machine (`winget install Microsoft.FoundryLocal`, then `foundry model download <model>`; Regista starts the service and loads the model) |
| `REGISTA_LLM_PROVIDER=openai_compat` + `OPENAI_BASE_URL` / `OPENAI_MODEL` | Live narration from any OpenAI-compatible model, e.g. Ollama |
| `REGISTA_LLM_PROVIDER=foundry` + `FOUNDRY_PROJECT_ENDPOINT` / `FOUNDRY_MODEL` | Microsoft Foundry through Agent Framework (`az login`) |

`REGISTA_LLM_LANGUAGES=en,es` limits model narration to languages you have validated; the rest use templates.
`REGISTA_LLM_TIMEOUT_S` raises the per-call budget for slow local models.

**One service, as deployed:** `npm run build` in `frontend/`, then `python -m regista.api` serves the app and the API
together on <http://localhost:8000>.

**Static demo, no backend (GitHub Pages).** The whole replay can be precomputed and played in the browser: the same
live view, controls, compare view and agent traces, from one JSON bundle. Renderings exist for the presets plus
analyst and casual in every language and club, and Player focus on five key players; other choices show the closest
one. Model drafts come from the recorded Foundry Local run, templates elsewhere.

```bash
cd backend && python scripts/export_static.py          # -> frontend/public/demo/bundle.json (about 6 MB, 0.5 MB gzipped)
cd frontend && VITE_STATIC=1 npm run build              # add VITE_BASE=/<path>/ to host it under a sub-path
```

`.github/workflows/pages.yml` runs CI on every push to `main` and, if it passes, builds and deploys the demo to
<https://regista.satishjhanwer.dev/>. See [D34](docs/DECISIONS.md).

### Other entry points

```bash
cd backend
python -m regista.detect ../data/RGS-2026-0001.json     # insight timeline + per-event latency
python -m regista.agents record ../data/RGS-2026-0001.json --out ../data/RGS-2026-0001.renders.json \
    --kinds goal,press_change,milestone,recap --profiles analyst-en,casual-es-slm --resume ../data/RGS-2026-0001.renders.json
python -m regista.sim generate --seed 7 --out ../data   # regenerate the demo match
python scripts/fit_models.py                            # refit pass / xG models, report vs ground truth
python scripts/fit_predictions.py                       # refit the calls' stated chances, report on held-out seeds
python scripts/hello_foundry.py                         # agent smoke test against the configured provider
python -m regista.mcp_server --minute 60                # match state over MCP (stdio), with a seek tool
```

**Any agent can use the match state over MCP.** The API serves the Analyst's own tools at `/mcp` (streamable HTTP,
read-only, on the clock viewers watch): `clock`, `list_moments`, `get_moment`, `get_state`, `get_player`,
`get_window_stats`, `call_record`. Nothing past the replay clock is visible. For a desktop MCP client, run it over
stdio: `{"command": "python", "args": ["-m", "regista.mcp_server"], "cwd": "<repo>/backend"}`. See
[D31](docs/DECISIONS.md).

**Traces of every rendering, locally.** With the `tracing` extra installed (`pip install -e ".[tracing]"`), set
`OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317` and each rendering becomes one OpenTelemetry trace: the Analyst
brief with its tool calls, every Narrator draft, every Verifier verdict with its notes, and the template fallback,
nested with Agent Framework's own agent, model and tool spans. Any OTLP viewer works, for example the Aspire dashboard
(`docker run --rm -p 18888:18888 -p 4317:18889 mcr.microsoft.com/dotnet/aspire-dashboard:latest`, then
<http://localhost:18888>) or Jaeger. No cloud account needed. See [D32](docs/DECISIONS.md).

## Repository layout

```text
backend/regista/
  contracts/   Pydantic contracts, the single source of truth: events, Insight, OverlayPayload, FanProfile, stream protocol
  sim/         seeded simulator with planted storylines and ground truth
  state/       hot-path metrics: rolling windows, pass difficulty, xG, momentum, control vs chaos, press CUSUM, records
  detect/      nine moment detectors and the insight pipeline (cooldowns, dedupe, deterministic ids)
  agents/      Analyst, Narrator, Verifier, template narration (en/es/hi), profiles, recaps, warm-path orchestration
  api/         FastAPI replay service and WebSocket hub
  llm.py       provider factory: foundry, azure_openai, foundry_local, openai_compat, none
backend/scripts/   schema export, model fitting, agent smoke test
backend/tests/     storyline acceptance tests across six seeds, agents through Agent Framework's real loop, API
contracts/schema/  JSON Schemas exported from the Python contracts
frontend/src/      React + TypeScript overlay; contracts/ is generated from contracts/schema
data/              demo match (seed 7), ground truth, recorded agent run
docs/              decisions, plan, API protocol, hackathon brief
```

Contracts flow one way: Pydantic → JSON Schema → TypeScript. After changing a model run
`python backend/scripts/export_schemas.py` and `npm run contracts --prefix frontend`; CI fails if they drift.

## Synthetic data

The simulator is a seeded possession-chain model with continuous player positions, so pressure, pass difficulty and
shot quality emerge from geometry instead of being sampled. Organic shots never score; goals come from a script, so
the demo scoreline is fixed while chance quality stays realistic. A ground-truth file (true xG per shot, model
coefficients, scripted event ids) exists only to evaluate the analytics; the pipeline never reads it.

Planted storylines in the demo match (Northvale FC 2-1 Saltmere Athletic):

| When | Storyline | What Regista finds |
| --- | --- | --- |
| 0-25' | Northvale control the tempo | high control score, long possessions, low transition entropy |
| 25-40' | A chaotic spell | chaos index up from about 0.4 to about 0.85 |
| 38' | Nordgren through ball, Vukovic scores | goal, key pass with pass difficulty |
| 58-72' | Saltmere switch to a high press | press change with the CUSUM change-point and its start time |
| 64' | Lindqvist wins it high, Shapira scores | the press → turnover → goal chain, in one insight |
| 76' | Balogun sprints at 34.8 km/h | player tag, fastest sprint of the match |
| 72-90' | Northvale go long to beat the press | long-ball share up |
| 88' | Haddad cross, Vukovic header | brace and 50th career goal milestone |

Pitch coordinates are absolute metres (x 0-105, y 0-68); direction depends on period. `elapsed_s` is the monotonic
clock used for replay and windows; `match_clock_s` is the broadcast clock.

## Status

- [x] Contracts, simulator, state engine, detectors, agents, Verifier, recaps, replay API, React overlay
- [x] Live model runs (Ollama, then Microsoft Foundry Local) and the recorded demo run on Foundry Local
- [x] Recorded-run eval (`scripts/eval_run.py`) and the demo video
- [ ] Cloud Foundry run and Azure deployment: not done, no Azure subscription for this entry (the `foundry` provider is wired)

Out of scope: computer-vision auto-eventing from video (a future producer behind the same event contract), real club
or league data, multi-match scale.

## Docs

- [`docs/DECISIONS.md`](docs/DECISIONS.md): every non-obvious design choice, with the numbers behind it
- [`docs/FAQ.md`](docs/FAQ.md): where the input comes from, how a live feed plugs in, why the Verifier is code, and more
- [`docs/API.md`](docs/API.md): REST and WebSocket protocol
- [`docs/PLAN.md`](docs/PLAN.md): build plan and status
- [`docs/HACKATHON.md`](docs/HACKATHON.md): brief, rubric and rules
- [`docs/SUBMISSION.md`](docs/SUBMISSION.md): project page copy and the demo video shot list
- [`CLAUDE.md`](CLAUDE.md): working context for contributors and coding agents

## License

MIT. See [LICENSE](LICENSE). The simulator, the synthetic match data in `data/` and the demo video are covered by the
same license.

Regista is an independent hackathon entry. It is not affiliated with, sponsored by or endorsed by the Premier League or
any club; "Premier League" and "Microsoft" are trademarks of their owners and appear here only to name the hackathon
and the technologies used. Every club, player, venue and match in this repository is fictional.

Third-party pieces are not bundled: Python and npm dependencies install under their own licenses, fonts (Inter,
Barlow Condensed, Noto Sans Devanagari, SIL Open Font License) load from Google Fonts, and no model weights are included.
The recorded narration in `data/*.renders*.json` is model output from qwen2.5-3b (on Ollama and on Foundry Local),
used under that model's own license; the video voice-over is the built-in Windows speech synthesizer.
