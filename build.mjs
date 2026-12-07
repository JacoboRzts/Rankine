import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as k from "./kit/iso-kit.mjs";
import * as G from "./kit/lathe.mjs";
import { tubePieces, tubeSvg, crossingsOf } from "./kit/tube.mjs";
import * as A from "./kit/audit.mjs";
import { glCamera } from "./kit/gl.mjs";
import { kitScript, glScript } from "./kit/inline-kit.mjs";
import { rankineAt } from "./model.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const THEME = process.argv.includes("--light") ? "light" : "dark";
const DEG = Math.PI / 180;

const W = 760;
const H = 520;
const AZIMUTH = 46;
const ELEVATION = 31;

// Baseplate & bench dimensions
const PLATE = { x: -162, y: -112, w: 324, d: 224, r: 10 };
const PLATE_H = 14;
const FOOT_H = 7;

// Station anchors
const BX = -90;
const BY = -48;
const R_BOIL = 28;
const FIREBOX_H = 28;

const PX = -82;
const PY = 52;

const TX = 74;
const TY = -34;
const TZ = 44;

const CX = 79;
const CY = 52;
const HOTWELL = [26, 52];

// Throttle ruler track (0..40 bar)
const STRIP = { x: -120, y: 90, w: 160, d: 9, r: 1.5 };
const THROTTLE_X0 = STRIP.x + 6;
const THROTTLE_X1 = STRIP.x + STRIP.w - 6;
const THROTTLE_SPAN = THROTTLE_X1 - THROTTLE_X0;
const INITIAL_BAR = 20;

const P = k.fitProjection(
  [
    ...k.boxCorners(PLATE, -PLATE_H - FOOT_H, 0),
    [BX - 34, BY - 34, 152],
    [BX + 34, BY + 34, 152],
    [TX + 62, TY - 58, 84],
    [CX + 40, CY + 28, 72],
  ],
  W,
  H,
  { pad: 24, headroom: 10, azimuth: AZIMUTH, elevation: ELEVATION },
);
const V = G.viewOf(P);
const KS = G.scaleOf(P);
const at = (point) => k.iso(point, P);
const S = (paths, style) => k.solidSvg(paths, style);
const Ln = (d, style) => k.lineSvg(d, style);
const Dots = (points, style) => k.dotsSvg(points, style);
const FADE = [0.04, 0.42];
const Faded = (list, style) => k.fadedSvg(list, style);
const byDepth = (points) => [...points].sort((a, b) => k.depthOf([a[0], a[1], 0], P) - k.depthOf([b[0], b[1], 0], P));

// Explode assemblies (ride) & thermodynamic stages (piece)
// Piping leaves first (+56), followed by covers/domes (+28..+34) so nothing collides at rest, apart, or mid-flight.
const PIECES = {
  base: { name: "Bench base & controls", say: "", move: [0, 0, 0] },
  pump: { name: "Feedwater pump", say: "1→2 pump · compresses liquid · 2.5 kJ/kg", move: [0, 0, 0] },
  boiler: { name: "Boiler & firebox", say: "2→3 boiler · boils & superheats steam", move: [0, 0, 0] },
  turbine: { name: "Steam turbine", say: "3→4 turbine · expands steam to shaft work", move: [0, 0, 0] },
  condenser: { name: "Condenser & hotwell", say: "4→1 condenser · rejects heat to liquid", move: [0, 0, 0] },
  piping: { name: "Closed-loop pipework", say: "", move: [0, 0, 56] },
  fanHood: { name: "Fan shroud", say: "", move: [0, 0, 34] },
  pumpCover: { name: "Valve chest cap", say: "", move: [0, 0, 30] },
  boilerDome: { name: "Steam dome & safety valve", say: "", move: [0, 0, 28] },
  turbineHood: { name: "Upper turbine casing", say: "", move: [0, 0, 32] },
};

const STAGGER = ["piping", "fanHood", "pumpCover", "boilerDome", "turbineHood", "base"];
const SPRING = { stagger: 0.045, stiffness: 64, damping: 14.2, substeps: 4 };
const R = A.recorder(P, { order: STAGGER, spring: SPRING });
const { items, nameFor } = R;
const record = R.solid;

function put(piece, ref, svg, { bias = 0, ride, move, shapes = [], name, route, chunk, layer = "front" } = {}) {
  const r = ride ?? piece;
  const mv = move ?? PIECES[r].move;
  return R.put({ piece, ride: r, at: ref, bias, svg, move: mv, shapes, name: name ?? nameFor(`${piece}.item`), route, chunk, layer });
}

function tubeItems(piece, route, r, { name, tone = "hi", bias = 0, ride, move, maxLength = 20, spacing, closed = false, owner, touch, bundle, limp = false, breaks = [], gaps = [], caps = true, ends = [true, true], rims, free = [false, false], layer = "front" } = {}) {
  const rd = ride ?? piece;
  const mv = move ?? PIECES[rd].move;
  const id = nameFor(name ?? `${piece}.tube`);
  R.route(id, route, r, { owner: owner ?? id, touch, bundle, limp, gaps, closed, ends, rims, free, piece, move: mv, ride: rd });
  tubePieces(route, r, P, { maxLength, spacing, closed, breaks, gaps, caps }).forEach((part, index) =>
    put(piece, part.mid, tubeSvg(part, { tone }), { bias, ride: rd, move: mv, name: `${id}:${index}`, route: id, chunk: index, layer, shapes: [A.tube(part.points, part.radii)] }),
  );
  return id;
}

function flangeAt(piece, centre, axis, r, thick, { bolts = 6, tone = "hi", ride, move, bias = 0, name, owner, layer = "front" } = {}) {
  const F = G.frameAlong(centre, axis);
  const id = nameFor(name ?? `${piece}.flange`);
  const paths = G.disc(-thick / 2, thick / 2, r, F, P);
  const faces = [];
  const towards = G.dot3(F.a, V) > 0 ? thick / 2 : -thick / 2;
  if (Math.abs(G.dot3(F.a, V)) > 0.12 && bolts) faces.push(Dots(G.dotsOf(F, towards, r * 0.72, bolts, P, { all: true }), { size: 0.4, tone: "mid" }));
  put(piece, centre, S(paths, { tone }) + faces.join(""), { bias, ride, move, name: id, layer, shapes: [record(A.disc(F, -thick / 2, thick / 2, r, { name: id, owner }))] });
}

function pipe(piece, control, r, { bend = 2.8, tone = "hi", flanges = [true, true], flangeR = 1.5, bands = [], bellows = null, valve = null, ride = "piping", bias = 0, maxLength = 20, spacing, name, touch, breaks = [], gaps: extra = [], free } = {}) {
  const flangeRs = [flangeR].flat().length > 1 ? [flangeR].flat() : [flangeR, flangeR].flat();
  const line = G.fillet(control, Math.max(r * bend, 3), r > 3 ? 20 : 12, { P, tube: r });
  const total = G.pathLength(line);
  const collars = [];
  [[0, -1], [total, 1]].forEach(([along, sign], index) => {
    if (!flanges[index]) return;
    const thick = Math.max(1.0, r * 0.52);
    const tangent = G.tangentAlong(line, along);
    collars.push({ kind: "flange", centre: G.add3(G.pointAlong(line, along), G.mul3(tangent, (-sign * thick) / 2)), tangent, radius: r * flangeRs[index], thick, gap: sign < 0 ? [0, thick] : [total - thick, total] });
  });
  const ring = (along, radius, thick, kind) => collars.push({ kind, centre: G.pointAlong(line, along), tangent: G.tangentAlong(line, along), radius, thick, gap: [along - thick / 2, along + thick / 2] });
  for (const share of bands) ring(total * share, r * 1.2, Math.max(0.9, r * 0.65), "band");
  if (bellows) {
    const [from, to, count] = bellows;
    for (let index = 0; index < count; index++) ring(total * (from + ((to - from) * index) / (count - 1)), r * 1.28, Math.max(0.7, r * 0.32), "bellows");
  }
  const gaps = [...collars.map(({ gap }) => gap), ...extra];
  if (valve) {
    const along = valve[0] > 1 ? valve[0] : total * valve[0];
    gaps.push([along - valve[1] * 2.4, along + valve[1] * 2.4]);
  }
  const owner = tubeItems(piece, line, r, { name: name ?? `${piece}.pipe`, tone, bias, ride, maxLength, spacing: spacing ?? Math.max(0.8, Math.min(2.2, r * 0.2)), touch, gaps, breaks, free, rims: flanges.map((flanged, index) => (flanged ? r * flangeRs[index] : r)) });
  for (const { kind, centre, tangent, radius, thick } of collars)
    flangeAt(piece, centre, tangent, radius, thick, { bolts: kind === "flange" && r > 2.2 ? 6 : 0, tone: kind === "flange" ? tone : "mid", ride, bias, name: `${owner}.${kind}`, owner });
  line.owner = owner;
  return line;
}

function boxAt(piece, plan, z, h, style = {}, { extra = "", inner = "", bias = 0, ride, move, bevel = 0.5, steps = 4, name, owner, ground = false, layer = "front" } = {}) {
  const centre = [plan.x + plan.w / 2, plan.y + plan.d / 2, z + h / 2];
  const id = nameFor(name ?? `${piece}.box`);
  put(piece, centre, S(k.slabOf(plan, z, h, P, steps, bevel), { tone: "hi", ...style, inner }) + extra, {
    bias,
    ride,
    move,
    name: id,
    layer,
    shapes: [record(A.slab(plan, z, h, { name: id, owner, ground }, steps))],
  });
}

