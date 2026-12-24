# Decisions

Short records of non-obvious choices. Add new ones at the bottom.

## D1. Two tiers: deterministic hot path, agentic warm path

LLMs never run per event. Metrics and detectors are pure code (testable, under 200 ms, no hallucination risk, no per-event cost).
Agents run only on detected moments and on schedule (half time, full time recap), with a 1.5 to 3 s budget. Broadcast graphics
already lag live action and narratives land around stoppages, so this latency is acceptable.

## D2. Facts with evidence are the unit of truth

Detectors emit an `Insight` with `facts[]`, each carrying `evidence[]` (event ids or metric keys plus a time window). Every rendered
sentence (`Claim`) lists the `fact_ids` it relies on. This makes verification mechanical and keeps facts identical across
languages and modes. It is the core explainability and anti-hallucination story.

## D3. Three agents: Analyst, Narrator, Verifier

- Analyst: tool access to match state; selects and frames facts; never invents numbers.
- Narrator: renders one `RenderedInsight` per `FanProfile` (mode, language, club, player focus).
- Verifier: checks each claim's numbers and entities against the cited facts; rejects with reasons; Narrator retries once,
  then falls back to a deterministic template. A rejected-then-fixed example should appear in the demo trace view.
Stretch: expose match state as an MCP server so the Analyst's tools are reusable.

## D4. Generate in the target language from facts, do not translate prose

Translation of finished prose drifts numbers and names. Narrator writes directly in the target language from the canonical
facts; the Verifier checks numbers in every language.

## D5. Simulator: possession-chain model with continuous positions

Pressure, pass difficulty and shot quality emerge from player geometry rather than being sampled directly, so the analytics
layer has something real to measure. One seeded RNG for determinism.

## D6. Planted storylines plus ground truth

The director overrides team parameters in time windows (control, chaos, high press, go long) and scripts four moments
(three goals, one record sprint). Organic shots never score, so the scoreline is fixed for the demo while chance quality stays
realistic. `*.truth.json` records storylines, scripted event ids, true xG per shot and model coefficients, used only for
evaluation and tests.

## D7. Clock fields

`match_clock_s` is the broadcast clock and restarts at 2700 for period 2, so it overlaps first-half stoppage. Added
`elapsed_s` (monotonic) for replay ordering and time-series metrics, and `match_minute()` for minute windows.

## D8. Contracts: Pydantic is the source of truth

Pydantic -> JSON Schema (`backend/scripts/export_schemas.py`) -> TypeScript (`frontend/scripts/gen-contracts.mjs`).
Property titles are stripped for clean TS; serialization-mode schemas make defaulted fields (like the `type` discriminator)
required. CI fails on drift.

## D9. Minimal infra

FastAPI WebSocket instead of Event Hubs and SignalR; in-memory state instead of Cosmos DB. Deploy backend and frontend to
Azure Container Apps with `azd up`. Observability via OpenTelemetry to Application Insights. Event Hubs is mentioned in the
README as the production ingest swap.

Outcome: no Azure subscription, so nothing is deployed. FastAPI serves the built frontend as one local service (D27),
and the in-app agent trace replaces Application Insights for the explainability story.

## D10. Fictional universe

No real clubs, players, competitions, crests or music (hackathon data rule and video trademark rule).

## D11. Foundry client first

`FoundryChatClient` against a Foundry project endpoint is the primary path (hero technology, evals available). Plain Azure
OpenAI via `OpenAIChatClient` is the fallback when only an AOAI resource exists.

Outcome: never exercised without Azure. The code path stays (`REGISTA_LLM_PROVIDER=foundry`); the demo runs on
Microsoft Foundry Local (D12, D28).

## D12. Provider-agnostic LLM layer

No Azure subscription at build start. `regista/llm.py` selects foundry, azure_openai, foundry_local, openai_compat or none
from env. Build and test against a local model or templates; switch to Foundry for the recorded demo and deployment, which
the rubric (hero technologies, runs on Azure) needs. Agents must degrade to deterministic templates when the client is None.

