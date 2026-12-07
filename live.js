const D = __DATA__;
const stage = document.querySelector(".rk-stage");
const frontSvg = stage.querySelector(".rk-front");
const backSvg = stage.querySelector(".rk-back");
const itemsGroup = frontSvg.querySelector(".rk-items");
const readout = document.querySelector("[data-readout]");
const liveRegion = document.querySelector("[data-live]");
const apartBtn = document.querySelector("[data-apart]");
const apartLabel = document.querySelector("[data-apart-label]");
const coldBtn = document.querySelector("[data-cold]");
const coldLabel = document.querySelector("[data-cold-label]");
const partBtns = [...document.querySelectorAll(".rk-part")];
const still = matchMedia("(prefers-reduced-motion: reduce)");
const LIGHT = stage.closest("[data-theme]")?.getAttribute("data-theme") === "light" ? 1 : 0;

const throttleEl = frontSvg.querySelector('[data-part="throttle"]');
const pNeedleEl = frontSvg.querySelector('[data-part="p-needle"]');
const etaNeedleEl = frontSvg.querySelector('[data-part="eta-needle"]');
const crankPinEl = frontSvg.querySelector('[data-part="pump-crank"]');
const plungerEl = frontSvg.querySelector('[data-part="pump-plunger"]');
const rotorEl = frontSvg.querySelector('[data-part="turbine-rotor"]');
const fwSpokesEl = frontSvg.querySelector('[data-part="flywheel-spokes"]');
const condFanEl = frontSvg.querySelector('[data-part="cond-fan"]');
const ledEl = frontSvg.querySelector('[data-part="led"]');
const fbWaterEl = backSvg.querySelector('[data-part="fb-water"]');

const nodes = [...itemsGroup.children].map((el, idx) => {
  const [mx, my, mz] = el.dataset.m.split(",").map(Number);
  return {
    el,
    idx,
    piece: el.dataset.piece,
    ride: el.dataset.ride || el.dataset.piece,
    k: Number(el.dataset.k),
    move: [mx, my, mz],
    lift: mx * D.V[0] + my * D.V[1] + mz * D.V[2],
    lastTx: "",
  };
});
const allItems = [...stage.querySelectorAll(".it")];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function point3InFrame(F, s, r, angle) {
  const c = Math.cos(angle);
  const sn = Math.sin(angle);
  return [
    F.o[0] + F.a[0] * s + (F.u[0] * c + F.v[0] * sn) * r,
    F.o[1] + F.a[1] * s + (F.u[1] * c + F.v[1] * sn) * r,
    F.o[2] + F.a[2] * s + (F.u[2] * c + F.v[2] * sn) * r,
  ];
}

function spokesPath(F, s, r0, r1, count, phase, sweep = 0) {
  let out = "";
  for (let i = 0; i < count; i++) {
    const t = phase + (i / count) * Math.PI * 2;
    const a = iso(point3InFrame(F, s, r0, t), D.P);
    const b = iso(point3InFrame(F, s, r1, t + sweep), D.P);
    out += `M${a[0].toFixed(1)} ${a[1].toFixed(1)}L${b[0].toFixed(1)} ${b[1].toFixed(1)}`;
  }
  return out;
}

function needlePath(g, val) {
  const frac = clamp(val / g.max, 0, 1);
  const ang = g.startAngle + frac * g.sweep;
  return lineOnTop(
    [g.cx - Math.sin(ang) * 2.6, g.cy + Math.cos(ang) * 2.6],
    [g.cx + Math.sin(ang) * (g.r - 3.6), g.cy - Math.cos(ang) * (g.r - 3.6)],
    g.top + 0.15,
    D.P,
  );
}