function padOn(piece, host, point, outward, a, h, { ride, move, name, tone = "hi", bias = 0.1, owner, ring = false, layer = "front" } = {}) {
  const hosts = [host].flat();
  const inside = (p) => hosts.some((shape) => A.sdf(shape, p) < 0);
  const axis = G.unit3(outward);
  const F = G.frameAlong(point, axis);
  const start = (angle) => {
    let lo = -2.5 * a;
    let hi = h;
    if (!inside(G.pointOf(F, lo, a, angle))) return 0;
    for (let step = 0; step < 40; step++) {
      const mid = (lo + hi) / 2;
      if (inside(G.pointOf(F, mid, a, angle))) lo = mid;
      else hi = mid;
    }
    return hi;
  };
  const low = Math.min(...Array.from({ length: 48 }, (_, index) => start((index / 48) * Math.PI * 2)));
  const id = nameFor(name ?? `${piece}.pad`);
  const face = ring && G.dot3(axis, V) > 0.15 ? Ln(G.circleOf(F, h, a * 0.55, P, 16), { tone: "faint" }) : "";
  put(piece, G.add3(point, G.mul3(axis, h / 2)), S(G.saddleOf(F, a, start, h, P), { tone }) + face, {
    bias,
    ride,
    move,
    name: id,
    layer,
    shapes: [record(A.disc(F, low - 0.05, h, a, { name: id, owner, seated: true, cut: hosts }))],
  });
  return G.add3(point, G.mul3(axis, h));
}

function boss(piece, centre, outward, r, length, { ride, move, tone = "hi", bias = 0.1, name, host, ring = true, owner, layer = "front" } = {}) {
  if (host) return padOn(piece, host, centre, outward, r, length, { ride, move, tone, bias, name: name ?? `${piece}.boss`, ring, owner, layer });
  const F = G.frameAlong(centre, outward);
  const id = nameFor(name ?? `${piece}.boss`);
  put(piece, G.add3(centre, G.mul3(F.a, length / 2)), S(G.disc(0, length, r, F, P), { tone }) + (ring && G.dot3(F.a, V) > 0.15 ? Ln(G.circleOf(F, length, r * 0.55, P, 16), { tone: "faint" }) : ""), {
    bias,
    ride,
    move,
    name: id,
    layer,
    shapes: [record(A.disc(F, 0, length, r, { name: id, owner }))],
  });
  return G.add3(centre, G.mul3(F.a, length));
}

function valveOn(piece, line, share, r, { ride = "piping", tone = "hi", name, side = [0, 0, 1] } = {}) {
  const total = G.pathLength(line);
  const along = share > 1 ? share : total * share;
  const centre = G.pointAlong(line, along);
  const tangent = G.tangentAlong(line, along);
  const F = G.frameAlong(centre, tangent);
  const body = r * 1.85;
  const id = nameFor(name ?? `${line.owner}.valve`);
  const owner = line.owner;
  const crown = body * 1.08;
  const bulge = (x) => r * 1.45 + (crown - r * 1.45) * Math.sqrt(Math.max(0, 1 - (x / (r * 1.6)) ** 2));
  const bulgeSlope = (x) => {
    if (Math.abs(x) >= r * 1.6 - 1e-9) return 0;
    const t = Math.max(-0.995, Math.min(0.995, x / (r * 1.6)));
    return (-(crown - r * 1.45) * t) / (r * 1.6 * Math.sqrt(1 - t * t));
  };
  const meridian = [
    [-r * 2.4, 0],
    [-r * 2.4, r * 1.45],
    ...Array.from({ length: 17 }, (_, index) => {
      const x = r * 1.6 * Math.sin(((index - 8) / 8) * (Math.PI / 2));
      return [x, bulge(x), index && index < 16 ? 1 : 0];
    }),
    [r * 2.4, r * 1.45],
    [r * 2.4, 0],
  ];
  put(
    piece,
    centre,
    S(G.lathe(meridian, F, P, { steps: 36, smooth: { slope: bulgeSlope, rows: 3 } }), { tone }) +
      Dots([...G.dotsOf(F, -r * 2.4, r * 1.18, 6, P, { all: true }), ...G.dotsOf(F, r * 2.4, r * 1.18, 6, P, { all: true })], { size: 0.38, tone: "mid" }),
    { ride, name: id, shapes: [record(A.body(F, meridian, { name: id, owner }))] },
  );
  const up = G.unit3(side);
  const NF = G.frameAlong(centre, up);
  const s0 = body * 1.08 - 0.25;
  const s1 = body * 1.08 + body * 0.45;
  put(piece, G.add3(centre, G.mul3(up, (s0 + s1) / 2)), S(G.disc(s0, s1, r * 0.48, NF, P), { tone }), { ride, bias: 0.2, name: `${id}.neck`, shapes: [record(A.disc(NF, s0, s1, r * 0.48, { name: `${id}.neck`, owner }))] });
  const w0 = s1;
  const w1 = s1 + 2.2;
  const wMid = (w0 + w1) / 2;
  const WF = G.frameAlong(G.add3(centre, G.mul3(up, wMid)), up);
  put(
    piece,
    G.add3(centre, G.mul3(up, wMid)),
    S(G.ringBand(-1.1, 1.1, r * 1.25, r * 1.8, WF, P, { steps: 32 }), { tone: "hi", crease: "lo" }) +
      Ln(G.spokesOf(WF, 1.1, 0, r * 1.3, 4, P), { tone: "mid" }) +
      S(G.disc(-1.1, 1.3, r * 0.5, WF, P, { steps: 20 }), { tone: "mid" }),
    { ride, bias: 0.35, name: `${id}.wheel`, shapes: [record(A.disc(WF, -1.1, 1.3, r * 1.8, { name: `${id}.wheel`, owner }))] },
  );
}

function dialGauge(piece, cx, cy, z, r, { title = "BAR", max = 40, majorEvery = 5, ticks = 40, ride = "base", needlePart, initialVal = 20, layer = "front" } = {}) {
  const h = 8;
  const top = z + h;
  const id = nameFor(`${piece}.gauge`);
  const F = G.frameOf([cx, cy, z], [0, 0, 1], [1, 0, 0], [0, 1, 0]);
  const sweep = 270 * DEG;
  const startAngle = -135 * DEG;
  const t = k.radialTicks(cx, cy, r - 2.6, ticks, majorEvery, top, [1.2, 2.6], P, startAngle, sweep);
  const svg =
    S(k.cylinder(cx, cy, r, z, h, P, 56, 0.7), { tone: "hi", crease: "lo" }) +
    Ln(k.knurl(cx, cy, r, top - 2.8, top, 72, P, 0.3), { tone: "lo" }) +
    Ln(k.sideArc(cx, cy, r, top - 2.8, P, 36), { tone: "faint" }) +
    Ln(k.ring(cx, cy, r - 2.0, top, P, 56), { tone: "lo" }) +
    Ln(t.minor, { tone: "lo" }) +
    Ln(t.major, { tone: "mid" }) +
    k.faceTextSvg(k.topMatrix([cx, cy + r * 0.42], top, P, "x"), title, { size: 2.3, tone: "mid", anchor: "middle" }) +
    Ln(k.ring(cx, cy, 1.4, top, P, 16), { tone: "mid" });
  const angle = startAngle + (initialVal / max) * sweep;
  const needleD = k.lineOnTop(
    [cx - Math.sin(angle) * 2.6, cy + Math.cos(angle) * 2.6],
    [cx + Math.sin(angle) * (r - 3.6), cy - Math.cos(angle) * (r - 3.6)],
    top + 0.15,
    P,
  );
  const needle = `<path data-part="${needlePart}" class="iso-line" data-tone="lit" data-free="start" d="${needleD}" style="stroke-width:1.15"/>`;
  put(piece, [cx, cy, z + h / 2], svg + needle, { ride, bias: 0.4, name: id, layer, shapes: [record(A.disc(F, 0, h, r, { name: id }))] });
  return { cx, cy, z, top, r, max, startAngle, sweep };
}

// ============================================================================
// 0. BASEPLATE & CONTROLS
// ============================================================================
const BACK_PREFIX = [`<path class="iso-halo" d="${k.haloOf(PLATE, -PLATE_H - FOOT_H, PLATE_H, P)}"/>`];

for (const [fx, fy] of byDepth(k.corners(PLATE, 24))) {
  const fid = nameFor("stand.foot");
  const flange = S(k.cylinder(fx, fy, 7.5, -PLATE_H - FOOT_H, 1.8, P, 28), { tone: "lo" });
  const pad = S(k.cylinder(fx, fy, 5.6, -PLATE_H - FOOT_H + 1.8, FOOT_H - 1.8, P, 28), { tone: "mid" });
  put("base", [fx, fy, -PLATE_H - FOOT_H / 2], flange + pad, {
    ride: "base",
    layer: "back",
    name: fid,
    shapes: [record(A.cylinder(fx, fy, 7.5, -PLATE_H - FOOT_H, FOOT_H, { name: fid, ground: true }))],
  });
}

const plateScrews = k.corners(PLATE, 11);
const plateExtra =
  Ln(k.planOutline(k.insetPlan(PLATE, 5), 0, P), { tone: "lo" }) +
  Ln(plateScrews.map(([x, y]) => k.ring(x, y, 2.2, 0, P, 16)).join(""), { tone: "lo" }) +
  Dots(plateScrews.map(([x, y]) => at([x, y, 0])), { size: 0.48 });
boxAt("base", PLATE, -PLATE_H, PLATE_H, { tone: "mid" }, {
  extra: plateExtra,
  bevel: 1.5,
  steps: 8,
  name: "stand.plate",
  ground: true,
  layer: "back",
});

