"use client";

import React, { useMemo, useRef, useState } from "react";
import { GLOBE_LAND, GLOBE_EGYPT } from "@/lib/globeLand";
import { projectOrtho } from "@/lib/liveStats";

const SIZE = 1000;
const C = SIZE / 2;
const BASE_R = 470;

function projectPairs(pairs, lat0, lon0, R) {
  const out = [];
  for (let i = 0; i < pairs.length; i += 2) {
    const p = projectOrtho(pairs[i] / 10, pairs[i + 1] / 10, lat0, lon0);
    if (p && p.cosc > 0.03) out.push({ x: C + p.x * R, y: C - p.y * R, o: 0.55 + 0.45 * p.cosc });
  }
  return out;
}

function Marker({ lat, lon, lat0, lon0, R, color, r }) {
  const p = projectOrtho(lat, lon, lat0, lon0);
  if (!p) return null;
  const x = C + p.x * R;
  const y = C - p.y * R;
  return (
    <g>
      <circle cx={x} cy={y} r={r + 6} fill={color} opacity="0.16" />
      <circle cx={x} cy={y} r={r} fill={color} stroke="#ffffff" strokeWidth="1.5" />
    </g>
  );
}

/**
 * Dotted globe (orthographic). Land comes from a static dot grid; visitor and
 * order dots come from real data. Drag to rotate, +/- to zoom, reset button
 * returns to Egypt. No network, no tiles.
 */
export default function LiveGlobe({ visitorDots = [], orderDots = [] }) {
  const [view, setView] = useState({ lat: 22, lon: 30, zoom: 1 });
  const drag = useRef(null);
  const R = BASE_R * view.zoom;

  const land = useMemo(() => projectPairs(GLOBE_LAND, view.lat, view.lon, R), [view, R]);
  const egy = useMemo(() => projectPairs(GLOBE_EGYPT, view.lat, view.lon, R), [view, R]);

  const onDown = e => {
    drag.current = { x: e.clientX, y: e.clientY, lat: view.lat, lon: view.lon };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onMove = e => {
    const d = drag.current;
    if (!d) return;
    const k = 0.25 / view.zoom;
    setView(v => ({
      ...v,
      lon: d.lon - (e.clientX - d.x) * k,
      lat: Math.max(-70, Math.min(70, d.lat + (e.clientY - d.y) * k)),
    }));
  };
  const onUp = () => { drag.current = null; };
  const zoom = delta => setView(v => ({ ...v, zoom: Math.max(1, Math.min(4, +(v.zoom + delta).toFixed(2))) }));

  return (
    <div className="lv-globe-wrap">
      <svg
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        role="img"
        aria-label="خريطة الكرة الأرضية للزوار والطلبات"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        style={{ touchAction: "none", cursor: "grab" }}
      >
        <defs>
          <radialGradient id="lvGlobeBg" cx="36%" cy="30%" r="74%">
            <stop offset="0%" stopColor="#fbfefe" />
            <stop offset="100%" stopColor="#e9f7f5" />
          </radialGradient>
        </defs>
        <circle cx={C} cy={C} r={R} fill="url(#lvGlobeBg)" />
        <circle cx={C} cy={C} r={R} fill="none" stroke="#d6eeea" strokeWidth="1.2" />
        {land.map((d, i) => (
          <circle key={`l${i}`} cx={d.x.toFixed(1)} cy={d.y.toFixed(1)} r="2.4" fill="#8ad7cf" opacity={d.o.toFixed(2)} />
        ))}
        {egy.map((d, i) => (
          <circle key={`e${i}`} cx={d.x.toFixed(1)} cy={d.y.toFixed(1)} r="2.6" fill="#0f8f86" />
        ))}
        {orderDots.map(o => (
          <Marker key={`o${o.name}`} lat={o.lat} lon={o.lon} lat0={view.lat} lon0={view.lon} R={R} color="#7c3aed" r={5.5} />
        ))}
        {visitorDots.map((v, i) => (
          <Marker key={`v${i}`} lat={v.lat} lon={v.lon} lat0={view.lat} lon0={view.lon} R={R} color="#2563eb" r={5} />
        ))}
      </svg>
      <div className="lv-zoom">
        <button type="button" aria-label="تكبير" onClick={() => zoom(0.5)}>+</button>
        <button type="button" aria-label="تصغير" onClick={() => zoom(-0.5)}>−</button>
        <button type="button" aria-label="إعادة الضبط" onClick={() => setView({ lat: 22, lon: 30, zoom: 1 })}>⌖</button>
      </div>
    </div>
  );
}