// ============================================================================
// WEBGL SHADER: WORLD-SPACE FIREBOX FLAME & BOILER SIGHT GLASS
// ============================================================================
const FRAGMENT = `
uniform float uFire;
uniform float uLevel;
uniform float uLight;

const vec4 FB = vec4(${D.firebox.y0.toFixed(2)}, ${D.firebox.y1.toFixed(2)}, ${D.firebox.z0.toFixed(2)}, ${D.firebox.z1.toFixed(2)});
const float FB_XOPEN = ${D.firebox.xOpen.toFixed(2)};
const float FB_XBACK = ${D.firebox.xBack.toFixed(2)};

const vec4 SG = vec4(${D.sightGlass.y0.toFixed(2)}, ${D.sightGlass.y1.toFixed(2)}, ${D.sightGlass.z0.toFixed(2)}, ${D.sightGlass.z1.toFixed(2)});
const float SG_XOPEN = ${D.sightGlass.xOpen.toFixed(2)};
const float SG_XBACK = ${D.sightGlass.xBack.toFixed(2)};

vec4 overInk(vec4 top, vec4 under) {
  return top + under * (1.0 - top.a);
}

vec4 inkFor(vec3 seen, float cover) {
  vec3 absorbed = 1.0 - seen;
  float a = max(max(absorbed.r, max(absorbed.g, absorbed.b)), cover);
  return vec4(vec3(a) - absorbed, a);
}

vec3 flameRampLight(float e) {
  vec3 c0 = vec3(0.45, 0.08, 0.03);
  vec3 c1 = vec3(0.84, 0.24, 0.04);
  vec3 c2 = vec3(0.98, 0.54, 0.08);
  vec3 c3 = vec3(1.00, 0.84, 0.26);
  vec3 c4 = vec3(1.00, 0.96, 0.82);
  vec3 col = mix(c0, c1, smoothstep(0.05, 0.30, e));
  col = mix(col, c2, smoothstep(0.30, 0.58, e));
  col = mix(col, c3, smoothstep(0.58, 0.82, e));
  return mix(col, c4, smoothstep(0.82, 1.0, e));
}

vec4 evalFirebox(vec2 vb, float px) {
  float pxZ = px / uCam.w;
  float pxY = px / max(0.25, uCam.x);
  vec3 pOpen = onWallX(vb, FB_XOPEN);
  vec3 pMid = onWallX(vb, (FB_XOPEN + FB_XBACK) * 0.5);

  float openMask = window(pOpen.y, FB.x, FB.y, 0.7 * pxY) * window(pOpen.z, FB.z, FB.w, 0.7 * pxZ);
  float backMask = window(pMid.y, FB.x - 0.5, FB.y + 0.5, 0.8 * pxY) * window(pMid.z, FB.z - 0.5, FB.w + 0.5, 0.8 * pxZ);
  float mask = openMask * backMask;
  if (mask <= 0.001 || uFire <= 0.001) return vec4(0.0);

  float u = clamp((pMid.y - FB.x) / (FB.y - FB.x), 0.0, 1.0);
  float v = clamp((pMid.z - FB.z) / (FB.w - FB.z), 0.0, 1.0);

  // 5 burner jets across y, rising upward in +z with organic curl
  float jets = 0.0;
  for (int i = 0; i < 5; i++) {
    float cy = 0.16 + 0.17 * float(i);
    float wobble = (fbm2(vec2(float(i) * 3.7 + v * 2.2, v * 3.4 - uTime * 3.1)) - 0.5) * 0.09 * (0.3 + v);
    float dy = (u - cy - wobble) / (0.075 + 0.045 * (1.0 - v));
    float h = 0.34 + 0.52 * uFire + 0.08 * sin(float(i) * 2.1 + uTime * 4.2);
    float vz = smoothstep(0.0, 0.08, v) * (1.0 - smoothstep(h * 0.45, h, v));
    jets += exp(-dy * dy * 1.45) * vz;
  }

  float turb = fbm2(vec2(u * 5.2, v * 4.5 - uTime * 3.8));
  float body = jets * (0.72 + 0.42 * turb) * smoothstep(0.0, 0.95, 1.0 - v);
  float hearth = exp(-v * 4.6) * smoothstep(0.0, 0.15, u) * smoothstep(1.0, 0.85, u) * 0.55;
  float energy = clamp((body * 0.72 + hearth) * (0.35 + 0.85 * uFire), 0.0, 1.25);

  if (uLight < 0.5) {
    vec3 darkCol = mix(vec3(0.95, 0.28, 0.04), vec3(1.0, 0.72, 0.18), smoothstep(0.2, 0.75, energy));
    darkCol = mix(darkCol, vec3(1.0, 0.95, 0.80), smoothstep(0.75, 1.15, energy));
    vec3 c = tonemap(darkCol * energy * 1.25 * uFire * mask, 1.15);
    float a = max(c.r, max(c.g, c.b));
    return vec4(c, a);
  }

  // Light theme: saturated flame ink faded once by uFire, axis-weighted
  float e = 1.0 - exp(-1.6 * energy);
  vec3 seen = flameRampLight(e);
  float alpha = 0.94 * smoothstep(0.03, 0.48, e) + 0.05 * smoothstep(0.6, 0.95, e);
  vec4 flameInk = vec4(seen * alpha, alpha);
  return flameInk * (uFire * mask);
}

vec4 evalSightGlass(vec2 vb, float px) {
  float pxZ = px / uCam.w;
  float pxY = px / max(0.25, uCam.x);
  vec3 pOpen = onWallX(vb, SG_XOPEN);
  vec3 pBack = onWallX(vb, SG_XBACK);

  float openMask = window(pOpen.y, SG.x, SG.y, 0.65 * pxY) * window(pOpen.z, SG.z, SG.w, 0.65 * pxZ);
  float backMask = window(pBack.y, SG.x - 0.3, SG.y + 0.3, 0.7 * pxY) * window(pBack.z, SG.z - 0.3, SG.w + 0.3, 0.7 * pxZ);
  float mask = openMask * backMask;
  if (mask <= 0.001) return vec4(0.0);

  float u = clamp((pBack.y - SG.x) / (SG.y - SG.x), 0.0, 1.0);
  float zNorm = (pBack.z - SG.z) / (SG.w - SG.z);
  float wave = 0.008 * uFire * sin(u * 12.0 + uTime * 5.0);
  float waterTop = uLevel + wave;

  float inWater = 1.0 - smoothstep(waterTop - 0.025, waterTop + 0.025, zNorm);
  float meniscus = exp(-pow((zNorm - waterTop) / 0.022, 2.0));
  float highlight = exp(-pow((u - 0.28) / 0.14, 2.0));

  // Rising micro-bubbles when boiling
  float bub = 0.0;
  if (uFire > 0.04 && inWater > 0.01) {
    for (int i = 0; i < 6; i++) {
      float fi = float(i);
      float bx = 0.20 + 0.60 * hash12(vec2(fi, 4.1));
      float speed = 0.35 + 0.45 * uFire;
      float bz = fract(hash12(vec2(fi, 9.7)) + uTime * speed * (0.8 + 0.4 * hash12(vec2(fi, 2.3))));
      float d = length(vec2((u - bx) * 1.4, (zNorm - bz * waterTop) * 4.5));
      bub += (1.0 - smoothstep(0.06, 0.15, d)) * smoothstep(0.0, 0.1, bz);
    }
    bub *= smoothstep(0.04, 0.45, uFire) * inWater;
  }

  // Faint steam mist above water level when firing
  float steam = (1.0 - inWater) * uFire * 0.25 * (0.6 + 0.4 * fbm2(vec2(u * 4.0, zNorm * 5.0 - uTime * 1.6)));

  if (uLight < 0.5) {
    vec3 wCol = mix(vec3(0.18, 0.46, 0.72), vec3(0.42, 0.78, 0.98), highlight * 0.7 + zNorm * 0.2);
    vec3 col = wCol * (0.55 * inWater + 0.65 * meniscus) + vec3(0.75, 0.92, 1.0) * (bub * 0.45 + steam * 0.5);
    col = tonemap(col * mask, 1.1);
    return vec4(col, max(col.r, max(col.g, col.b)));
  }

  vec3 waterSeen = mix(vec3(0.24, 0.52, 0.76), vec3(0.72, 0.88, 0.98), highlight * 0.55 + bub * 0.4);
  waterSeen = mix(waterSeen, vec3(0.86, 0.94, 0.99), meniscus * 0.6);
  float wa = (0.76 * inWater + 0.22 * meniscus) * mask;
  vec4 wInk = vec4(waterSeen * wa, wa);
  vec4 sInk = vec4(vec3(0.82, 0.88, 0.94) * (steam * mask), steam * mask * 0.55);
  return overInk(wInk, sInk);
}

void main() {
  vec2 vb = viewOf(gl_FragCoord.xy);
  float px = pixelOf();
  vec4 fb = evalFirebox(vb, px);
  vec4 sg = evalSightGlass(vb, px);
  vec4 outCol = overInk(fb, sg);
  outCol.rgb = min(outCol.rgb, vec3(outCol.a));
  float n = (hash12(gl_FragCoord.xy + fract(uTime * 0.61) * 91.0) + hash12(gl_FragCoord.yx * 1.37 + fract(uTime * 0.37) * 57.0) - 1.0) / 255.0;
  outCol = max(outCol + n * smoothstep(0.0, 1.5 / 255.0, outCol.a), 0.0);
  outCol.rgb = min(outCol.rgb, vec3(outCol.a));
  gl_FragColor = outCol;
}
`;