// Front Throttle Ruler Strip
const ticks = k.topTicks(THROTTLE_X0, THROTTLE_X1, THROTTLE_SPAN / 40, 5, STRIP.y + 0.8, 0.8, [2.0, 3.8], P);
boxAt("base", STRIP, 0, 0.8, { tone: "lo", crease: "none" }, {
  bevel: 0,
  steps: 3,
  name: "base.ruler",
  bias: 0.2,
  extra: Ln(ticks.minor, { tone: "lo" }) + Ln(ticks.major, { tone: "mid" }) + Dots([at([STRIP.x + 2.5, STRIP.y + STRIP.d / 2, 0.8]), at([STRIP.x + STRIP.w - 2.5, STRIP.y + STRIP.d / 2, 0.8])], { size: 0.42 }),
});

// Sliding Throttle Carriage
const throttleX0 = THROTTLE_X0 + (INITIAL_BAR / 40) * THROTTLE_SPAN;
const THROT_PLAN = { x: -7, y: STRIP.y - 0.5, w: 14, d: 10, r: 1.5 };
const throtSvg =
  S(k.slabOf(THROT_PLAN, 0.8, 3.2, P, 3, 0.4), { tone: "hi", crease: "lo" }) +
  S(k.cylinder(0, STRIP.y + STRIP.d / 2, 4.0, 4.0, 4.2, P, 28), { tone: "hi", crease: "lo" }) +
  Ln(k.knurl(0, STRIP.y + STRIP.d / 2, 4.0, 4.0, 8.2, 28, P), { tone: "lo" }) +
  Ln(k.lineOnTop([0, STRIP.y + STRIP.d / 2], [0, STRIP.y + 0.5], 8.2, P), { tone: "lit" }) +
  Dots([at([0, STRIP.y + STRIP.d / 2, 8.2])], { size: 0.45, tone: "lit" });
put("base", [throttleX0, STRIP.y + STRIP.d / 2, 4], `<g data-part="throttle" transform="${k.translateAlong(P, [throttleX0, 0, 0])}">${throtSvg}</g>`, {
  ride: "base",
  bias: 0.8,
  name: "base.throttle",
  shapes: [record(A.slab({ x: throttleX0 - 7, y: STRIP.y - 0.5, w: 14, d: 10, r: 1.5 }, 0.8, 7.4, { name: "base.throttle" }, 3))],
});

// Engraved Label Plate
const LBL = { x: 56, y: 86, w: 86, d: 18, r: 2.5 };
boxAt("base", LBL, 0, 1.0, { tone: "lo", crease: "none" }, {
  bevel: 0,
  steps: 4,
  name: "base.label",
  bias: 0.2,
  extra:
    Ln(k.planOutline(k.insetPlan(LBL, 1.8), 1.0, P, 3), { tone: "faint" }) +
    k.faceTextSvg(k.topMatrix([LBL.x + 12, LBL.y + 8], 1.0, P, "x"), "RANKINE · H2O", { size: 3.1, tone: "mid", anchor: "start" }) +
    Ln(k.lineOnTop([LBL.x + 12, LBL.y + 12.2], [LBL.x + 68, LBL.y + 12.2], 1.0, P), { tone: "lo", free: true }) +
    Ln(k.lineOnTop([LBL.x + 12, LBL.y + 14.6], [LBL.x + 52, LBL.y + 14.6], 1.0, P), { tone: "faint", free: true }) +
    Dots([at([LBL.x + 5, LBL.y + 9, 1.0]), at([LBL.x + LBL.w - 5, LBL.y + 9, 1.0])], { size: 0.44 }),
});

// Control Junction Box
const CBOX = { x: -152, y: 79, w: 24, d: 24, r: 2.5 };
boxAt("base", CBOX, 0, 11, { tone: "mid" }, { bevel: 0.4, steps: 4, name: "base.cbox" });
boxAt("base", k.insetPlan(CBOX, -0.6), 11, 3, { tone: "hi", crease: "lo" }, {
  bevel: 0.4,
  steps: 4,
  name: "base.cbox-lid",
  bias: 0.2,
  extra:
    Ln(k.planOutline(k.insetPlan(CBOX, 2.2), 14, P, 3), { tone: "faint" }) +
    Dots(k.corners(CBOX, 3.5).map(([x, y]) => at([x, y, 14])), { size: 0.42 }) +
    `<circle data-part="led" class="iso-dots" data-tone="lit" cx="${at([CBOX.x + 12, CBOX.y + 12, 14])[0].toFixed(1)}" cy="${at([CBOX.x + 12, CBOX.y + 12, 14])[1].toFixed(1)}" r="1.8"/>`,
});

// ============================================================================
// 1. STAGE 2->3: BOILER & FIREBOX
// ============================================================================
const FBOX_PLINTH = { x: BX - 34, y: BY - 34, w: 68, d: 68, r: 7 };
const FBOX = { x: BX - 32, y: BY - 32, w: 64, d: 64, r: 6 };
boxAt("boiler", FBOX_PLINTH, 0, 6, { tone: "mid" }, { ride: "base", bevel: 0.6, steps: 6, name: "boiler.plinth", layer: "back" });

const ventFace = (z0, z1) =>
  k.pathOf([at([BX - 18, FBOX.y + FBOX.d, z0]), at([BX + 18, FBOX.y + FBOX.d, z0]), at([BX + 18, FBOX.y + FBOX.d, z1]), at([BX - 18, FBOX.y + FBOX.d, z1])], true);
const fboxInner = Ln(k.sideSeam(FBOX, 17, P, 6), { tone: "faint" });
const fboxVents = Ln(ventFace(10, 12.2) + ventFace(15, 17.2) + ventFace(20, 22.2), { tone: "lo" });

const FB_X = FBOX.x + FBOX.w;
const FB_BACK_X = FB_X - 4.5;
const FB_Y0 = BY - 11;
const FB_Y1 = BY + 11;
const FB_Z0 = 9;
const FB_Z1 = 24;

const fbCavityBack = k.pathOf([at([FB_BACK_X, FB_Y0, FB_Z0]), at([FB_BACK_X, FB_Y1, FB_Z0]), at([FB_BACK_X, FB_Y1, FB_Z1]), at([FB_BACK_X, FB_Y0, FB_Z1])], true);
const fbFloor = k.pathOf([at([FB_BACK_X, FB_Y0, FB_Z0]), at([FB_X, FB_Y0, FB_Z0]), at([FB_X, FB_Y1, FB_Z0]), at([FB_BACK_X, FB_Y1, FB_Z0])], true);
const fbJambFar = k.pathOf([at([FB_BACK_X, FB_Y0, FB_Z0]), at([FB_X, FB_Y0, FB_Z0]), at([FB_X, FB_Y0, FB_Z1]), at([FB_BACK_X, FB_Y0, FB_Z1])], true);

const nozzleDots = Array.from({ length: 5 }, (_, i) => at([FB_BACK_X + 1.8, FB_Y0 + 3.5 + i * 3.75, FB_Z0 + 0.6]));
const fbFallbackFlames = Array.from({ length: 5 }, (_, i) => {
  const ny = FB_Y0 + 3.5 + i * 3.75;
  const h = 9 + (i % 2 === 0 ? 1.5 : 3.2);
  const fx = FB_BACK_X + 2.0;
  const outer = k.pathOf([at([fx, ny - 1.4, FB_Z0 + 0.8]), at([fx, ny + 1.4, FB_Z0 + 0.8]), at([fx, ny + 0.4, FB_Z0 + h * 0.65]), at([fx, ny, FB_Z0 + h]), at([fx, ny - 0.4, FB_Z0 + h * 0.65])], true);
  const core = k.pathOf([at([fx, ny - 0.7, FB_Z0 + 1.0]), at([fx, ny + 0.7, FB_Z0 + 1.0]), at([fx, ny, FB_Z0 + h * 0.58])], true);
  return `<path class="rk-fb-flame-outer" d="${outer}"/><path class="rk-fb-flame-core" d="${core}"/>`;
}).join("");

const fbAperture = k.pathOf([at([FB_X, FB_Y0, FB_Z0]), at([FB_X, FB_Y1, FB_Z0]), at([FB_X, FB_Y1, FB_Z1]), at([FB_X, FB_Y0, FB_Z1])], true);
const fireboxCavSvg =
  `<g class="rk-cavity rk-firebox-cav">` +
  `<path class="iso-shade" style="fill:var(--anatomy-shade-0)" d="${fbCavityBack}"/>` +
  `<path class="iso-top" d="${fbFloor}"/>` +
  `<path class="iso-shade" style="fill:var(--anatomy-shade-2)" d="${fbJambFar}"/>` +
  `<path class="iso-line" data-tone="lo" d="${fbAperture}${k.segment([FB_BACK_X, FB_Y0, FB_Z0], [FB_X, FB_Y0, FB_Z0], P)}${k.segment([FB_BACK_X, FB_Y0, FB_Z0], [FB_BACK_X, FB_Y0, FB_Z1], P)}${k.segment([FB_BACK_X, FB_Y0, FB_Z0], [FB_BACK_X, FB_Y1, FB_Z0], P)}"/>` +
  Dots(nozzleDots, { size: 0.65, tone: "mid" }) +
  `<g class="rk-fallback" data-part="fb-flame">${fbFallbackFlames}</g>` +
  `</g>`;

boxAt("boiler", FBOX, 6, FIREBOX_H - 6, { tone: "mid" }, {
  ride: "base",
  bevel: 0.6,
  steps: 6,
  name: "boiler.firebox",
  layer: "back",
  inner: fboxInner,
  extra: fboxVents + fireboxCavSvg,
});

