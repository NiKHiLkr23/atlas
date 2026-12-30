import { useEffect, useMemo, useState } from "react";
import { color, player, tileName } from "./render";
import type { Board } from "./useWorld";
import type { Tile } from "../protocol";

type Replay = { end: Board; index: number; playing: boolean };
type Marker = Pick<Tile, "owner" | "until">;

// Rewind from one immutable board. The live stream may advance past the whole window.
function rewind(end: Board, index: number) {
  if (index === end.history.length) return end.tiles;
  const tiles = new Map<number, Marker>(end.tiles);
  for (let i = end.history.length - 1; i >= index; i--) {
    const { cell, previous } = end.history[i];
    if (previous === null) tiles.delete(cell);
    else tiles.set(cell, { owner: previous, until: 0 });
  }
  return tiles;
}

export function useReplay(live: Board) {
  const [clip, setClip] = useState<Replay | null>(null);
  const end = clip?.end ?? live;
  const length = end.history.length;
  const index = clip?.index ?? length;
  const tiles = useMemo(() => rewind(end, index), [end, index]);
  const event = end.history[index - 1];
  const playing = !!clip?.playing;

  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(
      () => {
        setClip((prev) =>
          prev?.playing ? { ...prev, index: prev.index + 1, playing: prev.index + 1 < length } : prev,
        );
      },
      Math.max(180, Math.min(700, 18000 / length)),
    );
    return () => clearTimeout(timer);
  }, [playing, index, length]);

  function toggle() {
    setClip({ end, index: index === length ? 0 : index, playing: !playing });
  }

  const revision = end.seq - length + index;
  const description = event
    ? player(event.owner) + " claimed " + tileName(event.cell)
    : "Start of replay · " + length + (length === 1 ? " move" : " moves");
  return {
    tiles,
    you: end.you,
    replay: clip !== null,
    revision,
    event: clip ? event : undefined,
    description,
    controls: (
      <section className="timeline" aria-label="Capture history">
        <button
          className="play"
          disabled={!length}
          onClick={toggle}
          aria-label={playing ? "Pause replay" : "Play recent captures"}
          title={
            !length ? "Claim a tile to start the timeline" : playing ? "Pause" : "Replay recent captures"
          }
        >
          <svg width="18" height="18" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path d={playing ? "M4 3h4v14H4zm8 0h4v14h-4z" : "M5 3v14l12-7z"} />
          </svg>
        </button>
        <div className="scrub">
          <div className="track" aria-hidden="true" style={{ gap: length > 80 ? 0 : 1 }}>
            {end.history.map((move, i) => (
              <i
                key={move.version}
                style={{ background: color(move.owner), opacity: i < index ? 1 : 0.23 }}
              />
            ))}
          </div>
          <input
            type="range"
            min={0}
            max={length}
            disabled={!length}
            value={index}
            aria-label="Replay position"
            aria-valuetext={"Revision " + revision + ". " + description}
            onChange={(e) => setClip({ end, index: e.currentTarget.valueAsNumber, playing: false })}
          />
        </div>
        {clip ? (
          <button className="return" onClick={() => setClip(null)}>
            Go live{live.seq > end.seq ? " +" + (live.seq - end.seq) : ""}
          </button>
        ) : (
          <span className="recent">{length ? "Replay " + length : "No moves yet"}</span>
        )}
      </section>
    ),
  };
}