const canvas = stage.querySelector(".rk-gl");
const layer = glLayer({
  canvas,
  fragment: FRAGMENT,
  view: [D.W, D.H],
  camera: D.camera,
  uniforms: ["uFire", "uLevel"],
  fixed: { uLight: LIGHT },
});
if (layer) stage.setAttribute("data-gl", "");

// ============================================================================
// STATE, SPRINGS & INTERACTION
// ============================================================================
let pTarget = D.initialBar;
let pNow = D.initialBar;
let fireEnv = { x: rankineAt(D.initialBar).fire, v: 0 };
let selected = null;
let apart = false;
let apartAt = 0;

const springs = {};
const pending = {};
for (const id of D.stagger) {
  springs[id] = { x: 0, v: 0 };
  pending[id] = null;
}

let pumpAngle = 0;
let turbineAngle = 0;
let fanAngle = 0;

let clock = 0;
let last = 0;
let frame = 0;
let visible = false;
let touring = !still.matches;
let idleTimer = 0;
let lastOrderSig = "";
let dragging = false;

function scheduleApart(open) {
  apart = open;
  apartBtn.setAttribute("data-active", String(open));
  apartLabel.textContent = open ? "Assemble" : "Open rig";
  const seq = open ? D.stagger.slice(0, -1) : D.stagger.slice(0, -1).reverse();
  const target = open ? 1 : 0;
  const changing = seq.filter((id) => {
    pending[id] = null;
    return Math.abs(springs[id].x - target) > 1e-4 || Math.abs(springs[id].v) > 1e-4;
  });
  changing.forEach((id, i) => {
    pending[id] = { value: target, at: clock + i * D.spring.stagger };
  });
  apartAt = clock;
  announce(open ? "Rig opened to inspect internals" : "Rig assembled");
  run();
}