// Firebox front bezel frame in frontSvg
const fbFrameTop = { x: FB_X, y: FB_Y0 - 2.4, w: 1.4, d: FB_Y1 - FB_Y0 + 4.8, r: 0.3 };
const fbFrameBot = { x: FB_X, y: FB_Y0 - 2.4, w: 1.4, d: FB_Y1 - FB_Y0 + 4.8, r: 0.3 };
const fbFrameL = { x: FB_X, y: FB_Y0 - 2.4, w: 1.4, d: 2.4, r: 0.2 };
const fbFrameR = { x: FB_X, y: FB_Y1, w: 1.4, d: 2.4, r: 0.2 };
put(
  "boiler",
  [FB_X + 0.7, BY, (FB_Z0 + FB_Z1) / 2],
  S(k.slabOf(fbFrameBot, FB_Z0 - 2.2, 2.2, P, 2), { tone: "hi" }) +
    S(k.slabOf(fbFrameL, FB_Z0, FB_Z1 - FB_Z0, P, 2), { tone: "hi" }) +
    S(k.slabOf(fbFrameR, FB_Z0, FB_Z1 - FB_Z0, P, 2), { tone: "hi" }) +
    S(k.slabOf(fbFrameTop, FB_Z1, 2.2, P, 2), { tone: "hi" }) +
    Dots([at([FB_X + 1.4, FB_Y0 - 1.2, FB_Z0 - 1.1]), at([FB_X + 1.4, FB_Y1 + 1.2, FB_Z0 - 1.1]), at([FB_X + 1.4, FB_Y0 - 1.2, FB_Z1 + 1.1]), at([FB_X + 1.4, FB_Y1 + 1.2, FB_Z1 + 1.1])], { size: 0.4 }),
  {
    ride: "base",
    bias: 0.5,
    name: "boiler.firebox-bezel",
    shapes: [record(A.box([FB_X, FB_Y0 - 2.4, FB_Z0 - 2.2], [FB_X + 1.4, FB_Y1 + 2.4, FB_Z1 + 2.2], { name: "boiler.firebox-bezel" }))],
  },
);

// Boiler Skirt & Main Drum (bandsOf in back layer, sidesOf per band between rings!)
const BOIL_F = G.frameOf([BX, BY, 0], [0, 0, 1], [1, 0, 0], [0, 1, 0]);
const boilerSkirt = record(A.disc(BOIL_F, 28, 34, 30.2, { name: "boiler.skirt" }));
put(
  "boiler",
  [BX, BY, 31],
  S(G.disc(28, 34, 30.2, BOIL_F, P, { bevel: 0.5 }), { tone: "mid" }) + Dots(G.dotsOf(BOIL_F, 31, 30.2, 18, P, { fade: FADE }), { size: 0.42 }),
  { ride: "base", layer: "back", name: "boiler.skirt", shapes: [boilerSkirt] },
);

const BOIL_BANDS = G.bandsOf([[34, R_BOIL], [100, R_BOIL]], [56, 60, 80, 84], BOIL_F, P, { radius: () => R_BOIL, slope: () => 0, steps: 72 });
const bandSolids = [];
BOIL_BANDS.bands.forEach((b, idx) => {
  if (idx === 1 || idx === 3) {
    const rRing = R_BOIL + 1.4;
    const sh = record(A.disc(BOIL_F, b.s0, b.s1, rRing, { name: `boiler.ring${idx}` }));
    bandSolids.push(sh);
    put(
      "boiler",
      [BX, BY, (b.s0 + b.s1) / 2],
      S(G.disc(b.s0, b.s1, rRing, BOIL_F, P, { bevel: 0.35 }), { tone: "mid" }) + Dots(G.dotsOf(BOIL_F, (b.s0 + b.s1) / 2, rRing, 20, P, { fade: FADE }), { size: 0.4 }),
      { ride: "base", layer: "back", name: `boiler.ring${idx}`, shapes: [sh] },
    );
  } else {
    const sh = record(A.solid(BOIL_F, b.profile, { radius: () => R_BOIL, name: `boiler.drum${idx}` }));
    bandSolids.push(sh);
    const sides = BOIL_BANDS.sidesOf(b.s0, b.s1, { ends: false });
    put(
      "boiler",
      [BX, BY, (b.s0 + b.s1) / 2],
      S(b.paths, { tone: "hi", inner: Ln(b.seam, { tone: "faint" }) }) + Ln(sides.d, { tone: "hi" }),
      { ride: "base", layer: "back", name: `boiler.drum${idx}`, shapes: [sh] },
    );
  }
});

// Sight Glass Assembly
const SG_X0 = -56.5;
const SG_X1 = -52.5;
const SG_Y0 = BY - 3.2;
const SG_Y1 = BY + 3.2;
const SG_Z0 = 49;
const SG_Z1 = 87;
const initialLvlZ = SG_Z0 + rankineAt(INITIAL_BAR).waterLevel * (SG_Z1 - SG_Z0);

padOn("boiler", bandSolids[0], [BX + R_BOIL, BY, 46.5], [1, 0, 0], 5.2, 4.5, { ride: "base", name: "boiler.sg-bot-pad", ring: false });
padOn("boiler", bandSolids[4], [BX + R_BOIL, BY, 89.5], [1, 0, 0], 5.2, 4.5, { ride: "base", name: "boiler.sg-top-pad", ring: false });

const sgBackFace = k.pathOf([at([SG_X0, SG_Y0, SG_Z0]), at([SG_X0, SG_Y1, SG_Z0]), at([SG_X0, SG_Y1, SG_Z1]), at([SG_X0, SG_Y0, SG_Z1])], true);
const sgFbWater = k.pathOf([at([SG_X0 + 0.3, SG_Y0, SG_Z0]), at([SG_X0 + 0.3, SG_Y1, SG_Z0]), at([SG_X0 + 0.3, SG_Y1, initialLvlZ]), at([SG_X0 + 0.3, SG_Y0, initialLvlZ])], true);
const sgCavSvg =
  `<g class="rk-cavity">` +
  `<path class="iso-shade" style="fill:var(--anatomy-shade-0)" d="${sgBackFace}"/>` +
  `<path class="rk-fallback rk-fb-water" data-part="fb-water" d="${sgFbWater}"/>` +
  `</g>`;
// Sight Glass cavity & frame
put("boiler", [SG_X0 - 0.5, BY, (SG_Z0 + SG_Z1) / 2], sgCavSvg, {
  ride: "base",
  layer: "back",
  bias: 0.4,
  name: "boiler.sg-cavity",
  shapes: [record(A.box([SG_X0 - 0.9, SG_Y0 + 0.05, SG_Z0 + 0.05], [SG_X0 - 0.05, SG_Y1 - 0.05, SG_Z1 - 0.05], { name: "boiler.sg-cavity" }))],
});

const sgSideL = { x: SG_X0, y: SG_Y0 - 1.8, w: SG_X1 - SG_X0, d: 1.8, r: 0.3 };
const sgSideR = { x: SG_X0, y: SG_Y1, w: SG_X1 - SG_X0, d: 1.8, r: 0.3 };
const sgCapPlan = { x: SG_X0 - 1.0, y: SG_Y0 - 2.0, w: SG_X1 - SG_X0 + 1.6, d: SG_Y1 - SG_Y0 + 4.0, r: 0.5 };
const sgTicks = Array.from({ length: 7 }, (_, i) => {
  const tz = SG_Z0 + 4 + i * 5;
  return k.segment([SG_X1, SG_Y1, tz], [SG_X1, SG_Y1 - 1.4, tz], P);
}).join("");
put(
  "boiler",
  [(SG_X0 + SG_X1) / 2, BY, (SG_Z0 + SG_Z1) / 2],
  S(k.slabOf(sgCapPlan, SG_Z0 - 4.0, 4.0, P, 2), { tone: "mid" }) +
    S(k.slabOf(sgSideL, SG_Z0, SG_Z1 - SG_Z0, P, 2), { tone: "hi" }) +
    S(k.slabOf(sgSideR, SG_Z0, SG_Z1 - SG_Z0, P, 2), { tone: "hi" }) +
    S(k.slabOf(sgCapPlan, SG_Z1, 4.0, P, 2), { tone: "mid" }) +
    Ln(sgTicks, { tone: "mid", free: "end" }),
  {
    ride: "base",
    bias: 0.6,
    name: "boiler.sg-frame",
    shapes: [
      record(A.box([sgCapPlan.x, sgCapPlan.y, SG_Z0 - 4.0], [sgCapPlan.x + sgCapPlan.w, sgCapPlan.y + sgCapPlan.d, SG_Z0], { name: "boiler.sg-frame", owner: "boiler.sg-frame" })),
      record(A.box([sgSideL.x, sgSideL.y, SG_Z0], [sgSideL.x + sgSideL.w, sgSideL.y + sgSideL.d, SG_Z1], { name: "boiler.sg-frame-l", owner: "boiler.sg-frame" })),
      record(A.box([sgSideR.x, sgSideR.y, SG_Z0], [sgSideR.x + sgSideR.w, sgSideR.y + sgSideR.d, SG_Z1], { name: "boiler.sg-frame-r", owner: "boiler.sg-frame" })),
      record(A.box([sgCapPlan.x, sgCapPlan.y, SG_Z1], [sgCapPlan.x + sgCapPlan.w, sgCapPlan.y + sgCapPlan.d, SG_Z1 + 4.0], { name: "boiler.sg-frame-top", owner: "boiler.sg-frame" })),
    ],
  },
);

// Removable Boiler Crown & Steam Dome (ride: "boilerDome")
const domeFlange = record(A.disc(BOIL_F, 100, 103.5, R_BOIL + 1.5, { name: "boiler.dome-flange" }));
put(
  "boiler",
  [BX, BY, 101.75],
  S(G.disc(100, 103.5, R_BOIL + 1.5, BOIL_F, P, { bevel: 0.5 }), { tone: "mid" }) + Dots(G.dotsOf(BOIL_F, 103.5, R_BOIL + 0.1, 16, P, { fade: FADE }), { size: 0.4 }),
  { ride: "boilerDome", name: "boiler.dome-flange", shapes: [domeFlange] },
);

