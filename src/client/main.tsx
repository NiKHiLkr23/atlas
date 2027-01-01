import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { MAX_NAME_LEN, cells, normalizeName } from "../protocol";
import { home, viewURL, type View } from "./camera";
import { Logo } from "./Logo";
import { color, player } from "./places";
import { useWorld, type World } from "./useWorld";
import { WorldMap } from "./WorldMap";
import "./style.css";

function Connection({ world }: { world: World }) {
  const { hud } = world;
  const live = hud.link === "Live";
  const displayName = hud.you ? (hud.myName ?? player(hud.you)) : "Joining…";
  return (
    <>
      <button
        type="button"
        className="conn-trigger"
        data-live={live}
        popoverTarget="connection"
        aria-label={`${hud.link} — open connection details`}
      >
        <i aria-hidden="true" />
        <strong>{hud.link}</strong>
        {hud.latency !== undefined && <span className="mono">{hud.latency} ms</span>}
      </button>

      <aside
        id="connection"
        className="glass-panel conn-popover"
        popover="auto"
        aria-label="Connection details"
      >
        <div className="conn-head">
          <h2>Connection</h2>
          <button
            type="button"
            className="conn-close"
            popoverTarget="connection"
            popoverTargetAction="hide"
            aria-label="Close details"
          >
            ×
          </button>
        </div>
        <dl>
          <dt>Player</dt>
          <dd>{displayName}</dd>
          <dt>Status</dt>
          <dd>{hud.link}</dd>
          <dt>Round trip</dt>
          <dd className="mono">{hud.latency === undefined ? "–" : `${hud.latency} ms`}</dd>
          <dt>Board revision</dt>
          <dd className="mono">#{hud.seq.toLocaleString("en-US")}</dd>
          <dt>Last sync</dt>
          <dd>{hud.sync || "Waiting"}</dd>
          <dt>Online guests</dt>
          <dd className="mono">{live ? hud.online : "–"}</dd>
          <dt>Pending claims</dt>
          <dd className="mono">{hud.pendingCount}</dd>
          <dt>Conflicts this visit</dt>
          <dd className="mono">{hud.conflicts}</dd>
        </dl>
      </aside>
    </>
  );
}

function ShareView({
  view,
  onAnnounce,
}: {
  view: { current: View };
  onAnnounce: (msg: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);

  async function copy() {
    const url = viewURL(view.current);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      onAnnounce("Map view link copied");
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Copy this live map view", url);
    }
  }

  return (
    <button
      type="button"
      className="glass-pill action-btn copy-btn"
      onClick={copy}
      aria-label={copied ? "View copied" : "Copy live map view"}
      title="Copy a link to this exact location on the live board"
    >
      <svg
        aria-hidden="true"
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          d={
            copied
              ? "m4 12 5 5L20 6"
              : "M10 13a5 5 0 0 0 7 .2l3-3a5 5 0 0 0-7-7l-1.5 1.5M14 11a5 5 0 0 0-7-.2l-3 3a5 5 0 0 0 7 7l1.5-1.5"
          }
        />
      </svg>
      <span>{copied ? "Copied" : "Copy view"}</span>
    </button>
  );
}