function selectStage(id) {
  selected = selected === id ? null : id;
  if (selected) stage.setAttribute("data-focus", selected);
  else stage.removeAttribute("data-focus");

  for (const el of allItems) {
    if (selected && el.dataset.piece === selected) el.setAttribute("data-on", "true");
    else el.removeAttribute("data-on");
  }
  for (const btn of partBtns) {
    btn.setAttribute("data-on", String(btn.dataset.part === selected));
  }
  if (selected) announce(D.pieces[selected].say);
  else announce("Full Rankine cycle");
  updateReadout(rankineAt(pNow));
}

let announceTimer = 0;
function announce(msg) {
  if (!liveRegion) return;
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => {
    liveRegion.textContent = msg;
  }, 120);
}

function updateReadout(st) {
  let text;
  if (selected) {
    const s = st.states.find((entry) => entry.id === selected);
    if (selected === "pump") text = `1→2 pump · ${st.pBar.toFixed(1)} bar · w_p ${st.wp.toFixed(1)} kJ/kg`;
    else if (selected === "boiler") text = `2→3 boiler · ${st.pBar.toFixed(1)} bar · ${s.T.toFixed(0)} °C · q_in ${st.qIn.toFixed(0)} kJ/kg`;
    else if (selected === "turbine") text = `3→4 turbine · ${Math.round(st.turbineRpm)} rpm · w_t ${st.wt.toFixed(0)} kJ/kg`;
    else text = `4→1 condenser · ${st.pCond.toFixed(2)} bar · q_out ${st.qOut.toFixed(0)} kJ/kg`;
  } else if (st.pBar < 0.2) {
    text = `standby · 0.0 bar · 22 °C · burner off`;
  } else {
    text = `cycle · ${st.pBar.toFixed(1)} bar · η ${(st.eta * 100).toFixed(1)}% · ${Math.round(st.powerW)} W`;
  }
  if (readout.textContent !== text) readout.textContent = text;
}

