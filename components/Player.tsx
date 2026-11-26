"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Disc3,
  LoaderCircle,
} from "lucide-react";
import type { Track } from "../lib/catalog";

type Playback = "idle" | "loading" | "playing" | "paused" | "failed";
const fmt = (seconds: number) =>
  Math.floor(seconds / 60) +
  ":" +
  String(Math.floor(seconds % 60)).padStart(2, "0");

export default function Player({
  selection,
  queue,
  onSelect,
}: {
  selection?: {
    track: Track;
    seq: number;
    full?: { source: string; access: string };
  };
  queue: Track[];
  onSelect: (track: Track) => void;
}) {
  const track = selection?.track;
  const source = selection?.full?.source || track?.audio;
  const ref = useRef<HTMLAudioElement>(null);
  const [state, setState] = useState<Playback>("idle");
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [badImage, setBadImage] = useState("");

  useEffect(() => {
    const player = ref.current;
    let current = true;
    if (player && source) {
      player.load();
      player.play().catch((error) => {
        if (current && error.name !== "AbortError")
          setState(error.name === "NotAllowedError" ? "paused" : "failed");
      });
    }
    return () => {
      current = false;
    };
  }, [selection, source]);

  useEffect(() => {
    const full = selection?.full;
    const player = ref.current;
    if (!full || !player) return;
    const controller = new AbortController();
    let pending = false;
    const interval = window.setInterval(async () => {
      if (pending || player.paused || controller.signal.aborted) return;
      pending = true;
      try {
        const response = await fetch(full.access, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok && !controller.signal.aborted) {
          player.pause();
          player.removeAttribute("src");
          player.load();
          setState("failed");
        }
      } catch {
        if (!controller.signal.aborted) {
          player.pause();
          setState("failed");
        }
      } finally {
        pending = false;
      }
    }, 10000);
    return () => {
      window.clearInterval(interval);
      controller.abort();
    };
  }, [selection]);

  function toggle() {
    const player = ref.current;
    if (!player || !track) return;
    if (!player.paused && state !== "failed") {
      player.pause();
      return;
    }
    if (selection?.full) {
      // Reload the authenticated stream before resuming buffered audio. Keep
      // play() in the click handler so browsers can use the user's gesture.
      const resumeAt = player.ended ? 0 : player.currentTime;
      player.setAttribute("src", selection.full.source);
      player.load();
      if (resumeAt > 0) {
        player.addEventListener(
          "loadedmetadata",
          () => {
            if (
              player.getAttribute("src") === source &&
              resumeAt < player.duration
            )
              player.currentTime = resumeAt;
          },
          { once: true },
        );
      }
    } else if (state === "failed") {
      player.load();
    }
    setState("loading");
    player.play().catch((error) => {
      if (error.name !== "AbortError")
        setState(error.name === "NotAllowedError" ? "paused" : "failed");
    });
  }

  function skip(direction: number) {
    if (!queue.length) return;
    const index = queue.findIndex((item) => item.release === track?.release);
    const next =
      index < 0 ? 0 : (index + direction + queue.length) % queue.length;
    onSelect(queue[next]);
  }

  const status =
    state === "loading"
      ? "Loading recording…"
      : state === "failed"
        ? selection?.full
          ? "Full playback unavailable · select Play full track to verify again"
          : "Preview unavailable · press Play to retry"
        : track
          ? (selection?.full ? "Full track" : "Preview") +
            (track.artist ? " · " + track.artist : "")
          : undefined;
  return (
    <footer
      className={"player" + (track ? "" : " player-idle")}
      aria-label="Music player"
    >
      <audio
        ref={ref}
        src={source}
        preload="none"
        muted={muted}
        onLoadStart={() => {
          setTime(0);
          setDuration(0);
          setState("loading");
        }}
        onPlaying={() => setState("playing")}
        onWaiting={() => setState("loading")}
        onPause={(event) => {
          if (!event.currentTarget.error) setState("paused");
        }}
        onError={() => setState("failed")}
        onEnded={() => setState("paused")}
        onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
        onDurationChange={(event) =>
          setDuration(
            Number.isFinite(event.currentTarget.duration)
              ? event.currentTarget.duration
              : 0,
          )
        }
      />
      <div className="now">
        {track?.image && track.image !== badImage ? (
          <Image
            width={45}
            height={45}
            unoptimized
            src={track.image}
            alt=""
            onError={() => setBadImage(track.image)}
          />
        ) : (
          <span className="player-cover">
            <Disc3 size={20} aria-hidden="true" />
          </span>
        )}
        <div>
          <strong>{track?.title || "Choose a track to listen"}</strong>
          {status && <small role="status">{status}</small>}
        </div>
      </div>
      {track && (
        <>
          <div className="transport">
            <button
              type="button"
              aria-label="Previous track"
              disabled={queue.length < 2}
              onClick={() => skip(-1)}
            >
              <SkipBack size={16} />
            </button>
            <button
              type="button"
              className="round"
              aria-label={
                state === "playing"
                  ? "Pause"
                  : state === "failed"
                    ? "Retry playback"
                    : "Play"
              }
              onClick={toggle}
            >
              {state === "loading" ? (
                <LoaderCircle size={17} className="player-loading" />
              ) : state === "playing" ? (
                <Pause size={17} />
              ) : (
                <Play size={17} />
              )}
            </button>
            <button
              type="button"
              aria-label="Next track"
              disabled={queue.length < 2}
              onClick={() => skip(1)}
            >
              <SkipForward size={16} />
            </button>
          </div>
          <span className="clock">{fmt(time)}</span>
          <input
            aria-label="Seek track"
            type="range"
            max={duration || 1}
            step=".1"
            min="0"
            value={Math.min(time, duration)}
            disabled={!duration}
            onChange={(event) => {
              if (ref.current)
                ref.current.currentTime = Number(event.target.value);
            }}
          />
          <span className="clock">{duration ? fmt(duration) : "—"}</span>
          <button
            type="button"
            aria-label={muted ? "Unmute" : "Mute"}
            onClick={() => setMuted(!muted)}
          >
            {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </button>
        </>
      )}
    </footer>
  );
}