Outcome: Azure never became available. The demo recording uses `foundry_local` (qwen2.5-3b, CPU variant) through
`OpenAIChatCompletionClient`, because Foundry Local does not keep Responses API history and
agent-framework-foundry-local pins an SDK older than the current Foundry Local CLI (`llm.foundry_local_endpoint`).

## D13. State engine: one incremental object, pluggable components

`MatchState.apply(event)` updates core counters (per-team rolling 5 and 10 minute sums plus match totals), then runs
components in a fixed order: pass difficulty, xG, momentum, control vs chaos, press, records. It returns `MetricUpdate`s
whose window bounds (in `elapsed_s`) double as `EvidenceRef` windows. Events must arrive in non-decreasing `elapsed_s`
(out-of-order raises). Rolling windows run across half-time, because `elapsed_s` has no break gap. Momentum and the press
CUSUM reset per half on purpose. About 25 us per event in pure Python, no numpy needed.

## D14. Pass difficulty model

Logistic on length, passer and receiver defenders within 5 m, and high-ball flag, fitted by Newton-Raphson on seeds 1-5
(5,941 passes). The slopes land near the simulator's truth (length -0.087 vs -0.075, receiver pressure -0.36 vs -0.35,
high -0.64 vs -0.60). The intercept (4.22 vs 3.60) absorbs the per-team pass-skill offset that the features cannot see,
and passer pressure (-0.74 vs -0.55) also absorbs the chaos spell, where pressure and low skill coincide. Seed 7 Brier:
0.129 vs 0.165 for the constant training rate. 5-bin calibration is within 0.03 in every bin.
`python scripts/fit_models.py` refits and prints all of this.

## D15. xG fitted on soft labels

Organic shots never score (D6), so binary outcomes carry no signal: 3 goals per match, all scripted. The fit script uses
`xg_true` as soft labels (cross-entropy). The truth file is read by the script only, never at runtime. Because `xg_true`
is a noiseless logistic of the same four features, this recovers the truth coefficients exactly, so seed 7 calibration
matches by construction. Expected Brier on seed 7: 0.136 vs 0.163 for mean xG. As an honest robustness check, the script
also fits on Bernoulli(`xg_true`) outcomes (seeded, 22 goals in 150 shots): 0.142, still better than baseline.

## D16. Momentum signal

Impulse EWMA per team, half-life 4 minutes on `elapsed_s`, reset at each period start. Weights: completed pass ending in
the attacking final third 1.0, carry ending there 0.5, shot 10 x xG. The index is (H - A) / (H + A). Both teams decay at
the same rate, so the index only changes when someone adds threat. The detector fires when a different team becomes
dominant (|index| >= 0.4, released below 0.1). It waits 6 minutes into a half and needs a minimum activity level, so the
half-time reset does not produce "100% momentum" noise.

## D17. Control vs chaos weights

Chaos = 0.4 x turnover rate (open-play turnovers per team per minute, / 2.0, clipped) + 0.3 x sequence shortness
(1 - (passes per possession - 1) / 7, clipped) + 0.3 x conditional Shannon entropy (bits) of "does the next on-ball
action stay with this team". Team control = 1 - chaos on the team's own possessions. Scales come from observed ranges:
S1 about 0.4 match chaos, S2 about 0.87. Regimes have hysteresis (chaos at >= 0.70, held >= 0.60; control at <= 0.45,
held <= 0.55). "Control" also needs a dominant side: control >= 0.6, 0.1 above the opponent, and >= 55% of the passes.
Without that, a calm game flip-flops between "X in control" and "Y in control".

## D18. Press change: gated CUSUM on the pressed-pass indicator

Reported metric, as planned: pressing team's pressure events per opponent pass (PPDA-like) over 5 and 10 minutes,
plus the share of opponent passes made with a defender within 5 m.

Change-point design, and why it differs from the plan:

- **The S2 confound is real.** During the chaos spell both teams press at 0.65, while SLM sit off at 0.25 in S1. With a
  first-half baseline from S1, SLM's pressure per pass rises about 3x in S2, the same relative jump as S3. Every
  ungated CUSUM variant false-alarmed in 25-40' on 7-10 of 12 seeds. Only the absolute size of the shift separates
  them (S2 about +0.3, S3 about +0.6 pressures per pass).