function describeValue(st) {
  stage.setAttribute("aria-valuenow", String(Math.round(st.pBar)));
  stage.setAttribute("aria-valuetext", `Boiler at ${st.pBar.toFixed(1)} bar, thermal efficiency ${(st.eta * 100).toFixed(1)} percent, output ${Math.round(st.powerW)} watts`);
}

function stepSprings(dt, calm) {
  let active = false;
  for (const id of D.stagger) {
    const p = pending[id];
    if (p && clock >= p.at) {
      springs[id].target = p.value;
      pending[id] = null;
    } else if (p) {
      active = true;
    }
    const want = springs[id].target ?? (apart ? 1 : 0);
    const sp = springs[id];
    if (calm) {
      sp.x = want;
      sp.v = 0;
      continue;
    }
    if (Math.abs(want - sp.x) > 5e-4 || Math.abs(sp.v) > 5e-4) {
      const sub = D.spring.substeps || 4;
      const h = dt / sub;
      for (let i = 0; i < sub; i++) {
        sp.v += ((want - sp.x) * D.spring.stiffness - sp.v * D.spring.damping) * h;
        sp.x += sp.v * h;
      }
      if (Math.abs(want - sp.x) < 5e-4 && Math.abs(sp.v) < 5e-4) {
        sp.x = want;
        sp.v = 0;
      } else {
        active = true;
      }
    }
  }
  return active;
}

function placeApart() {
  for (const n of nodes) {
    const sh = springs[n.ride].x;
    if (sh === 0) {
      if (n.lastTx) {
        n.el.removeAttribute("transform");
        n.lastTx = "";
      }
    } else {
      const [mx, my, mz] = n.move;
      const tx = translateAlong(D.P, [mx * sh, my * sh, mz * sh]);
      if (tx !== n.lastTx) {
        n.el.setAttribute("transform", tx);
        n.lastTx = tx;
      }
    }
    n.curKey = n.k + n.lift * sh;
  }
  const order = nodes.slice().sort((a, b) => a.curKey - b.curKey);
  const sig = order.map((n) => n.idx).join(",");
  if (sig !== lastOrderSig) {
    lastOrderSig = sig;
    const frag = document.createDocumentFragment();
    for (const n of order) frag.appendChild(n.el);
    itemsGroup.appendChild(frag);
  }
}

function tourAt(t) {
  const seg = (t % 14) / 14;
  if (seg < 0.25) return 20 + 20 * smooth(0, 0.25, seg);
  if (seg < 0.50) return 40 - 34 * smooth(0.25, 0.50, seg);
  if (seg < 0.75) return 6 + 14 * smooth(0.50, 0.75, seg);
  return 20;
}

