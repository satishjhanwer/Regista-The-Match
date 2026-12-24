/**
 * Replay transport and the fan control panel.
 */

import { useState } from "react";

import type { FanProfile, MatchMeta } from "../contracts/stream";
import { api, type ProfileParams } from "../lib/api";
import { LANGS } from "../lib/format";

const SPEEDS = [1, 5, 10, 20, 60];

/** Play/pause, restart, seek slider and speed buttons for the shared replay. */
export function Transport({ playing, speed, minute }: { playing: boolean; speed: number; minute: number }) {
  const [drag, setDrag] = useState<number | null>(null);
  const send = (action: "play" | "pause" | "speed" | "seek" | "restart", extra: { value?: number; minute?: number } = {}) =>
    api.control({ action, value: extra.value ?? null, minute: extra.minute ?? null }).catch((e) => console.error(e));
  // Keys, touch cancellation and leaving the slider must also end a drag, or it stays detached from the match clock.
  const commit = () => {
    if (drag !== null) send("seek", { minute: drag });
    setDrag(null);
  };
  return (
    <div className="transport">
      <button className="tp-play" onClick={() => send(playing ? "pause" : "play")} aria-label={playing ? "Pause" : "Play"}>
        {playing ? "❚❚" : "►"}
      </button>
      <button onClick={() => send("restart")} title="Restart" aria-label="Restart">
        ↺
      </button>
      <input
        type="range"
        min={0}
        max={90}
        step={0.5}
        value={drag ?? Math.min(90, minute)}
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={commit}
        onPointerCancel={commit}
        onKeyUp={commit}
        onBlur={commit}
        aria-label="Seek match minute"
      />
      <span className="tp-minute">{Math.floor(drag ?? minute)}′</span>
      <div className="tp-speed" role="group" aria-label="Replay speed">
        {SPEEDS.map((s) => (
          <button key={s} className={s === speed ? "on" : ""} aria-pressed={s === speed} onClick={() => send("speed", { value: s })}>
            {s}×
          </button>
        ))}
      </div>
    </div>
  );
}

const MODES: { id: FanProfile["mode"]; label: string; hint: string }[] = [
  { id: "analyst", label: "Analyst", hint: "every number, with evidence" },
  { id: "casual", label: "Casual", hint: "the story, one telling stat" },
  { id: "player_focus", label: "Player focus", hint: "follow one player all match" },
];

const METRICS = [
  { id: "", label: "None" },
  { id: "press", label: "Pressing" },
  { id: "xg", label: "Chances (xG)" },
  { id: "momentum", label: "Momentum" },
  { id: "speed", label: "Speed" },
];

/** Profile presets and the controls for mode, language, club, focus player and metric. */
export function FanPanel({ meta, presets, params, onChange }: { meta: MatchMeta; presets: FanProfile[]; params: ProfileParams; onChange: (p: ProfileParams) => void }) {
  const set = (patch: Partial<ProfileParams>) => onChange({ ...params, profile: undefined, ...patch });
  const players = [meta.home, meta.away].flatMap((t) => t.players.map((p) => ({ ...p, team: t.short_name })));
  return (
    <section className="panel fan-panel">
      <div className="panel-title">Your broadcast</div>
      <div className="presets">
        {presets.map((p) => (
          <button
            key={p.profile_id}
            className={params.profile === p.profile_id ? "on" : ""}
            aria-pressed={params.profile === p.profile_id}
            onClick={() =>
              onChange({
                profile: p.profile_id,
                mode: p.mode,
                lang: p.language,
                team: p.favorite_team_id ?? "",
                player: p.focus_player_id ?? "",
                metric: p.metric_of_interest ?? "",
              })
            }
          >
            {p.profile_id}
          </button>
        ))}
      </div>
      <span className="field-label" id="fan-mode">
        Viewing mode
      </span>
      <div className="seg" role="group" aria-labelledby="fan-mode">
        {MODES.map((m) => (
          <button key={m.id} className={params.mode === m.id ? "on" : ""} aria-pressed={params.mode === m.id} onClick={() => set({ mode: m.id })} title={m.hint}>
            {m.label}
          </button>
        ))}
      </div>
      <span className="field-label" id="fan-language">
        Language
      </span>
      <div className="seg" role="group" aria-labelledby="fan-language">
        {LANGS.map((l) => (
          <button key={l.code} className={params.lang === l.code ? "on" : ""} aria-pressed={params.lang === l.code} onClick={() => set({ lang: l.code })}>
            {l.label}
          </button>
        ))}
      </div>
      <span className="field-label" id="fan-club">
        Favourite club
      </span>
      <div className="seg" role="group" aria-labelledby="fan-club">
        {[{ id: "", name: "Neutral" }, { id: meta.home.team_id, name: meta.home.name }, { id: meta.away.team_id, name: meta.away.name }].map((t) => (
          <button key={t.id} className={(params.team ?? "") === t.id ? "on" : ""} aria-pressed={(params.team ?? "") === t.id} onClick={() => set({ team: t.id })}>
            {t.name}
          </button>
        ))}
      </div>
      <label htmlFor="focus">Focus player</label>
      <select id="focus" value={params.player ?? ""} onChange={(e) => set({ player: e.target.value })}>
        <option value="">None</option>
        {players.map((p) => (
          <option key={p.player_id} value={p.player_id}>
            {p.team} #{p.shirt} {p.name} ({p.role})
          </option>
        ))}
      </select>
      <label htmlFor="metric">Metric of interest</label>
      <select id="metric" value={params.metric ?? ""} onChange={(e) => set({ metric: e.target.value })}>
        {METRICS.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
      </select>
    </section>
  );
}
