// Pure thermodynamic model for a closed-loop steam Rankine cycle bench rig.
// Condenser held at P_cond = 0.20 bar (20 kPa, T_sat = 60.06 °C).
// Boiler operating pressure P_boil ranges from 0 bar (cold standby) to 40 bar.

export const P_COND = 0.20; // bar
export const P_MIN = 0;
export const P_MAX = 40;
export const ETA_PUMP = 0.80;
export const ETA_TURB = 0.85;

// IAPWS-95 saturated water/steam anchors: [P_bar, T_sat_C, h_f, h_g, s_f, s_g, v_f]
const SAT_TABLE = [
  [0.20,  60.06,  251.40, 2608.9, 0.8320, 7.9073, 0.001017],
  [0.50,  81.32,  340.49, 2645.2, 1.0910, 7.5931, 0.001030],
  [1.00,  99.61,  417.44, 2674.9, 1.3026, 7.3589, 0.001043],
  [2.00, 120.21,  504.71, 2706.2, 1.5302, 7.1270, 0.001061],
  [5.00, 151.83,  640.09, 2748.1, 1.8604, 6.8207, 0.001093],
  [10.0, 179.88,  762.51, 2777.1, 2.1381, 6.5850, 0.001127],
  [15.0, 198.29,  844.55, 2791.0, 2.3143, 6.4430, 0.001154],
  [20.0, 212.38,  908.47, 2798.3, 2.4467, 6.3390, 0.001177],
  [25.0, 223.95,  961.96, 2801.9, 2.5543, 6.2558, 0.001197],
  [30.0, 233.85, 1008.30, 2803.2, 2.6454, 6.1856, 0.001217],
  [35.0, 242.56, 1049.70, 2802.7, 2.7253, 6.1244, 0.001235],
  [40.0, 250.35, 1087.40, 2800.8, 2.7966, 6.0696, 0.001252],
];

export function satAt(pBar) {
  const p = Math.max(SAT_TABLE[0][0], Math.min(SAT_TABLE[SAT_TABLE.length - 1][0], pBar));
  const lp = Math.log(p);
  for (let i = 0; i < SAT_TABLE.length - 1; i++) {
    const a = SAT_TABLE[i];
    const b = SAT_TABLE[i + 1];
    if (p <= b[0] || i === SAT_TABLE.length - 2) {
      const la = Math.log(a[0]);
      const lb = Math.log(b[0]);
      const u = (lp - la) / (lb - la);
      const lerp = (idx) => a[idx] + (b[idx] - a[idx]) * u;
      return {
        P: p,
        T: lerp(1),
        hf: lerp(2),
        hg: lerp(3),
        sf: lerp(4),
        sg: lerp(5),
        vf: lerp(6),
      };
    }
  }
  const last = SAT_TABLE[SAT_TABLE.length - 1];
  return { P: p, T: last[1], hf: last[2], hg: last[3], sf: last[4], sg: last[5], vf: last[6] };
}

const COND = satAt(P_COND);

/**
 * Evaluate full Rankine cycle state at boiler pressure `pBar` (0..40 bar).
 * Below 2 bar, the rig transitions smoothly from cold standby (0 bar) to boiling.
 */