const domeR = (s) => {
  const u = Math.max(0, Math.min(1, (s - 103.5) / 14));
  return 12 + (R_BOIL - 12) * Math.sqrt(Math.max(0, 1 - u * u));
};
const domeSlope = (s) => {
  const u = Math.max(0, Math.min(0.995, (s - 103.5) / 14));
  return (-(R_BOIL - 12) * u) / (14 * Math.sqrt(1 - u * u));
};
const domeProf = Array.from({ length: 21 }, (_, i) => {
  const s = 103.5 + 14 * Math.sin((i / 20) * (Math.PI / 2));
  return [s, domeR(s), i > 0 && i < 20 ? 1 : 0];
});
const domeHead = record(A.solid(BOIL_F, domeProf, { radius: domeR, name: "boiler.dome-head" }));
put("boiler", [BX, BY, 110.5], S(G.solidOf(domeProf, BOIL_F, P, { smooth: { slope: domeSlope, rows: 5 }, steps: 64 }), { tone: "hi" }), {
  ride: "boilerDome",
  name: "boiler.dome-head",
  shapes: [domeHead],
});

const steamDome = record(A.disc(BOIL_F, 117.5, 135, 12, { name: "boiler.steam-dome" }));
put(
  "boiler",
  [BX, BY, 126],
  S(G.disc(117.5, 135, 12, BOIL_F, P), { tone: "hi", inner: Ln(G.arcOf(BOIL_F, 126, 12, P), { tone: "faint" }) }) +
    S(G.disc(135, 138.5, 13.5, BOIL_F, P, { bevel: 0.4 }), { tone: "mid" }) +
    Dots(G.dotsOf(BOIL_F, 138.5, 11.4, 8, P, { all: true }), { size: 0.4 }),
  {
    ride: "boilerDome",
    bias: 0.2,
    name: "boiler.steam-dome",
    shapes: [steamDome, record(A.disc(BOIL_F, 135, 138.5, 13.5, { name: "boiler.steam-dome-cap", owner: "boiler.steam-dome" }))],
  },
);

const SRV_PAD = padOn("boiler", domeHead, [BX - 15, BY - 12, 113], [0, 0, 1], 4.2, 5.5, { ride: "boilerDome", name: "boiler.srv-pad", ring: false });
const SRV_F = G.frameOf([SRV_PAD[0], SRV_PAD[1], SRV_PAD[2]], [0, 0, 1], [1, 0, 0], [0, 1, 0]);
put(
  "boiler",
  [SRV_PAD[0], SRV_PAD[1], SRV_PAD[2] + 9],
  S(G.disc(0, 5, 3.6, SRV_F, P), { tone: "mid" }) +
    S(G.disc(5, 13, 2.6, SRV_F, P), { tone: "lo" }) +
    [6.5, 8.5, 10.5, 12.5].map((z) => S(G.disc(z, z + 0.9, 3.4, SRV_F, P), { tone: "hi" })).join("") +
    S(G.disc(13.5, 18, 3.2, SRV_F, P, { bevel: 0.4 }), { tone: "hi" }),
  { ride: "boilerDome", bias: 0.3, name: "boiler.srv", shapes: [record(A.disc(SRV_F, 0, 18, 3.6, { name: "boiler.srv" }))] },
);

const STEAM_PORT = padOn("boiler", steamDome, [BX + 12, BY, 126], [1, 0, 0], 6.2, 4.5, { ride: "boilerDome", name: "boiler.steam-port", ring: true });
const FEED_PORT = padOn("boiler", bandSolids[0], [BX, BY + R_BOIL, 45], [0, 1, 0], 4.4, 4.5, { ride: "base", name: "boiler.feed-port", ring: true });

// Boiler Pressure Dial Gauge (on front-left shoulder at 135°, completely clear of feed-line & dome-flange)
const pgDir = G.unit3([-1, 1, 0]);
padOn("boiler", bandSolids[4], [BX + pgDir[0] * R_BOIL, BY + pgDir[1] * R_BOIL, 92], pgDir, 3.2, 4.0, { ride: "base", name: "boiler.pg-boss", ring: false });
const PG_AT = [BX - 31, BY + 31, 96];
put("boiler", [BX - 25, BY + 25, 92], S(G.disc(0, 9.35, 3.2, G.frameAlong([BX + pgDir[0] * (R_BOIL + 3.5), BY + pgDir[1] * (R_BOIL + 3.5), 92], pgDir), P), { tone: "mid" }), {
  ride: "base",
  name: "boiler.pg-arm",
  shapes: [record(A.disc(G.frameAlong([BX + pgDir[0] * (R_BOIL + 3.5), BY + pgDir[1] * (R_BOIL + 3.5), 92], pgDir), 0, 9.35, 3.2, { name: "boiler.pg-arm" }))],
});
put("boiler", [PG_AT[0], PG_AT[1], 92.5], S(k.cylinder(PG_AT[0], PG_AT[1], 3.0, 89, 7.0, P, 20), { tone: "mid" }), {
  ride: "base",
  name: "boiler.pg-neck",
  shapes: [record(A.cylinder(PG_AT[0], PG_AT[1], 3.0, 89, 7.0, { name: "boiler.pg-neck" }))],
});
const BOIL_GAUGE = dialGauge("boiler", PG_AT[0], PG_AT[1], 96, 13.5, { title: "BAR", max: 40, majorEvery: 5, ticks: 40, ride: "base", needlePart: "p-needle", initialVal: INITIAL_BAR });

// Boiler Pressure Sense Tube (clean sweep around -x/-y shoulder into gauge -y port)
const sDir = G.unit3([-0.71, -0.70, 0]);
const PG_SENSE_START = padOn("boiler", bandSolids[4], [BX + sDir[0] * R_BOIL, BY + sDir[1] * R_BOIL, 94], sDir, 1.8, 2.4, { ride: "base", name: "boiler.sense-pad", ring: false });
const PG_SENSE_END = [PG_AT[0], PG_AT[1] - 13.5, 100];
const pgSenseRoute = G.fillet([PG_SENSE_START, G.add3(PG_SENSE_START, [sDir[0] * 16, sDir[1] * 16, 2]), [PG_AT[0], PG_AT[1] - 28, 100], PG_SENSE_END], 8.0, 14, { P, tube: 0.95 });
tubeItems("boiler", pgSenseRoute, 0.95, { ride: "base", tone: "mid", name: "boiler.sense-line", maxLength: 16 });

// ============================================================================
// 2. STAGE 1->2: RECIPROCATING FEEDWATER PLUNGER PUMP
// ============================================================================
const PUMP_BED = { x: -134, y: 28, w: 102, d: 48, r: 5 };
boxAt("pump", PUMP_BED, 0, 4, { tone: "mid" }, { ride: "base", bevel: 0.5, steps: 5, name: "pump.bed" });

const MOT_F = G.frameOf([-126, PY, 17], [1, 0, 0], [0, 1, 0], [0, 0, 1]);
boxAt("pump", { x: -122, y: PY - 7, w: 22, d: 14, r: 2 }, 4, 1.0, { tone: "mid" }, { ride: "base", bevel: 0.2, steps: 3, name: "pump.motor-mount" });
const motProf = [[0, 6], [2, 10.5, 1], [6, 12, 1], [24, 12], [24, 10], [28, 10], [28, 7], [30, 7]];
const motShape = record(A.solid(MOT_F, motProf, { name: "pump.motor" }));
put(
  "pump",
  [-111, PY, 17],
  S(G.solidOf(motProf, MOT_F, P, { steps: 48 }), { tone: "hi" }) + Faded(G.ribsOf(MOT_F, 7, 23, 12, 18, P, { fade: [0.1, 0.55], seams: true }), { tone: "lo" }),
  { ride: "base", name: "pump.motor", shapes: [motShape] },
);
boxAt("pump", { x: -116, y: PY - 5.5, w: 10, d: 11, r: 1.5 }, 29, 5.0, { tone: "mid" }, { ride: "base", bevel: 0.3, steps: 3, name: "pump.motor-jbox" });

const crankShape = record(A.disc(MOT_F, 30, 35, 9.5, { name: "pump.crank" }));
const crankPinAt = (ang) => at([-91, PY + 6.2 * Math.cos(ang), 17 + 6.2 * Math.sin(ang)]);
put(
  "pump",
  [-93.5, PY, 17],
  S(G.disc(30, 35, 9.5, MOT_F, P, { bevel: 0.35 }), { tone: "mid" }) +
    Ln(G.circleOf(MOT_F, 35, 7.2, P, 24), { tone: "faint" }) +
    `<circle data-part="pump-crank" class="iso-dots" data-tone="lit" cx="${crankPinAt(0)[0].toFixed(1)}" cy="${crankPinAt(0)[1].toFixed(1)}" r="1.7"/>`,
  { ride: "base", name: "pump.crank", shapes: [crankShape] },
);

boxAt("pump", { x: -86, y: PY - 7, w: 28, d: 14, r: 2 }, 4, 8.5, { tone: "mid" }, { ride: "base", bevel: 0.35, steps: 3, name: "pump.guide" });