function drawScene(st, calm) {
  // Throttle carriage
  const tx = D.throttle.x0 + (st.pBar / 40) * D.throttle.span;
  throttleEl.setAttribute("transform", translateAlong(D.P, [tx, 0, 0]));

  // Dial needles
  pNeedleEl.setAttribute("d", needlePath(D.boilGauge, st.pBar));
  etaNeedleEl.setAttribute("d", needlePath(D.etaGauge, st.eta * 100));

  // Pump crank & sliding plunger
  const pin = iso([-91, D.pump.cy + 6.2 * Math.cos(pumpAngle), D.pump.cz + 6.2 * Math.sin(pumpAngle)], D.P);
  crankPinEl.setAttribute("cx", pin[0].toFixed(1));
  crankPinEl.setAttribute("cy", pin[1].toFixed(1));
  const strokeOut = 0.5 * (1 - Math.cos(pumpAngle)) * D.pump.stroke;
  plungerEl.setAttribute("transform", translateAlong(D.P, [-strokeOut, 0, 0]));

  // Spinning turbine rotor, flywheel & condenser fan
  rotorEl.setAttribute("d", spokesPath(D.turbine.F, 2.2, 5.4, D.turbine.rotorR - 1.5, 18, turbineAngle, 0.35));
  fwSpokesEl.setAttribute("d", spokesPath(D.turbine.F, -25.5, 4.5, D.turbine.fwR - 4.2, 6, turbineAngle, 0));
  const fanF = { o: [D.condenser.cx, D.condenser.cy, 56], a: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] };
  condFanEl.setAttribute("d", spokesPath(fanF, 0, 4.2, 14.8, 6, fanAngle, 0.28));

  // Status LED & CSS fire warmth
  ledEl.setAttribute("data-tone", st.pBar > 0.2 ? "lit" : "lo");
  stage.style.setProperty("--rk-fire", fireEnv.x.toFixed(3));
  coldBtn.setAttribute("data-active", String(pTarget < 0.2));
  coldLabel.textContent = pTarget < 0.2 ? "Resume (20 bar)" : "Standby (0 bar)";

  // SVG fallback water column height
  if (fbWaterEl) {
    const lvlZ = D.sightGlass.z0 + st.waterLevel * (D.sightGlass.z1 - D.sightGlass.z0);
    const x = D.sightGlass.xBack + 0.3;
    const p0 = iso([x, D.sightGlass.y0, D.sightGlass.z0], D.P);
    const p1 = iso([x, D.sightGlass.y1, D.sightGlass.z0], D.P);
    const p2 = iso([x, D.sightGlass.y1, lvlZ], D.P);
    const p3 = iso([x, D.sightGlass.y0, lvlZ], D.P);
    fbWaterEl.setAttribute("d", `M${p0[0].toFixed(1)} ${p0[1].toFixed(1)}L${p1[0].toFixed(1)} ${p1[1].toFixed(1)}L${p2[0].toFixed(1)} ${p2[1].toFixed(1)}L${p3[0].toFixed(1)} ${p3[1].toFixed(1)}Z`);
  }

  // WebGL shader draw
  if (layer) {
    layer.draw({ uFire: fireEnv.x, uLevel: st.waterLevel }, calm ? 0.8 : clock);
  }

  placeApart();
  updateReadout(st);
}

function tick(now) {
  const dt = last ? Math.min((now - last) / 1000, 1 / 30) : 1 / 60;
  last = now;
  clock += dt;
  const calm = still.matches;

  if (touring) {
    pTarget = tourAt(clock);
  }

  const prevP = pNow;
  pNow = calm ? pTarget : pNow + (pTarget - pNow) * (1 - Math.exp(-dt / 0.24));
  if (Math.abs(pTarget - pNow) < 0.02) pNow = pTarget;

  const st = rankineAt(pNow);
  const fireMoving = settle(fireEnv, st.fire, dt, 0.28, calm);
  const springsMoving = stepSprings(dt, calm);

  if (!calm) {
    turbineAngle += (st.turbineRpm * Math.PI * 2 / 60) * dt * 0.22;
    pumpAngle += (st.pumpRpm * Math.PI * 2 / 60) * dt;
    fanAngle += (st.fanRpm * Math.PI * 2 / 60) * dt * 0.35;
  }

  drawScene(st, calm);

  const running = st.pBar > 0.05 || fireEnv.x > 1e-3;
  const settled = !touring && !springsMoving && !fireMoving && pNow === pTarget && !running;
  if (Math.abs(prevP - pNow) > 0.25 && !touring) describeValue(st);
  frame = visible && !settled ? requestAnimationFrame(tick) : 0;
}