export function rankineAt(pBar) {
  const p = Math.max(P_MIN, Math.min(P_MAX, pBar));
  const warm = Math.min(1, p / 2); // 0 -> 1 over 0..2 bar warm-up
  const pOp = Math.max(2, p);
  const boil = satAt(pOp);

  // State 1: Condenser outlet (saturated liquid at P_cond)
  const T1 = 22 + (COND.T - 22) * warm;
  const h1 = COND.hf;
  const s1 = COND.sf;

  // State 2: Pump discharge (compressed liquid at P_boil)
  const wpIdeal = COND.vf * (pOp - P_COND) * 100; // kJ/kg (1 bar * m^3/kg = 100 kJ/kg)
  const wp = (wpIdeal / ETA_PUMP) * warm;
  const h2 = h1 + wp;
  const T2 = T1 + (wp / 4.18) * 0.45; // small compression temp rise

  // State 3: Superheated steam at boiler outlet
  const dTsup = 45 + 1.5 * pOp; // 48..105 °C superheat
  const T3op = boil.T + dTsup;
  // Specific heat of superheated steam rises gently with pressure (~2.05 to 2.55 kJ/kg·K)
  const cpSteam = 2.02 + 0.013 * pOp;
  const h3 = boil.hg + cpSteam * dTsup;
  const s3 = boil.sg + cpSteam * Math.log((T3op + 273.15) / (boil.T + 273.15));
  const T3 = 22 + (T3op - 22) * warm;

  // State 4: Turbine exhaust at P_cond
  const x4s = Math.min(1, Math.max(0, (s3 - COND.sf) / (COND.sg - COND.sf)));
  const h4s = COND.hf + x4s * (COND.hg - COND.hf);
  const wtOp = ETA_TURB * (h3 - h4s);
  const h4 = h3 - wtOp;
  const x4 = Math.min(1, Math.max(0, (h4 - COND.hf) / (COND.hg - COND.hf)));
  const T4 = 22 + (COND.T - 22) * warm;

  const qIn = (h3 - h2) * warm;
  const qOut = (h4 - h1) * warm;
  const wt = wtOp * warm;
  const wNet = Math.max(0, wt - wp);
  const etaOp = wNet / Math.max(1e-6, h3 - h2);
  const eta = warm > 0.02 ? etaOp * _smoothstep(0.05, 0.95, warm) : 0;
  const carnot = warm > 0.02 ? (1 - (T1 + 273.15) / (T3 + 273.15)) * _smoothstep(0.05, 0.95, warm) : 0;

  // Benchtop mass flow rate: 0.0005 to 0.0032 kg/s -> 0.25 to 2.7 kW shaft output
  const mDot = warm > 0.01 ? (0.00045 + 0.00275 * ((p - 2 * warm) / (P_MAX - 2))) * _smoothstep(0.15, 1, warm) : 0;
  const powerW = Math.max(0, mDot * wNet * 1000);

  // Mechanical speeds & burner intensity
  const fire = p <= 0.01 ? 0 : 0.22 * _smoothstep(0, 1.5, p) + 0.78 * Math.pow(p / P_MAX, 0.85);
  const turbineRpm = warm > 0.05 ? (900 + 3900 * Math.pow(p / P_MAX, 0.65)) * _smoothstep(0.1, 1, warm) : 0;
  const pumpRpm = warm > 0.05 ? (48 + 132 * (p / P_MAX)) * _smoothstep(0.05, 1, warm) : 0;
  const fanRpm = warm > 0.05 ? (420 + 960 * (p / P_MAX)) * _smoothstep(0.05, 1, warm) : 0;
  const waterLevel = 0.56 - 0.14 * (p / P_MAX); // sight glass level drops slightly as steam volume grows
  const boilVigour = fire;

  return {
    pBar: p,
    pCond: P_COND,
    warm,
    fire,
    boilVigour,
    waterLevel,
    mDot,
    powerW,
    eta,
    carnot,
    qIn,
    qOut,
    wp,
    wt,
    wNet,
    turbineRpm,
    pumpRpm,
    fanRpm,
    states: [
      { id: "pump", label: "1→2 pump", P: p, T: T2, h: h2, work: wp },
      { id: "boiler", label: "2→3 boiler", P: p, T: T3, h: h3, heat: qIn, Tsat: boil.T },
      { id: "turbine", label: "3→4 turbine", P: P_COND, T: T4, h: h4, x: x4, work: wt },
      { id: "condenser", label: "4→1 condenser", P: P_COND, T: T1, h: h1, heat: qOut },
    ],
  };
}

function _smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