- **Stability gate.** A press change means a team presses harder while keeping its own game. In S2, SLM's own
  completion collapses (about 0.5 vs 0.8); in S3 it does not. The CUSUM resets while the presser's completion is
  below its baseline (last 3 min by 0.12, or its last 5 passes by 0.25). That rise is reported by control vs chaos.
- **CUSUM input.** The input is the per-pass indicator "passer had a defender within 5 m", not raw pressure counts.
  Pressure events are bursty (several per possession), and the count CUSUM was much noisier for the same delay.
- **Baseline and confirmation.** k = 0.25 is set from the minimum shift worth reporting, not from noise; h = 2.5.
  The baseline is the first 20 minutes of each half, in-control samples only, and the CUSUM arms after 5 minutes.
  S3 starts 13 minutes into the second half, so waiting for the full 20-minute baseline would detect too late.
  An alarm also needs the 3-minute pressed share to exceed baseline + 0.25; until then S is held.
- **One insight per press spell.** The detector re-arms only when the pressed share falls back near baseline.

Measured on 40 seeds: SLM false alarm before 55' on 2, miss of 58-66' on 2. Seeds 1-5 and 7 are clean. On held-out
seeds 8-25 (end-to-end), 15/18 pass every acceptance criterion; all three failures are press timing (one at 66.9').
Remaining false alarms are noise during the first-half baseline window.

## D19. Detector conventions

- Insight ids are `<match>-INS-<n>`. Fact ids are `<insight>-F<n>`. `created_at` = kickoff + `elapsed_s`, so replays
  are byte-identical.
- Cooldowns apply per (kind, scope); scope is team, player or match. Dedupe keys come from the triggering event or
  regime. Detectors with regimes (momentum, control vs chaos, press) learn through the `admitted` hook whether the
  pipeline accepted a draft.
- Numbers are rounded once, in the fact, so renderings and the Verifier see the same value. Shares are integer percent.
- Speed records are announced only after 10 minutes and above a floor (sprint 30, shot 100, pass 70 km/h). Milestones
  use roster career totals before the match plus match events. Evidence is goal event ids plus a
  `<player>.career_goals_before_match` metric ref.
- Long ball = non-cross pass over 32 m, or lofted non-cross pass over 25 m. The simulator's long balls often land at
  25-32 m, and length alone missed S4 on seed 7.
- G2's press -> turnover -> goal chain is built from the possession that produced the goal: who won it, seconds to goal,
  distance from goal, and the pressed share if the scoring team has an active press alarm.

## D20. The Verifier is code, not a model

The gate that keeps ungrounded claims off screen must not be able to hallucinate. `agents/verifier.py` checks each
claim mechanically. Cited fact ids must exist. Every number must equal a cited fact's value, previous value, a number
inside a string value (score, clock) or label (window length), its 0-1 value as a percentage, or the moment's clock.
Fan-colour claims with no citation may contain no numbers. Players named must be entities of the insight or cited
values. Numbers are read after normalizing Devanagari digits and decimal commas, so the check is the same in en/es/hi.
Its feedback text goes back to the Narrator for the single retry. Limit: numbers written as words ("two") are not
caught. Prompts ask for digits.

## D21. Analyst tools read a frozen snapshot and mint candidate facts

The warm path runs after the hot path has moved on, so `capture(state, insight)` freezes what the Analyst may see
when the insight fires (window stats for both teams and windows, player totals, score, momentum, chaos). Tools never
compute. Every number a tool returns is registered as a candidate fact with metric evidence. Only candidates the
Analyst selects are appended to the insight, so the Narrator can cite them and the Verifier can check them. A number
that never became a fact cannot reach the screen. The rule-based Analyst (no model) selects the detector's facts.

## D22. Narration output is structured, and code formats the numbers it can

The Narrator returns JSON with a headline, claims with `fact_ids`, and a stat callout fact id. The body is the claims
joined (the Verifier enforces this). The stat callout value is formatted from the fact by code. Template narration is
the fallback, built from per-kind phrase specs in `agents/phrases.py`, written per language rather than translated.
A test renders every insight on six seeds for 14 profiles and requires all of them to verify. On a second rejection,
an error or a 20 s timeout, the template is used and the trace records why.

## D23. One shared replay clock, renders cached per (insight, profile)

The API models a studio feed: one replay clock (speed, pause, seek, step), many viewers. Each tick pushes clock and
metrics, raw events and overlays to every viewer. An insight is dispatched to a viewer only if `relevance()` keeps it
for that profile, and only verified or revised renders are sent. The Analyst runs once per insight and each
(insight, profile) renders once (single-flight), so N viewers with the same profile cost one model call. Seeking
backwards rebuilds the hot path (under 100 ms). Insight ids are deterministic, so the cache survives seeks.
Moments skipped by a seek go to history, not to screens.

## D24. Recorded runs for the demo

`python -m regista.agents record` renders every insight (recaps included) for the preset profiles and writes a
JSON cache. `REGISTA_AGENT_CACHE` makes the API serve it, with a "cache" step at the head of each trace. A video take
then never depends on model latency or rate limits, and the trace shown is the recorded one, not a staged one.

## D25. The wire protocol is a contract too

WebSocket messages (`hello`, `tick`, `events`, `overlay`, `reset`, `error`), the render response, control requests
and momentum history are Pydantic models in `contracts/stream.py`. They are exported to `stream.schema.json` and
generated into `frontend/src/contracts/stream.ts`, like every other contract. The hub builds each message from the
models, and a test validates every message on a live socket against the discriminated union. The frontend therefore
cannot drift from the backend, and CI's stale-contract check covers the protocol.

## D26. Overlay scheduling on an "air clock"

`frontend/src/lib/overlayQueue.ts` is a small, pure graphics scheduler with unit tests:
- One graphic per slot. A higher priority preempts the one on air, which goes back to the queue with its remaining
  time.
- Equal priority waits, and anything that waited more than 12 s is dropped because the moment has passed.
- Nothing airs before its `show_at_match_clock_s`.
- TTLs run on an air clock that advances only while the replay plays, so pausing (for a demo or a studio break)
  holds the graphics instead of letting them expire unseen.

## D27. Server-side history, one service in production

A viewer who joins mid-match or seeks would otherwise see an empty momentum ribbon. `Replay` samples the momentum
index every 0.25 match minutes as it replays, and `/api/momentum` serves it. The client backfills the ribbon and its
goal / press / chaos markers (from `/api/insights`) whenever a tick jumps past its last sample. Seeks leave visible
gaps rather than interpolated ramps. FastAPI serves `frontend/dist` at `/` when it exists, so the deployed app is a
single container: one origin, no CORS, the same `/ws` path as in development (Vite proxies it there).

## D28. What a real model taught the Verifier

First live runs used Ollama on an 8 GB CPU-only laptop (llama3.2:3b, then qwen2.5:3b). Each real failure became a
mechanical, tested rule:

| Observed draft (real) | New rule |
| --- | --- |
| "The player completed 64% of passes under pressure" (numbers right, subject wrong) | Attribution: if a cited numeric fact's label names a team or player, the claim, previous claim or headline must name them |
| Headline and claim `"..."` | Placeholder: at least two tokens that contain a letter |
| English sentences for a Hindi or Spanish viewer | Language: Devanagari required for `hi`; a stopword vote rejects English for `es` (and Spanish for `en`) |
| JSON followed by a second object | Parse the first complete JSON object |
| 92-character headline truncated mid-word | Over-length drafts go back to the Narrator as feedback instead of being truncated |
| "3 s before the goal" rejected though true (fact not selected) | Narrator gets every detector fact; the Analyst's picks are marked as priority |
| "Shapira scored his **second** goal" (he had 1); "Saltmere took only **one** shot" (2) | Number words and ordinals that quantify a football noun (goal, shot, gol, tiro...) are checked like digits |
| A Spanish claim that switches into Chinese mid-sentence | en/es renderings may contain only Latin-script letters |
| 16 of 25 rejections were `"..."` headlines, copied from our own JSON example | Prompt examples use descriptive slots (`<headline, max 80 characters>`), never `...` |
| A Spanish claim in English (one stopword) or in Portuguese ("seu segundo gol da partida") | A claim with no function word of the requested language but any of another (en / es / pt) is rejected |
| "cites unknown fact id RGS-2026-0001-F2" (the model shortened long ids) | The Narrator sees short aliases (F1, C1) that are mapped back before verification |
| "Shapira scores **for Northvale FC**" (he plays for Saltmere), on Foundry Local | Affiliation: a player tied to a team by "for" / "para" / "के लिए" must play for it |
| "creado por un **centro** de Nordgren" (it was a through ball) | Categories: no claim may use another pass type's or finish's word than the facts state, in any language |

The attribution rule also caught one of our own templates (it named a sprint speed without the sprinter).

**What stays out of reach of a mechanical check:** invented colour with no numbers or names ("may be his last
game", a "draw" at 64'), and the meaning of Hindi prose from a 3B model (it transliterated names into Devanagari and
wrote nonsense). Prompts now forbid unstated context. `REGISTA_LLM_LANGUAGES` limits LLM narration to languages
that have been validated by hand: en and es for qwen2.5:3b. Hindi then comes from the verified templates, and the
trace says why. With a Foundry-class model, `hi` can be switched on after a manual check.

Recorded runs: `data/RGS-2026-0001.renders.json` (Ollama, 31 renders: 15 LLM, 6 template fallbacks, 10 Hindi templates)
and the demo recording `data/RGS-2026-0001.renders.foundry-local.json` (Microsoft Foundry Local, qwen2.5-3b CPU variant,
goals / press / milestones, 17 renders: 8 LLM, 4 template fallbacks, 5 Hindi templates; Analyst tool calls in 12 traces;
about 1.5-5 minutes per render on this laptop). `record --resume` re-audits a recorded run with the current Verifier and redoes
only failing renders; it replaced the 2 wrong-language drafts above in 2.4 minutes.

Latency with Ollama on that laptop: 25-85 s per render (Analyst plus 1-2 drafts). That is fine for a recorded run, too slow
for live. Production would use cloud Foundry (seconds), and the template path keeps the live overlay instant either way.

## D29. A whole match narrated by a lying model

Idea credited to Halfspace (another entry in the same hackathon): drive the agents with a model that misbehaves on
purpose and prove none of it airs. `tests/test_lying_model.py` narrates every insight of the demo match for every preset
(40 x 5 = 200 renders, about 4 s) through the real `LLMNarrator.parse`, Verifier and WarmPath retry and fallback. Each
draft is a verified template rendering corrupted one way: an inflated number, a fact id that does not exist, a stranger's
name, a number with no citation, the wrong language, a team swap, a "<...>" slot copied from the prompt, or an overlong
draft. The Analyst also invents fact ids or answers in prose. All 400 drafts must be rejected, every render must air a
re-verified template, and each rejection must map to a named rule (no "other"). A control run without lies must air
every model draft, so the harness is not rejecting everything.

It found two gaps on its first run, both fixed:

- A `<your headline, ...>` slot passed as a headline. Placeholders now include any `<...>` slot.
- A claim crediting Saltmere with Northvale's pressure share passed because the headline ("NVL 1-1 SLM") named
  Northvale. A claim that cites a team's fact and names only the other team is now rejected, with or without a number.

Both recorded runs still pass a re-audit under the stricter rules (17/17 and 31/31). One limit stays and is pinned by a
strict `xfail`: a role reversal that names both teams ("Northvale press, Saltmere are rattled" when it is the other way
round) cannot be caught by a mechanical check.

## D30. Calls about the next 10 minutes, graded in the open

Idea credited to Halfspace, whose scout's calls are marked right or wrong at full time. Regista's version stays on the
hot path, in code: `detect/predict.py`.

- **What is called.** A momentum shift calls "the team with momentum creates more xG than the opponent over the next 10
  minutes". A press change calls "the pressed team's pass completion stays below its pre-call level for 10 minutes".
  Both are graded from the state's own match totals (xG, passes, completed passes) between the call and the grade, so
  no ground truth and no model is involved. Tests re-derive every verdict from the raw shot and pass events.
- **Stated chance.** Each call states its hit rate on training seeds 1-5, with add-one smoothing so a small sample never
  states 0% or 100% (`scripts/fit_predictions.py` writes `state/models/predictions.json`). On held-out seeds 7-25:
  momentum calls state 60% and came true 72% (42/58, Brier 0.215); press calls state 75% and came true 73% (19/26,
  Brier 0.197). A coin flip scores 0.25. Momentum is under-stated because only 18 training calls exist, and the gap
  is shown rather than tuned away.
- **Voids.** A call cut short by the end of a half after at least 5 minutes is graded on the time it had. One cut
  short before 5 minutes is void and never graded, so the record only counts fair tests.
- **Ids.** Calls and results are numbered in their own `PRD-nnnn` series. Sharing the `INS` counter would renumber
  every later moment and break the recorded agent runs, which are keyed by insight id. A test checks that the detector
  insights are byte-identical with and without the predictor.
- **Facts name their team.** The call's own facts ("Minutes the call on Northvale FC covers", "Result of the call on
  Northvale FC") carry the team in their label. Without it the lying-model test (D29) got team swaps past the Verifier,
  because a claim citing a team-less fact has no subject to check.
- **Verdict words.** The Verifier's category check gained a "result" group: a telling of a call that missed may not say
  it "came true" / "acertó" / "सही साबित", and the reverse. Spanish "se cumplió" is left out because it sits inside "no
  se cumplió". The lying-model test now tells every graded call with the opposite verdict first.

## D31. The Analyst's tools over MCP, on the viewers' clock

Idea credited to Halfspace, whose MCP server clamps live tools to the match clock. `regista/mcp_server` exposes match
state to any agent or MCP client through the official SDK (`mcp` 2.x, `MCPServer`).

- **Same code as the Analyst.** `get_state`, `get_player` and `get_window_stats` are the Analyst's `ToolBox` methods, so
  an outside agent gets identical numbers, labels and evidence; a test compares them. Each takes an optional
  `insight_id` to see the match as it was at a reached moment (the Analyst's frozen snapshot), or answers "as of now"
  from a fresh snapshot. `list_moments`, `get_moment`, `clock`, `match_info` and `call_record` complete the set.
- **Live-clock guard.** Everything reads the replay as it stands. An insight the replay has not reached is reported
  as not existing yet; seeking back makes later moments disappear again. Tested through a real MCP client.
- **Two ways to run it.** Inside the API it is mounted at `/mcp` (streamable HTTP) over the hub's shared replay and is
  read-only: an agent follows the broadcast clock and cannot move it. `python -m regista.mcp_server` runs it over stdio
  with its own replay and a `seek` tool, for desktop MCP clients.
- **Async tools.** In the API they run on the replay's event loop, so they never read state while an event is half
  applied.
- **The Analyst still calls its tools in process.** Routing it through MCP would add a hop per tool call for no change
  in what it sees, since the code is shared.

## D32. OpenTelemetry traces of the warm path, viewable locally

Application Insights was dropped with Azure (D9). The in-app trace panel shows one rendering at a time; an OTLP trace
shows timing and nesting across all of them, in any viewer, with no cloud account.

- **Agent Framework traces itself.** Its agent runs, model calls and tool executions already emit spans (GenAI semantic
  conventions). `regista/telemetry.py` calls its `configure_otel_providers` so both sets of spans share one provider
  and one exporter.
- **Regista adds what the framework cannot see:** `regista.render` (insight, kind, profile, language, mode, and at the
  end source, drafts and rejections), `regista.analyst.brief` (source, tool calls, fallback), each
  `regista.narrator.draft`, each `regista.verifier.check` (status, claims checked, the notes), and
  `regista.template.render`. A test checks a revised rendering produces one trace: rejected then ok, the Verifier's
  note, two drafts, and Agent Framework's `Analyst` and `get_facts` spans in the same trace.
- **Off unless asked.** Export starts only when `OTEL_EXPORTER_OTLP_ENDPOINT` (or the traces endpoint, or
  `ENABLE_CONSOLE_EXPORTERS`) is set; otherwise the OpenTelemetry API is a no-op. `opentelemetry-api` is a core
  dependency; the SDK and OTLP exporter are the `tracing` extra.
- **The hot path is not traced.** A span per event would cost more than the event (about 27 µs). Its latency is
  measured by `python -m regista.detect` instead.

## D33. Player ratings from published weights, explained by their facts

Idea credited to Halfspace, whose match ratings come with their reasons. `state/ratings.py` keeps running points per
player in five categories, O(1) per event: goals and shots (per goal, plus per xG of every shot, so a good chance counts
even if missed), chances created (per xG set up, plus per assist), passing (each completed pass weighted by its
difficulty), defending (tackles won, interceptions, pressures, and per xG saved for goalkeepers), and points lost to
mistakes (each failed pass weighted by how easy it was, and lost tackles). Rating = 6.0 + points, clipped to [3, 10].

- **Published, not fitted.** No answer key says how well someone played, so the weights are set by hand and kept in
  `state/models/ratings.json`. The first set saturated (average 8.4, strikers pinned at 10) because the simulator's
  league creates about twice a real match's xG; scaled down, training seeds 1-5 average 6.9 with a standard deviation
  of 0.6 and a range of 6.0-9.2. A test pins that spread, and another re-derives every rating from the raw events.
  On the demo match Vukovic's brace rates 9.5, Haddad (the cross for the header) 7.6, Shapira (the equaliser) 7.8.
- **Explained by facts.** Each `player_rating` insight carries the rating and every category with at least 0.1
  points as facts, so the templates and any model can only quote numbers the Verifier can check. Short lines like
  "Passing: +0.4." tripped the placeholder rule (fewer than two words), so they read "Passing added +0.4."
- **Who sees what.** At half time and full time the top-rated player of each team airs for everyone (priority 3);
  every other player with at least 15 actions gets a priority-1 rating that only a Player-focus viewer following them
  sees. Ratings use their own `RTG` id series so the recorded agent runs stay keyed correctly.
- **The recap comes last.** The replay now builds a period's recap after everything its final event produced
  (summary, ratings, graded calls), not straight after the summary.
- **The Analyst can cite it.** `get_player` (and so the MCP server) returns the rating as a candidate fact.
- **Cost.** The hot path went from about 70 to about 80 ms for the whole match (mean 32 µs, p95 54 µs per event).

## D34. A static demo: the replay precomputed, the hub ported to the browser

Idea credited to Halfspace, whose app runs on GitHub Pages with no backend. A judge or a LinkedIn reader should get a
link, not "clone, install, run two servers".

- **The bundle.** `scripts/export_static.py` replays the match once through the real pipeline and the real hub code
  (`Hub.tick_message`, `compact_event`, `display_for`, `WarmPath` with the recorded Foundry Local cache) and writes
  every event with its clock, the tick metrics and score after each event, momentum samples, every insight with the
  replay time it fired, and every rendering for a fixed profile set. Insights are stored once and referenced by id.
  About 6 MB, 0.5 MB gzipped (Pages serves it compressed); built in about 6 s, in CI, never committed.
- **The hub, in the browser.** `frontend/src/lib/static.ts` ports `Replay` and `Hub`: the same clock rules, controls,
  speed limits, seek semantics (skipped moments go to history; going back sends `reset`) and messages. `api.ts`
  picks it at build time (`VITE_STATIC=1`), so no component changes. A backend test checks the bundle gives each
  preset exactly the overlays the live hub sends and the same final tick; frontend tests cover the port.
- **Viewer combinations.** The live app renders any profile on demand; a static site can only serve what was
  precomputed: the five presets, analyst and casual x 3 languages x 3 club choices, Player focus x 3 languages x 5 key
  players (35 distinct profiles, 3,360 renderings). Any other choice is served by the closest profile with the same
  mode and language (focus player counts most, then club, then metric), and the page says so.
- **One bug only the port could have.** The browser hub sends synchronously, so a backward seek's `reset` and `tick`
  reached the hook before React re-rendered and the ribbon never backfilled. The hook now judges history needs on a
  mirror run through the same reducer.
- **Deploy.** `.github/workflows/pages.yml` runs CI on every push to `main` (or by hand) and, only if it passes, builds
  the bundle and the static frontend and deploys them. The demo has its own domain, <https://regista.satishjhanwer.dev/>,
  so it is built for the root path; the old `github.io/Regista-The-Match/` address redirects there. Removing the custom
  domain means setting `VITE_BASE=/Regista-The-Match/` again, or the page loads blank.
- **Pinned in CI.** `backend/constraints.txt` fixes every Python version CI and the deploy install, so a new release of
  a dependency cannot break a deploy. `pyproject.toml` keeps its open ranges.

## D35. Numbers keep their units, and clocks are read whole

Idea credited to Regista (iSharaf6), whose Verifier checks a figure's unit against the fact's kind. Ours matched a
number to the cited facts' values only, so a line citing Balogun's 34.8 km/h sprint could say "34.8 goals" and pass.

- **Units.** `Fact.unit` already said what each dimension is (`km/h`, `%`, `m`, `xG`, `min`, `s`, `bits`); counts take
  their noun from the label ("Vukovic career goals" is in goals). A number written with a unit, in English, Spanish or
  Hindi, must match a cited fact in that unit. The nearest unit word wins ("0.31 xG chance" is in xG), shots and
  chances are interchangeable, and a count whose label names no noun may be called anything countable.
- **What the new lie found.** A `unit_swap` lie in the lying-model test put three drafts on air on its first run,
  and none of them was a unit mix-up at heart. Every one borrowed digits from a clock: "57 goals of the passes"
  (57 was the moment's clock, 53:57), "0 goals" (the 00 of a call made at 52:00) and "the 90:23 call" (83:23, with
  90 from the moment's 90+03 and 23 from the fact). Clocks are now matched whole against a cited time or the moment's
  clock, a clock's digits count only as minutes, and a score's ("2-1") only as goals.
- **No false rejections.** 24,465 template renderings (8 seeds, the 35 static-demo profiles) still verify, with
  about 15,000 numbers with units and 1,475 clocks checked; both recorded model runs re-audit clean (31/31, 17/17).

## D36. A truth score on changes planted at random, with unplanted controls

Idea credited to Regista (durjanh), which grades its detections against hidden plants on fresh seeds with
unplanted controls. Our acceptance tests plant every storyline at the same minutes on every seed, so they show the
detectors find changes where the demo puts them, not that they would find them anywhere.

- **Plans.** `Director` now takes a `Plan` (storyline windows and scripted moments); the default is the demo's, and
  seed 7 is byte-identical. `sim/plans.py` draws a plan per seed from its own RNG: one or two changes (press switch,
  chaos spell, control spell) with a random side, strength (strong = the demo's overrides, or moderate), start and
  length of 10-15 min inside one half, or nothing at all in one match in four. `Storyline` gained `mechanism`,
  `team_id` and `difficulty` so the truth file says what to look for. Generated plans have no scripted moments, and
  the simulator only scores scripted shots, so those matches are goalless.
- **Scoring.** `scripts/truth_score.py` runs the real hot path, then reads the plan from the truth file. A change is
  found by the first insight of its mechanism in the same half, from its start to 5 min after its end (never
  before: the detectors cannot see ahead). Any other press or control/chaos insight is a false alarm, even when an
  organic swing makes it arguably right.
- **Results on seeds 101-148** (48 matches, 11 controls; nothing was tuned on them): 71% of 62 changes found, median
  3.3 min to detect (p90 7.7), the right side named 95% of the time. Press 71% (0.42 false alarms per match),
  chaos 70% (1.65), control 72% (3.92). False alarms are about the same on controls (5.8) as on planted matches (6.0).
- **What it shows.**
  - 5 of the 6 missed press switches start 7-12 min into a half, while the CUSUM is still learning its baseline
    (first 20 min of the half, D18).
  - The control/chaos detector re-announces whenever the 5-minute index re-crosses a threshold, up to 8 times in a
    match. It describes regimes well in the demo but is not a change detector yet.
  - Both are left as measured. Tuning them is a separate change, fitted on other seeds and re-scored here.
- **Kept honest.** A test pins a floor on 16 of these seeds, below today's numbers, so a regression fails CI. CI's
  job summary prints the full table on every run.