function NameModal({
  you,
  currentName,
  dark,
  editing,
  onSave,
  onDismiss,
}: {
  you: number;
  currentName: string | null;
  dark: boolean;
  editing: boolean;
  onSave: (name: string) => void;
  onDismiss: () => void;
}) {
  const fallback = player(you);
  const [draft, setDraft] = useState(currentName ?? "");
  const inputRef = useRef<HTMLInputElement>(null);
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  // Focus and select only once when the dialog mounts so live board updates never interrupt typing.
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        dismissRef.current();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const clean = normalizeName(draft);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!clean) return;
    onSave(clean);
  }

  return (
    <div
      className="name-modal-backdrop"
      role="presentation"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && editing) onDismiss();
      }}
    >
      <div
        className="glass-panel name-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="name-modal-title"
      >
        <div className="name-modal-head">
          <Logo size={38} />
          <div>
            <h2 id="name-modal-title">{editing ? "Update your name" : "Welcome to Atlas"}</h2>
            <p>
              {editing
                ? "Your name updates live across the world map."
                : "Choose a name so others know whose territory they're claiming."}
            </p>
          </div>
        </div>

        <form onSubmit={submit} className="name-modal-form">
          <label className="name-field">
            <span className="swatch name-swatch" style={{ background: color(you, dark) }} />
            <input
              ref={inputRef}
              type="text"
              maxLength={MAX_NAME_LEN}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={`Enter your name (e.g. ${fallback})`}
              autoComplete="nickname"
              aria-label="Display name"
            />
            <span className="name-count mono">
              {clean ? clean.length : 0}/{MAX_NAME_LEN}
            </span>
          </label>

          <div className="name-modal-actions">
            <button type="submit" className="name-submit" disabled={!clean}>
              {editing ? "Save name" : "Enter the map"}
            </button>
            <button type="button" className="name-skip" onClick={onDismiss}>
              {editing ? "Cancel" : `Continue as ${fallback}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// Always default to light mode regardless of OS color-scheme preference.
function initialTheme(): boolean {
  try {
    return localStorage.getItem("atlas-theme") === "dark";
  } catch {
    return false;
  }
}

function App() {
  const world = useWorld();
  const { hud } = world;
  const view = useRef<View>(home);
  const [dark, setDark] = useState(initialTheme);
  const [announcement, setAnnouncement] = useState("");
  const [welcomeDismissed, setWelcomeDismissed] = useState(false);
  const [editingName, setEditingName] = useState(false);

  const showWelcomeModal =
    hud.link === "Live" && hud.you > 0 && !hud.myName && !welcomeDismissed;
  const showNameModal = editingName || showWelcomeModal;
  const displayName = hud.you ? (hud.myName ?? player(hud.you)) : "Joining…";

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#0c1524" : "#f3f8fe");
  }, [dark]);

  useEffect(() => {
    if (hud.link !== "Connecting") setAnnouncement(`Connection status: ${hud.link}`);
  }, [hud.link]);

  function toggleTheme() {
    setDark((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("atlas-theme", next ? "dark" : "light");
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  return (
    <main className="atlas-stage" data-theme={dark ? "dark" : "light"}>
      <span className="sr-only" role="status" aria-live="polite">
        {announcement}
      </span>

      <header className="hud-top-left">
        <div className="glass-pill brand-pill">
          <div className="brand">
            <Logo size={28} />
            <h1>Atlas</h1>
          </div>
          <span className="pill-divider" aria-hidden="true" />
          <Connection world={world} />
        </div>
      </header>

      <div className="hud-top-right">
        <button
          type="button"
          className="glass-pill icon-btn guide-btn"
          aria-label="How to play Atlas"
          aria-haspopup="dialog"
          aria-controls="how-to-play"
          title="How to play Atlas"
          onClick={() => document.querySelector<HTMLDialogElement>("#how-to-play")?.showModal()}
        >
          <svg
            aria-hidden="true"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M9.4 9a2.7 2.7 0 1 1 4.2 2.25C12.5 12 12 12.4 12 13.4M12 16.5h.01" />
          </svg>
        </button>
        <button
          type="button"
          className="glass-pill icon-btn"
          aria-label={dark ? "Switch to light map" : "Switch to dark map"}
          aria-pressed={dark}
          onClick={toggleTheme}
          title={dark ? "Switch to light map" : "Switch to dark map"}
        >
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          >
            <path
              d={
                dark
                  ? "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5"
                  : "M21 14A9.5 9.5 0 0 1 10 3a9.5 9.5 0 1 0 11 11Z"
              }
            />
          </svg>
        </button>
        <ShareView view={view} onAnnounce={setAnnouncement} />
      </div>

      <WorldMap world={world} dark={dark} viewRef={view} />

      <div className="hud-bottom-left">
        <div className="glass-pill stats-pill">
          <button
            type="button"
            className="identity-btn"
            disabled={!hud.you || hud.link !== "Live"}
            onClick={() => setEditingName(true)}
            title="Change your display name"
          >
            <span
              className="swatch"
              style={{ background: hud.you ? color(hud.you, dark) : undefined }}
            />
            <strong className="player-name">{displayName}</strong>
          </button>
          <span className="stat-muted mono">
            {hud.mine} {hud.mine === 1 ? "tile" : "tiles"}
          </span>
          <span className="pill-divider hide-xs" aria-hidden="true" />
          <span className="stat-online mono hide-xs">
            {hud.link === "Live" ? hud.online : "–"} online
          </span>
          <span className="pill-divider hide-sm" aria-hidden="true" />
          <span className="stat-world mono hide-sm">
            {hud.claimed.toLocaleString("en-US")}/{cells.length.toLocaleString("en-US")} · #{hud.seq}
          </span>
        </div>
      </div>

      {showNameModal && hud.you > 0 && (
        <NameModal
          you={hud.you}
          currentName={hud.myName}
          dark={dark}
          editing={editingName}
          onSave={(name) => {
            if (!world.setName(name)) return;
            setWelcomeDismissed(true);
            setEditingName(false);
            setAnnouncement(`Display name set to ${name}`);
          }}
          onDismiss={() => {
            setWelcomeDismissed(true);
            setEditingName(false);
          }}
        />
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