const PLUNGER_STROKE = 7.5;
const GLAND_X = -61.2;
const PLUNGER_F = G.frameOf([GLAND_X, PY, 17], [-1, 0, 0], [0, -1, 0], [0, 0, 1]);
const ROD = G.rodOut(PLUNGER_F, 0, 18, 2.2, P, { stroke: PLUNGER_STROKE, steps: 20 });
const rodSvg = `<clipPath id="rk-plunger-clip"><path data-hold d="${ROD.clip}"/></clipPath><g clip-path="url(#rk-plunger-clip)"><g data-part="pump-plunger">${S(ROD.paths, { tone: "hi", lit: true })}</g></g>`;
put("pump", [-70, PY, 17], rodSvg, {
  ride: "base",
  bias: 0.3,
  name: "pump.plunger",
  shapes: [record(A.slide(PLUNGER_F, 0, 18, 2.2, { name: "pump.plunger" }))],
});

const PUMP_BLK = { x: -58, y: PY - 12, w: 20, d: 24, r: 2.5 };
boxAt("pump", PUMP_BLK, 4, 20, { tone: "hi", crease: "lo" }, { ride: "base", bevel: 0.5, steps: 4, name: "pump.cylinder" });
const GLAND_F = G.frameOf([-58, PY, 17], [-1, 0, 0], [0, -1, 0], [0, 0, 1]);
put(
  "pump",
  [-59.6, PY, 17],
  S(G.disc(0, 3.2, 4.0, GLAND_F, P, { bevel: 0.3 }), { tone: "mid" }) + Ln(G.circleOf(GLAND_F, 3.2, 2.6, P, 18), { tone: "faint" }),
  { ride: "base", bias: 0.2, name: "pump.gland", shapes: [record(A.disc(GLAND_F, 0, 3.2, 4.0, { name: "pump.gland" }))] },
);

boxAt("pump", { x: -57, y: PY - 11, w: 18, d: 22, r: 2 }, 24, 4, { tone: "mid" }, {
  ride: "pumpCover",
  bevel: 0.4,
  steps: 3,
  name: "pump.cap",
  extra: Dots(k.corners({ x: -57, y: PY - 11, w: 18, d: 22, r: 2 }, 2.5).map(([x, y]) => at([x, y, 28])), { size: 0.4 }),
});
for (const cx of [-52, -44]) {
  const cname = nameFor("pump.check-nut");
  put("pump", [cx, PY, 30.5], S(k.cylinder(cx, PY, 2.6, 28, 4.5, P, 20, 0.4), { tone: "hi" }), {
    ride: "pumpCover",
    bias: 0.25,
    name: cname,
    shapes: [record(A.cylinder(cx, PY, 2.6, 28, 4.5, { name: cname }))],
  });
}

const PUMP_SUCT = boss("pump", [-38, PY, 14], [1, 0, 0], 4.4, 3.0, { ride: "base", name: "pump.suction-boss" });
const PUMP_DISC = boss("pump", [-48, PY - 12, 18], [0, -1, 0], 4.2, 3.0, { ride: "base", name: "pump.disch-boss" });

// ============================================================================
// 3. STAGE 3->4: CUTAWAY STEAM TURBINE & DYNAMOMETER
// ============================================================================
boxAt("turbine", { x: TX - 26, y: TY - 10, w: 52, d: 20, r: 3 }, 0, 22, { tone: "mid" }, { ride: "base", bevel: 0.5, steps: 4, name: "turbine.pedestal-front" });
boxAt("turbine", { x: TX - 18, y: TY - 58, w: 36, d: 34, r: 3 }, 0, 25.5, { tone: "mid" }, { ride: "base", bevel: 0.5, steps: 4, name: "turbine.pedestal-rear" });

const TURB_F = G.frameOf([TX, TY, TZ], [0, 1, 0], [1, 0, 0], [0, 0, 1]);
boxAt("turbine", { x: TX - 26, y: TY - 10, w: 52, d: 20, r: 3 }, 22, 3.5, { tone: "mid" }, { ride: "base", bevel: 0.4, steps: 3, name: "turbine.cradle-floor" });
boxAt("turbine", { x: TX - 26, y: TY - 10, w: 52, d: 5, r: 2 }, 25.5, 18.5, { tone: "mid" }, { ride: "base", bevel: 0.3, steps: 3, name: "turbine.cradle-back" });
boxAt("turbine", { x: TX - 26, y: TY - 5, w: 7, d: 15, r: 1.5 }, 25.5, 18.5, { tone: "mid" }, {
  ride: "base",
  bevel: 0.3,
  steps: 2,
  name: "turbine.cheek-l",
  extra: Dots([at([TX - 22.5, TY + 2, 44])], { size: 0.4 }),
});
boxAt("turbine", { x: TX + 19, y: TY - 5, w: 7, d: 15, r: 1.5 }, 25.5, 18.5, { tone: "mid" }, {
  ride: "base",
  bevel: 0.3,
  steps: 2,
  name: "turbine.cheek-r",
  extra: Dots([at([TX + 22.5, TY + 2, 44])], { size: 0.4 }),
});

put(
  "turbine",
  [TX, TY - 3.5, TZ],
  `<g class="rk-cavity">` + S(G.disc(-5, -2.2, 18.0, TURB_F, P, { steps: 48 }), { tone: "lo" }) + Ln(G.circleOf(TURB_F, -2.2, 16.5, P, 40), { tone: "faint" }) + `</g>`,
  { ride: "base", bias: 0.2, name: "turbine.stator", shapes: [record(A.disc(TURB_F, -5, -2.2, 18.0, { name: "turbine.stator" }))] },
);

const ROTOR_R = 16.0;
const rotorBladesAt = (ang) => G.spokesOf(TURB_F, 2.2, 5.4, ROTOR_R - 1.5, 18, P, { phase: ang, sweep: 0.35 });
const rotorSvg =
  S(G.ringBand(-1.5, 2.2, ROTOR_R - 1.5, ROTOR_R + 0.5, TURB_F, P, { steps: 48 }), { tone: "hi", crease: "lo" }) +
  Ln(G.circleOf(TURB_F, 2.2, ROTOR_R - 1.5, P, 48), { tone: "lo" }) +
  `<path data-part="turbine-rotor" class="iso-line" data-tone="lit" d="${rotorBladesAt(0)}" style="stroke-width:1.05"/>` +
  S(G.disc(-2.2, 2.2, 5.4, TURB_F, P, { steps: 28, bevel: 0.35 }), { tone: "hi" }) +
  Ln(G.circleOf(TURB_F, 2.2, 5.4, P, 28), { tone: "lo" });
put("turbine", [TX, TY + 0.5, TZ], rotorSvg, {
  ride: "base",
  bias: 0.5,
  name: "turbine.rotor",
  shapes: [record(A.disc(TURB_F, -2.2, 2.8, ROTOR_R + 0.5, { name: "turbine.rotor" }))],
});

const hoodWallL = { x: TX - 26, y: TY - 10, w: 7, d: 20, r: 1.5 };
const hoodWallR = { x: TX + 19, y: TY - 10, w: 7, d: 20, r: 1.5 };
const hoodRoof = { x: TX - 26, y: TY - 10, w: 52, d: 20, r: 3 };
boxAt("turbine", hoodWallL, TZ, 18, { tone: "hi" }, { ride: "turbineHood", bevel: 0.3, steps: 2, name: "turbine.hood-l" });
boxAt("turbine", hoodWallR, TZ, 18, { tone: "hi" }, { ride: "turbineHood", bevel: 0.3, steps: 2, name: "turbine.hood-r" });
boxAt("turbine", hoodRoof, TZ + 18, 7, { tone: "hi", crease: "lo" }, { ride: "turbineHood", bevel: 0.5, steps: 4, bias: 0.8, name: "turbine.hood-top" });
const TURB_INLET_BOSS = boss("turbine", [TX, TY, TZ + 25], [0, 0, 1], 6.0, 4.0, { ride: "turbineHood", name: "turbine.inlet-boss" });
const TURB_EXH_BOSS = boss("turbine", [TX + 26, TY, 35], [1, 0, 0], 7.6, 4.0, { ride: "base", name: "turbine.exh-boss" });

put("turbine", [TX, TY - 12, TZ], S(G.disc(-14, -10, 3.0, TURB_F, P, { steps: 20 }), { tone: "hi" }), {
  ride: "base",
  name: "turbine.shaft-front",
  shapes: [record(A.disc(TURB_F, -14, -10, 3.0, { name: "turbine.shaft-front" }))],
});
boxAt("turbine", { x: TX - 8, y: TY - 22, w: 16, d: 8, r: 1.5 }, 25.5, 22.5, { tone: "mid" }, { ride: "base", bevel: 0.35, steps: 3, name: "turbine.bearing" });
put("turbine", [TX, TY - 23.5, TZ], S(G.disc(-25, -22, 3.0, TURB_F, P, { steps: 20 }), { tone: "hi" }), {
  ride: "base",
  name: "turbine.shaft-mid",
  shapes: [record(A.disc(TURB_F, -25, -22, 3.0, { name: "turbine.shaft-mid" }))],
});

const FW_R = 18;
const fwSpokesAt = (ang) => G.spokesOf(TURB_F, -25.5, 4.5, FW_R - 4.2, 6, P, { phase: ang });
put(
  "turbine",
  [TX, TY - 28, TZ],
  S(G.ringBand(-30.5, -25.5, FW_R - 4.2, FW_R, TURB_F, P, { steps: 48, bevel: 0.4 }), { tone: "hi", crease: "lo" }) +
    `<path data-part="flywheel-spokes" class="iso-line" data-tone="hi" d="${fwSpokesAt(0)}" style="stroke-width:1.4"/>` +
    S(G.disc(-31, -25, 4.8, TURB_F, P, { steps: 24 }), { tone: "mid" }),
  {
    ride: "base",
    name: "turbine.flywheel",
    shapes: [record(A.disc(TURB_F, -31, -25, FW_R, { name: "turbine.flywheel" }))],
  },
);

