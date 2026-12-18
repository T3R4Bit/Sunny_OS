/**
 * The mark as a status light, after `brand/avatar.html`. Only the dot moves, and grows with the
 * voice; the rest changes colour and opacity. Drawn with the heavier lines of the small mark, which survive at sidebar size.
 */
import { useEffect, useRef } from "react";
import { useApp } from "../lib/core";
import { useMedia } from "../lib/hooks";
import { loudness, useSpeaking } from "../lib/speech";
import { AVATAR_LABEL, avatarState } from "./avatarState";

const REST = 0.4;
/** Seconds for one trip round the orbit. Other states keep the dot at rest. */
const PERIOD: Partial<Record<string, number>> = { working: 2.4, "cant-sleep": 12 };
const FRAME_MS = 33;
const DOT = 92;
const TILT = (-14 * Math.PI) / 180;

const LETTER =
  "M712 162H494.5A217.5 217.5 0 0 0 494.5 597H529.5A47.5 47.5 0 0 1 529.5 692H312V862H529.5A217.5 217.5 0 0 0 529.5 427H494.5A47.5 47.5 0 0 1 494.5 332H712Z";

function point(t: number) {
  const x = 392 * Math.cos(t);
  const y = 100 * Math.sin(t);
  return {
    x: 512 + x * Math.cos(TILT) - y * Math.sin(TILT),
    y: 411 + x * Math.sin(TILT) + y * Math.cos(TILT),
  };
}

export function Avatar() {
  const speaking = useSpeaking((s) => s.sounding);
  const state = useApp((s) =>
    avatarState(s.link, s.sleep?.state ?? "awake", s.widgets, s.events, speaking),
  );
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const front = useRef<SVGCircleElement>(null);
  const behind = useRef<SVGCircleElement>(null);

  useEffect(() => {
    const place = (t: number) => {
      const at = point(t);
      for (const dot of [front.current, behind.current]) {
        dot?.setAttribute("cx", String(at.x));
        dot?.setAttribute("cy", String(at.y));
      }
      // Behind the letter for the far half of the orbit.
      const back = Math.sin(t) < 0;
      front.current?.setAttribute("visibility", back ? "hidden" : "visible");
      behind.current?.setAttribute("visibility", back ? "visible" : "hidden");
    };
    const size = (scale: number) => front.current?.setAttribute("r", String(DOT * scale));
    place(REST);
    size(1);
    const period = PERIOD[state];
    const talking = state === "speaking";
    if (!(period || talking) || still) return;
    const from = performance.now();
    let level = 0;
    let drawn = 0;
    let frame = requestAnimationFrame(function step(now) {
      if (now - drawn >= FRAME_MS) {
        drawn = now;
        if (period) place(REST + ((now - from) / 1000 / period) * 2 * Math.PI);
        else {
          // Quick to rise and slower to fall, so it moves with words and not with each wave.
          level = Math.max(loudness(), level * 0.8);
          size(0.85 + level * 0.6);
        }
      }
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [state, still]);

  const label = `Sunny: ${AVATAR_LABEL[state]}`;
  return (
    <svg
      className="avatar"
      data-state={state}
      viewBox="40 150 960 724"
      width="40"
      height="30"
      role="img"
      aria-label={label}
    >
      <title>{label}</title>
      <g transform="translate(512 512) scale(1.07) translate(-512 -512)">
        <g transform="translate(-18 0)">
          <path
            className="ring"
            d="M738.5 441.1A392 100 -14 0 1 131.6 505.8A392 100 -14 0 1 487.8 314"
          />
          <circle ref={behind} className="dot" r={DOT} visibility="hidden" />
          <mask id="avatar-slice" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">
            <rect width="1024" height="1024" fill="#fff" />
            <path
              transform="translate(512 411) rotate(-14)"
              d="M-456 0A456 164 0 0 0 456 0A456 36 0 0 1-456 0Z"
              fill="#000"
            />
          </mask>
          <g mask="url(#avatar-slice)">
            <path
              className="letter"
              transform="translate(512 512) skewX(-16) scale(0.86) translate(-512 -512)"
              d={LETTER}
            />
          </g>
          <path className="ring" d="M738.5 441.1A392 100 -14 0 1 131.6 505.8" />
          <circle ref={front} className="dot" r={DOT} cx="871.8" cy="361.4" />
        </g>
      </g>
    </svg>
  );
}