function run() {
  if (!frame && visible) {
    last = 0;
    frame = requestAnimationFrame(tick);
  }
}

function steer(nextBar) {
  touring = false;
  pTarget = clamp(nextBar, 0, 40);
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    touring = !still.matches;
    clock = 0;
    run();
  }, 3600);
  describeValue(rankineAt(pTarget));
  run();
}

function barFromPointer(ev) {
  const box = frontSvg.getBoundingClientRect();
  const frac = clamp(((ev.clientX - box.left) / box.width - 0.14) / 0.72, 0, 1);
  return frac * 40;
}

// Pointer controls: click stage assembly to select; drag across stage to dial boiler pressure
let downAt = null;
stage.addEventListener("pointerdown", (ev) => {
  if (ev.button !== 0) return;
  downAt = [ev.clientX, ev.clientY];
  dragging = false;
  stage.setPointerCapture(ev.pointerId);
});

stage.addEventListener("pointermove", (ev) => {
  if (!downAt) return;
  const dist = Math.hypot(ev.clientX - downAt[0], ev.clientY - downAt[1]);
  if (dist > 5 || dragging) {
    dragging = true;
    steer(barFromPointer(ev));
  }
});

stage.addEventListener("pointerup", (ev) => {
  if (stage.hasPointerCapture(ev.pointerId)) stage.releasePointerCapture(ev.pointerId);
  if (!dragging && downAt) {
    const it = ev.target.closest?.(".it");
    const piece = it?.dataset.piece;
    if (piece && D.stageOrder.includes(piece)) {
      touring = false;
      selectStage(piece);
    }
  }
  downAt = null;
  dragging = false;
});

stage.addEventListener("pointercancel", (ev) => {
  if (stage.hasPointerCapture(ev.pointerId)) stage.releasePointerCapture(ev.pointerId);
  downAt = null;
  dragging = false;
});

// Keyboard controls
stage.addEventListener("keydown", (ev) => {
  const step = ev.shiftKey ? 5 : 2;
  if (ev.key === "ArrowRight" || ev.key === "ArrowUp") {
    ev.preventDefault();
    steer(pTarget + step);
  } else if (ev.key === "ArrowLeft" || ev.key === "ArrowDown") {
    ev.preventDefault();
    steer(pTarget - step);
  } else if (ev.key === "Home") {
    ev.preventDefault();
    steer(0);
  } else if (ev.key === "End") {
    ev.preventDefault();
    steer(40);
  } else if (ev.key === " ") {
    ev.preventDefault();
    touring = false;
    scheduleApart(!apart);
  } else if (ev.key === "Escape") {
    ev.preventDefault();
    if (selected) selectStage(selected);
    if (apart) scheduleApart(false);
    steer(D.initialBar);
  } else if (["1", "2", "3", "4"].includes(ev.key)) {
    ev.preventDefault();
    touring = false;
    selectStage(D.stageOrder[Number(ev.key) - 1]);
  } else if (ev.key === "0") {
    ev.preventDefault();
    if (selected) selectStage(selected);
  }
});

stage.addEventListener("focus", () => {
  describeValue(rankineAt(pNow));
});

apartBtn.addEventListener("click", () => {
  touring = false;
  scheduleApart(!apart);
});

coldBtn.addEventListener("click", () => {
  steer(pTarget < 0.2 ? D.initialBar : 0);
});

for (const btn of partBtns) {
  btn.addEventListener("click", () => {
    touring = false;
    selectStage(btn.dataset.part);
  });
}

new IntersectionObserver(
  (entries) => {
    visible = entries[entries.length - 1].isIntersecting;
    if (visible) run();
    else if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  },
  { rootMargin: "120px 0px" },
).observe(stage);

if (still.matches) {
  touring = false;
  drawScene(rankineAt(pNow), true);
}