put("turbine", [TX, TY - 33.5, TZ], S(G.disc(-36, -31, 3.0, TURB_F, P, { steps: 20 }), { tone: "hi" }), {
  ride: "base",
  name: "turbine.shaft-rear",
  shapes: [record(A.disc(TURB_F, -36, -31, 3.0, { name: "turbine.shaft-rear" }))],
});

boxAt("turbine", { x: TX - 10, y: TY - 54, w: 20, d: 16, r: 2 }, 25.5, 4.5, { tone: "mid" }, { ride: "base", bevel: 0.25, steps: 2, name: "turbine.dyno-mount" });
const dynoShape = record(A.disc(TURB_F, -56, -36, 14, { name: "turbine.dyno" }));
put(
  "turbine",
  [TX, TY - 46, TZ],
  S(G.disc(-56, -36, 14, TURB_F, P, { steps: 48, bevel: 0.5 }), { tone: "mid" }) +
    Faded(G.ribsOf(TURB_F, -55, -37, 14, 18, P, { fade: [0.1, 0.55], seams: true }), { tone: "lo" }),
  { ride: "base", name: "turbine.dyno", shapes: [dynoShape] },
);

const DYNO_CX = TX;
const DYNO_CY = TY - 46;
padOn("turbine", dynoShape, [DYNO_CX, DYNO_CY, TZ + 14], [0, 0, 1], 3.2, 4.0, { ride: "base", name: "turbine.eta-neck", ring: false });
const ETA_GAUGE = dialGauge("turbine", DYNO_CX, DYNO_CY, TZ + 18, 13.5, { title: "ETA %", max: 35, majorEvery: 5, ticks: 35, ride: "base", needlePart: "eta-needle", initialVal: rankineAt(INITIAL_BAR).eta * 100 });

// ============================================================================
// 4. STAGE 4->1: AIR-COOLED CONDENSER & HOTWELL
// ============================================================================
boxAt("condenser", { x: CX - 22, y: CY - 22, w: 7, d: 44, r: 1.5 }, 0, 15, { tone: "mid" }, { ride: "base", bevel: 0.35, steps: 3, name: "condenser.leg-l" });
boxAt("condenser", { x: CX + 15, y: CY - 22, w: 7, d: 44, r: 1.5 }, 0, 15, { tone: "mid" }, { ride: "base", bevel: 0.35, steps: 3, name: "condenser.leg-r" });

boxAt("condenser", { x: CX - 21, y: CY - 20, w: 42, d: 40, r: 2 }, 15, 3.2, { tone: "mid" }, { ride: "base", bevel: 0.3, steps: 3, name: "condenser.tray" });
for (let i = 0; i < 7; i++) {
  const fx = CX - 18.8 + i * 6.0;
  boxAt("condenser", { x: fx, y: CY - 18, w: 1.6, d: 36, r: 0.3 }, 18.2, 27.8, { tone: "hi", crease: "faint" }, { ride: "base", bevel: 0.15, steps: 2, name: `condenser.fin${i}` });
}

const IN_HDR = [CX + 29, CY - 14];
const OUT_HDR = [CX - 28, CY + 14];
const inHdrShape = record(A.cylinder(IN_HDR[0], IN_HDR[1], 7.6, 15, 37, { name: "condenser.in-hdr" }));
const outHdrShape = record(A.cylinder(OUT_HDR[0], OUT_HDR[1], 5.4, 15, 33, { name: "condenser.out-hdr" }));
boxAt("condenser", { x: IN_HDR[0] - 5.5, y: IN_HDR[1] - 5.5, w: 11, d: 11, r: 2 }, 0, 15, { tone: "mid" }, { ride: "base", bevel: 0.3, steps: 2, name: "condenser.in-stand" });
boxAt("condenser", { x: OUT_HDR[0] - 4.5, y: OUT_HDR[1] - 4.5, w: 9, d: 9, r: 2 }, 0, 15, { tone: "mid" }, { ride: "base", bevel: 0.3, steps: 2, name: "condenser.out-stand" });
put("condenser", [IN_HDR[0], IN_HDR[1], 33.5], S(k.cylinder(IN_HDR[0], IN_HDR[1], 7.6, 15, 37, P, 36, 0.4), { tone: "hi" }), { ride: "base", name: "condenser.in-hdr", shapes: [inHdrShape] });
put("condenser", [OUT_HDR[0], OUT_HDR[1], 31.5], S(k.cylinder(OUT_HDR[0], OUT_HDR[1], 5.4, 15, 33, P, 32, 0.4), { tone: "hi" }), { ride: "base", name: "condenser.out-hdr", shapes: [outHdrShape] });

padOn("condenser", inHdrShape, [IN_HDR[0] - 7.6, IN_HDR[1], 24], [-1, 0, 0], 2.5, 0.4, { ride: "base", name: "condenser.in-stub", ring: false });
padOn("condenser", outHdrShape, [OUT_HDR[0] + 5.4, OUT_HDR[1], 24], [1, 0, 0], 2.5, 1.8, { ride: "base", name: "condenser.out-stub", ring: false });

const COND_IN_BOSS = [IN_HDR[0], IN_HDR[1], 52];

const fanBase = { x: CX - 21, y: CY - 20, w: 42, d: 40, r: 3 };
const fanBladesAt = (ang) => G.spokesOf(G.frameOf([CX, CY, 56], [0, 0, 1], [1, 0, 0], [0, 1, 0]), 0, 4.2, 14.8, 6, P, { phase: ang, sweep: 0.28 });
boxAt("condenser", fanBase, 46, 3, { tone: "mid" }, { ride: "fanHood", bevel: 0.4, steps: 4, name: "condenser.fan-plate" });
put(
  "condenser",
  [CX, CY, 53],
  S(k.cylinder(CX, CY, 17, 49, 7, P, 48, 0.4), { tone: "hi", crease: "lo" }) +
    Ln(k.ring(CX, CY, 14.8, 56, P, 44), { tone: "lo" }) +
    `<path data-part="cond-fan" class="iso-line" data-tone="lit" d="${fanBladesAt(0)}" style="stroke-width:1.4"/>` +
    S(k.cylinder(CX, CY, 4.2, 52, 4.2, P, 24, 0.3), { tone: "mid" }),
  { ride: "fanHood", bias: 0.5, name: "condenser.fan-shroud", shapes: [record(A.cylinder(CX, CY, 17, 49, 7, { name: "condenser.fan-shroud" }))] },
);

const hwShape = record(A.cylinder(HOTWELL[0], HOTWELL[1], 12, 0, 30, { name: "condenser.hotwell" }));
put(
  "condenser",
  [HOTWELL[0], HOTWELL[1], 15],
  S(k.cylinder(HOTWELL[0], HOTWELL[1], 12, 0, 30, P, 44), { tone: "hi", inner: Ln(k.sideArc(HOTWELL[0], HOTWELL[1], 12, 16, P, 28), { tone: "faint" }) }) +
    S(k.cylinder(HOTWELL[0], HOTWELL[1], 13.2, 30, 3.2, P, 44, 0.4), { tone: "mid" }) +
    Dots(G.dotsOf(G.frameOf([HOTWELL[0], HOTWELL[1], 33.2], [0, 0, 1], [1, 0, 0], [0, 1, 0]), 0, 10.6, 8, P, { all: true }), { size: 0.4 }),
  { ride: "base", name: "condenser.hotwell", shapes: [hwShape, record(A.cylinder(HOTWELL[0], HOTWELL[1], 13.2, 30, 3.2, { name: "condenser.hotwell-cap", owner: "condenser.hotwell" }))] },
);

const drainDir = G.unit3([HOTWELL[0] - OUT_HDR[0], HOTWELL[1] - OUT_HDR[1], 0]);
const HDR_OUT_BOSS = padOn("condenser", outHdrShape, [OUT_HDR[0] + drainDir[0] * 5.4, OUT_HDR[1] + drainDir[1] * 5.4, 20], drainDir, 4.0, 2.5, { ride: "base", name: "condenser.hdr-out-boss", ring: false });
const HW_IN_BOSS = padOn("condenser", hwShape, [HOTWELL[0] - drainDir[0] * 12, HOTWELL[1] - drainDir[1] * 12, 20], [-drainDir[0], -drainDir[1], 0], 4.0, 2.5, { ride: "base", name: "condenser.hw-in-boss", ring: false });
pipe("condenser", [HDR_OUT_BOSS, HW_IN_BOSS], 2.1, { ride: "base", tone: "hi", flanges: [true, true], name: "condenser.drain", maxLength: 16 });

const HW_OUT_BOSS = padOn("condenser", hwShape, [HOTWELL[0] - 12, HOTWELL[1], 14], [-1, 0, 0], 4.4, 3.0, { ride: "base", name: "condenser.hw-out-boss", ring: true });

// ============================================================================
// 5. CLOSED-LOOP PIPEWORK & ELECTRICAL HARNESS
// ============================================================================
const feedPts = [PUMP_DISC, [PUMP_DISC[0], 10, PUMP_DISC[2]], [BX, 10, PUMP_DISC[2]], [BX, 10, FEED_PORT[2]], FEED_PORT];
pipe("pump", feedPts, 2.4, { ride: "piping", tone: "hi", bands: [0.35, 0.72], name: "pump.feed-line", free: [true, true] });

const steamPts = [STEAM_PORT, [24, BY, STEAM_PORT[2]], [TX, TY, STEAM_PORT[2]], TURB_INLET_BOSS];
const steamLine = pipe("boiler", steamPts, 3.6, {
  ride: "piping",
  tone: "hi",
  valve: [0.34, 3.6],
  bellows: [0.54, 0.62, 5],
  name: "boiler.steam-main",
  free: [true, true],
});
valveOn("boiler", steamLine, 0.34, 3.6, { ride: "piping", name: "boiler.throttle-valve" });

const exhPts = [TURB_EXH_BOSS, [138, TY, TURB_EXH_BOSS[2]], [138, TY, 76], [COND_IN_BOSS[0], COND_IN_BOSS[1], 76], COND_IN_BOSS];
pipe("turbine", exhPts, 4.6, { ride: "piping", bend: 3.6, tone: "hi", bands: [0.55], name: "turbine.exhaust-duct", free: [true, true] });

pipe("condenser", [HW_OUT_BOSS, PUMP_SUCT], 2.6, { ride: "piping", tone: "hi", bands: [0.5], name: "condenser.return-line", free: [true, true] });

const cable = (points, { name, clamps = [], touch } = {}) => {
  const r = 0.62;
  const route = G.fillet(points, 4.5, 10, { P, tube: r });
  const gaps = clamps.flatMap(({ centre, axis, radius }) => crossingsOf(route, centre, axis, radius).map((t) => [t - 1.1, t + 1.1]));
  const id = tubeItems("base", route, r, { name, tone: "mid", ride: "base", maxLength: 18, spacing: 1.0, limp: true, gaps, touch });
  for (const pt of [route[0], route[route.length - 1]]) {
    put("base", pt, Dots([at(pt)], { size: 0.5, tone: "hi" }), { ride: "base", bias: 0.25, name: `${id}.end`, shapes: [A.ball(pt, 0.5 / KS)] });
  }
  return route;
};

const CLAMP_P = { centre: [-122, 69, 4 + 1.1], axis: [1, 0, 0], radius: 2.2 };
boxAt("base", { x: -123.1, y: 67, w: 2.2, d: 4, r: 0.5 }, 4, 2.2, { tone: "mid" }, { ride: "base", bevel: 0.2, steps: 2, name: "base.clamp-pump" });
cable([[-140, 79, 6], [-140, 69, 6], [-122, 69, 5.1], [-111, 69, 5.1], [-111, 69, 31.5], [-111, 57.5, 31.5]], {
  name: "base.cable-pump",
  clamps: [CLAMP_P],
  touch: ["base.clamp-pump"],
});

const CLAMP_C = { centre: [10, 84, 1.1], axis: [1, 0, 0], radius: 2.2 };
boxAt("base", { x: 9, y: 82, w: 2.2, d: 4, r: 0.5 }, 0, 2.2, { tone: "mid" }, { ride: "base", bevel: 0.2, steps: 2, name: "base.clamp-cond" });
cable([[-128, 84, 6], [-118, 84, 6], [-102, 84, 1.1], [10, 84, 1.1], [60.5, 84, 1.1], [60.5, 84, 7.5], [60.5, CY + 22, 7.5]], {
  name: "base.cable-cond",
  clamps: [CLAMP_C],
  touch: ["base.clamp-cond"],
});

// ============================================================================
// SETTLE DEPTH KEYS & EMIT HTML
// ============================================================================
A.settle(R, P);
items.sort((a, b) => a.key - b.key);

const backGroups = [BACK_PREFIX.join("")];
const frontGroups = [];
let frontIdx = 0;
for (const item of items) {
  const [mx, my, mz] = item.move;
  const g = `<g class="it" data-piece="${item.piece}"${item.ride !== item.piece ? ` data-ride="${item.ride}"` : ""} data-k="${item.key.toFixed(2)}" data-m="${mx.toFixed(1)},${my.toFixed(1)},${mz.toFixed(1)}"${item.layer === "front" ? ` data-i="${frontIdx++}"` : ""}>${item.svg}</g>`;
  if (item.layer === "back") backGroups.push(g);
  else frontGroups.push(g);
}

const LABEL_TEXT =
  "Closed-loop steam Rankine cycle bench rig: a reciprocating feedwater plunger pump (1→2) compresses liquid condensate into a fired boiler with a burner window, sight glass and pressure gauge (2→3); superheated steam expands through a throttle valve into a cutaway impulse turbine and flywheel driving an efficiency dynamometer (3→4), then exhausts into a finned air-cooled condenser and hotwell (4→1).";

const backSvg = k.figureSvg({ width: W, height: H, label: LABEL_TEXT, body: backGroups.join(""), className: "rk-back" });
const frontSvg = `<svg xmlns="http://www.w3.org/2000/svg" class="iso-svg rk-layer rk-front" viewBox="0 0 ${W} ${H}" aria-hidden="true"><g class="rk-items">${frontGroups.join("")}</g></svg>`;

const stageOrder = ["pump", "boiler", "turbine", "condenser"];
const PARTS = stageOrder
  .map((id, idx) => `<button type="button" class="rk-part" data-part="${id}"><span class="rk-num">0${idx + 1}</span>${PIECES[id].name}</button>`)
  .join("");

const initState = rankineAt(INITIAL_BAR);
const initReadout = `cycle · ${initState.pBar.toFixed(1)} bar · η ${(initState.eta * 100).toFixed(1)}% · ${Math.round(initState.powerW)} W`;
const corners = `<div class="iso-plate-corners" aria-hidden="true"><span class="iso-plate-corner" data-corner="fig">Fig 1</span><span class="iso-plate-corner" data-corner="title">The Rankine cycle</span><span class="iso-plate-corner" data-corner="readout" data-readout>${initReadout}</span></div>`;
const controls = `<div class="rk-controls"><button type="button" class="rk-btn" data-apart><span class="rk-lamp" aria-hidden="true"></span><span data-apart-label>Open rig</span></button><button type="button" class="rk-btn" data-cold><span class="rk-lamp" aria-hidden="true"></span><span data-cold-label>Standby (0 bar)</span></button><span class="rk-hint">Drag throttle (0–40 bar) · 1–4 stages · Space to open</span><span class="rk-live" aria-live="polite" data-live></span></div>`;
const stage = `<div class="rk-stage" tabindex="0" role="slider" aria-label="Rankine cycle bench rig. Drag horizontally or use arrow keys to adjust boiler pressure from 0 to 40 bar; press 1 to 4 to inspect each stage, Space to open the rig, Escape to reset." aria-valuemin="0" aria-valuemax="40" aria-valuenow="${INITIAL_BAR}" aria-valuetext="Boiler at 20 bar, efficiency 24.1 percent">${backSvg}<canvas class="rk-layer rk-gl" aria-hidden="true"></canvas>${frontSvg}</div>`;

const caption =
  "A closed-loop steam engine works by changing phase: the feedwater pump (1→2) compresses liquid water into the boiler for less than 0.5% of the turbine's output. The burner boils and superheats it at high pressure (2→3), the steam expands through the turbine rotor (3→4) to spin the flywheel, and the air-cooled condenser rejects latent heat (4→1) back to liquid.";

const body = `<figure class="iso-figure rk"><div class="iso-plate" data-plate="${THEME}">${corners}${stage}${controls}</div><figcaption class="iso-legend"><div class="rk-parts">${PARTS}</div><span class="iso-keys"><span class="iso-key"><span class="iso-mark" data-mark="raised"></span>Steam &amp; rotor loop</span><span class="iso-key"><span class="iso-mark" data-mark="lit"></span>Selected stage / live read</span><span class="iso-key"><span class="iso-mark" data-mark="dim"></span>Bench &amp; frame</span></span><span class="iso-caption">${caption}</span></figcaption></figure>`;

const unit = (vec) => {
  const o = at([0, 0, 0]);
  const p = at(vec);
  return [p[0] - o[0], p[1] - o[1]];
};

const DATA = {
  W,
  H,
  V,
  P,
  EX: unit([1, 0, 0]),
  EY: unit([0, 1, 0]),
  EZ: unit([0, 0, 1]),
  camera: glCamera(P),
  initialBar: INITIAL_BAR,
  throttle: { x0: THROTTLE_X0, span: THROTTLE_SPAN, y: STRIP.y },
  boilGauge: BOIL_GAUGE,
  etaGauge: ETA_GAUGE,
  pump: { cy: PY, cz: 17, stroke: PLUNGER_STROKE },
  turbine: { F: TURB_F, rotorR: ROTOR_R, fwR: FW_R },
  condenser: { cx: CX, cy: CY },
  firebox: { xOpen: FB_X, xBack: FB_BACK_X, y0: FB_Y0, y1: FB_Y1, z0: FB_Z0, z1: FB_Z1 },
  sightGlass: { xOpen: SG_X1, xBack: SG_X0, y0: SG_Y0, y1: SG_Y1, z0: SG_Z0, z1: SG_Z1 },
  pieces: Object.fromEntries(Object.entries(PIECES).map(([id, piece]) => [id, { name: piece.name, say: piece.say }])),
  stagger: STAGGER,
  spring: SPRING,
  stageOrder,
};

const CSS = readFileSync(join(HERE, "rankine.css"), "utf8");
const MODEL_SRC = readFileSync(join(HERE, "model.mjs"), "utf8").replace(/^export /gm, "");
const LIVE = readFileSync(join(HERE, "live.js"), "utf8").replace("__DATA__", JSON.stringify(DATA));

const page = k.pageHtml({
  title: "The Rankine cycle",
  theme: THEME,
  body: `<style>${CSS}</style>${body}`,
  script: kitScript() + glScript() + "\n" + MODEL_SRC + "\n" + LIVE,
  width: 820,
});

const outName = THEME === "light" ? "rankine-light.html" : "rankine.html";
writeFileSync(join(HERE, outName), page);
console.log("wrote", outName, `${(page.length / 1024).toFixed(0)} KB`, `${items.length} items`);

A.auditOrExit(R, P);
