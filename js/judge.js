// ตัวตรวจท่า: ท่ามือ 15 ท่า และท่าโพส 20 ท่า (เกมใช้แค่ที่คัดไว้ใน app.js: HAND_KEYS / BODY_KEYS)
// มือ = จุด 21 จุด [x, y, z] เป็นพิกเซล, ตัว = จุด 33 จุด [x, y, z, visibility] เป็นพิกเซล
// แต่ละการตรวจ = [น้ำหนัก, คะแนน 0..1, คำใบ้ภาษาไทยเมื่อคะแนนต่ำ]

const DEG = 180 / Math.PI;
const clip = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export function ramp(v, lo, hi) {
  if (hi === lo) return v >= hi ? 1 : 0;
  return clip((v - lo) / (hi - lo));
}
const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], (a[2] || 0) - (b[2] || 0));
function angle3(a, b, c) {
  const v1 = [a[0] - b[0], a[1] - b[1], (a[2] || 0) - (b[2] || 0)];
  const v2 = [c[0] - b[0], c[1] - b[1], (c[2] || 0) - (b[2] || 0)];
  const n1 = Math.hypot(...v1) || 1e-6, n2 = Math.hypot(...v2) || 1e-6;
  const cos = (v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]) / (n1 * n2);
  return Math.acos(Math.max(-1, Math.min(1, cos))) * DEG;
}
const wsum = (cks) => cks.reduce((s, c) => s + c[0] * c[1], 0) / cks.reduce((s, c) => s + c[0], 0);

// ================================================================ ท่ามือ
const FINGERS = { thumb: [1, 2, 3, 4], index: [5, 6, 7, 8], middle: [9, 10, 11, 12], ring: [13, 14, 15, 16], pinky: [17, 18, 19, 20] };
const TH = { thumb: "นิ้วโป้ง", index: "นิ้วชี้", middle: "นิ้วกลาง", ring: "นิ้วนาง", pinky: "นิ้วก้อย" };

export class Hand {
  constructor(pts) {
    this.p = pts.map((q) => [q[0], q[1], q[2] || 0]);
    this.palm = Math.max(1e-6, d2(this.p[0], this.p[9]));
  }
  dist(a, b) { return d2(this.p[a], this.p[b]) / this.palm; }
  ext(f) {
    const [m, pp, dp, t] = FINGERS[f], p = this.p;
    const bend = (180 - angle3(p[m], p[pp], p[dp])) + (180 - angle3(p[pp], p[dp], p[t]));
    if (f === "thumb") {
      const away = d2(p[t], p[5]) / this.palm;
      return Math.min(ramp(bend, 70, 25), ramp(away, 0.45, 0.8));
    }
    const r = d3(p[t], p[0]) / Math.max(1e-6, d3(p[pp], p[0]));
    return Math.min(ramp(r, 0.95, 1.2), ramp(bend, 110, 45));
  }
  fold(f) { return 1 - this.ext(f); }
  up(a, b) { return (this.p[b][1] - this.p[a][1]) / this.palm; }
}
const ext = (h, f, w = 1) => [w, h.ext(f), `เหยียด${TH[f]}ให้ตรง`];
const fold = (h, f, w = 1) => [w, h.fold(f), `งอ${TH[f]}ลง`];

function cFingerHeart(h) {
  const near = Math.min(h.dist(4, 8), h.dist(4, 7), h.dist(3, 8));
  return [
    [2, ramp(near, 0.55, 0.25), "ให้ปลายนิ้วโป้งกับนิ้วชี้ไขว้แตะกัน"],
    [1, ramp(h.dist(8, 9), 0.35, 0.6), "ยกนิ้วชี้ขึ้นมาไขว้กับนิ้วโป้ง อย่ากำ"],
    [1, h.ext("thumb"), "เหยียดนิ้วโป้งขึ้นมาไขว้บนนิ้วชี้"],
    fold(h, "middle"), fold(h, "ring"), fold(h, "pinky"),
  ];
}
export function cV(h) {
  return [
    ext(h, "index", 1.5), ext(h, "middle", 1.5), fold(h, "ring"), fold(h, "pinky"),
    [1, ramp(h.dist(8, 12), 0.3, 0.55), "กางนิ้วชี้กับนิ้วกลางออกเป็นรูปตัว V"],
    [0.7, ramp(h.up(8, 0), 0.8, 1.4), "ชี้นิ้วขึ้นด้านบน"],
  ];
}
function cOk(h) {
  return [[2, ramp(h.dist(4, 8), 0.45, 0.2), "จีบปลายนิ้วโป้งแตะนิ้วชี้เป็นวงกลม"], ext(h, "middle"), ext(h, "ring"), ext(h, "pinky")];
}
export function cThumbsUp(h) {
  let others = Infinity;
  for (let i = 5; i < 21; i++) others = Math.min(others, h.p[i][1]);
  const above = (others - h.p[4][1]) / h.palm;
  return [ext(h, "thumb", 1.5), [1.5, ramp(above, 0, 0.35), "ชูนิ้วโป้งขึ้นด้านบน"],
    fold(h, "index"), fold(h, "middle"), fold(h, "ring"), fold(h, "pinky")];
}
function cRock(h) {
  return [ext(h, "index", 1.5), ext(h, "pinky", 1.5), fold(h, "middle"), fold(h, "ring"),
    [0.7, ramp(h.up(8, 0), 0.8, 1.4), "ชี้นิ้วขึ้นด้านบน"],
    [0.8, 1 - h.ext("thumb") * 0.9, "พับนิ้วโป้งเก็บ (ถ้ากางนิ้วโป้งจะเป็นท่ารักนะ)"]];
}
function cIly(h) {
  return [ext(h, "thumb", 1.2), ext(h, "index", 1.5), ext(h, "pinky", 1.5), fold(h, "middle"), fold(h, "ring"),
    [0.8, ramp(h.dist(4, 8), 0.8, 1.2), "กางนิ้วโป้งออกข้างให้ห่างจากนิ้วชี้"],
    [0.6, ramp(h.up(8, 0), 0.8, 1.4), "ชี้นิ้วชี้ขึ้นด้านบน"]];
}
function cFist(h) {
  // ปลายนิ้วทุกนิ้วต้องอยู่ใกล้ข้อมือ (วัดแบบนี้ทนภาพสั่นได้ดีกว่ามุมข้อนิ้ว)
  const reach = Math.max(h.dist(8, 0), h.dist(12, 0), h.dist(16, 0), h.dist(20, 0));
  return [[2, ramp(reach, 1.35, 1.05), "กำนิ้วทั้งหมดให้แน่น"],
    fold(h, "index", 1.2), fold(h, "middle", 1.2), fold(h, "ring", 1.2), fold(h, "pinky", 1.2),
    [1.2, 1 - h.ext("thumb"), "พับนิ้วโป้งเก็บไว้หน้ากำปั้น"],
    [0.6, ramp(h.up(9, 0), 0.4, 0.8), "ยกกำปั้นตั้งขึ้น"]];
}
function cThumbsDown(h) {
  let others = -Infinity;
  for (let i = 5; i < 21; i++) others = Math.max(others, h.p[i][1]);
  const below = (h.p[4][1] - others) / h.palm;
  return [ext(h, "thumb", 1.5), [1.5, ramp(below, 0, 0.35), "คว่ำนิ้วโป้งชี้ลงพื้น"],
    fold(h, "index"), fold(h, "middle"), fold(h, "ring"), fold(h, "pinky")];
}
function cPinky(h) {
  const reach = Math.max(h.dist(8, 0), h.dist(12, 0), h.dist(16, 0));
  return [ext(h, "pinky", 1.5), fold(h, "index"), fold(h, "middle"), fold(h, "ring"),
    [1.2, ramp(reach, 1.35, 1.05), "พับนิ้วชี้ นิ้วกลาง และนิ้วนางลง"],
    [0.8, 1 - h.ext("thumb") * 0.9, "พับนิ้วโป้งเก็บ"],
    [0.7, ramp(h.up(20, 17), 0.4, 0.8), "ชูนิ้วก้อยขึ้นด้านบน"]];
}
function cCall(h) {
  return [ext(h, "thumb", 1.5), ext(h, "pinky", 1.5), fold(h, "index"), fold(h, "middle"), fold(h, "ring"),
    [0.7, ramp(h.dist(4, 20), 1.0, 1.5), "กางนิ้วโป้งกับนิ้วก้อยออกให้ห่างกัน"]];
}
function cPointUp(h) {
  return [ext(h, "index", 1.5), [1, ramp(h.up(8, 5), 0.5, 0.9), "ชี้นิ้วชี้ขึ้นฟ้า"],
    fold(h, "middle"), fold(h, "ring"), fold(h, "pinky"), [0.7, 1 - h.ext("thumb") * 0.8, "พับนิ้วโป้งเก็บ"]];
}
function cGun(h) {
  return [ext(h, "index", 1.5), ext(h, "thumb", 1.5), fold(h, "middle"), fold(h, "ring"), fold(h, "pinky"),
    [0.8, ramp(h.dist(4, 8), 0.8, 1.2), "กางนิ้วโป้งตั้งขึ้นเหมือนปืน"]];
}
function cPalm(h) {
  return [ext(h, "thumb"), ext(h, "index"), ext(h, "middle"), ext(h, "ring"), ext(h, "pinky"),
    [1, ramp(h.dist(8, 20), 0.7, 1.05), "กางนิ้วทั้งห้าออก"], [0.7, ramp(h.up(12, 0), 1.2, 1.8), "ตั้งมือขึ้นตรงๆ"]];
}
function cBigHeart(a, b) {
  if (a.p[0][0] > b.p[0][0]) [a, b] = [b, a];
  const palm = (a.palm + b.palm) / 2;
  const top = d2(a.p[8], b.p[8]) / palm;
  const top2 = Math.min(top, d2(a.p[12], b.p[12]) / palm, d2(a.p[7], b.p[7]) / palm);
  const bottom = d2(a.p[4], b.p[4]) / palm;
  const tall = ((a.p[4][1] + b.p[4][1]) / 2 - (a.p[8][1] + b.p[8][1]) / 2) / palm;
  const wide = (d2(a.p[5], b.p[5]) - d2(a.p[8], b.p[8])) / palm;
  return [
    [2, ramp(top2, 0.8, 0.35), "ให้ปลายนิ้วด้านบนของสองมือแตะกัน"],
    [2, ramp(bottom, 0.8, 0.35), "ให้ปลายนิ้วโป้งสองข้างแตะกันด้านล่าง"],
    [1, ramp(tall, 0.5, 1.0), "นิ้วชี้อยู่ด้านบน นิ้วโป้งอยู่ด้านล่าง"],
    [1, ramp(wide, 0.2, 0.6), "โค้งนิ้วให้เป็นช่องรูปหัวใจตรงกลาง"],
    [0.6, (a.ext("thumb") + b.ext("thumb")) / 2, "เหยียดนิ้วโป้งลงมาบรรจบกัน"],
  ];
}

function cWai(a, b) {
  const palm = (a.palm + b.palm) / 2;
  const tips = Math.min(d2(a.p[8], b.p[8]), d2(a.p[12], b.p[12])) / palm;
  const knuckles = d2(a.p[5], b.p[5]) / palm;
  const wrists = d2(a.p[0], b.p[0]) / palm;
  const straight = (a.ext("index") + a.ext("middle") + b.ext("index") + b.ext("middle")) / 4;
  const upright = (ramp(a.up(12, 0), 0.8, 1.4) + ramp(b.up(12, 0), 0.8, 1.4)) / 2;
  return [
    [2, ramp(tips, 0.8, 0.35), "ให้ปลายนิ้วสองมือแตะกัน"],
    [1.5, ramp(knuckles, 1.1, 0.55), "ประกบฝ่ามือสองข้างเข้าหากัน"],
    [1, ramp(wrists, 1.3, 0.7), "ให้ข้อมือสองข้างชิดกัน"],
    [1, straight, "เหยียดนิ้วตรง พนมมือ"],
    [1, upright, "ตั้งปลายนิ้วชี้ขึ้นด้านบน"],
  ];
}

export const HAND_POSES = [
  // key, ชื่อ, จำนวนมือ, ตัวตรวจ, คำอธิบาย
  ["big_heart", "หัวใจสองมือ", 2, cBigHeart, "ใช้สองมือทำเป็นรูปหัวใจ นิ้วชี้แตะกันด้านบน นิ้วโป้งแตะกันด้านล่าง"],
  ["finger_heart", "มินิฮาร์ท", 1, cFingerHeart, "ไขว้นิ้วโป้งกับนิ้วชี้เป็นหัวใจเล็กๆ นิ้วที่เหลือกำไว้"],
  ["v", "ชูสองนิ้ว", 1, cV, "ชูนิ้วชี้กับนิ้วกลางเป็นตัว V"],
  ["ok", "โอเค", 1, cOk, "จีบนิ้วโป้งแตะนิ้วชี้เป็นวง อีกสามนิ้วเหยียดตรง"],
  ["thumbs_up", "เยี่ยม", 1, cThumbsUp, "กำมือแล้วชูนิ้วโป้งขึ้น"],
  ["rock", "ร็อก", 1, cRock, "ชูนิ้วชี้กับนิ้วก้อย พับนิ้วกลางกับนิ้วนาง"],
  ["call", "โทรหาหน่อย", 1, cCall, "กางนิ้วโป้งกับนิ้วก้อยเหมือนถือโทรศัพท์"],
  ["point_up", "ชี้ฟ้า", 1, cPointUp, "ชี้นิ้วชี้ขึ้นข้างบน นิ้วอื่นกำไว้"],
  ["gun", "ปืนนิ้ว", 1, cGun, "ชี้นิ้วชี้ ตั้งนิ้วโป้งขึ้น นิ้วอื่นกำไว้"],
  ["palm", "แปะมือ", 1, cPalm, "แบมือ กางนิ้วทั้งห้าออก"],
  ["ily", "รักนะ", 1, cIly, "ชูนิ้วโป้ง นิ้วชี้ และนิ้วก้อย พับนิ้วกลางกับนิ้วนาง"],
  ["fist", "สู้ๆ", 1, cFist, "กำมือแน่นๆ ตั้งกำปั้นให้กล้องเห็น"],
  ["wai", "สวัสดี", 2, cWai, "พนมมือไหว้ ฝ่ามือสองข้างประกบกัน ปลายนิ้วชี้ขึ้น"],
  ["thumbs_down", "ไม่เอา", 1, cThumbsDown, "กำมือแล้วคว่ำนิ้วโป้งลง"],
  ["pinky", "สัญญานะ", 1, cPinky, "ชูนิ้วก้อยนิ้วเดียว นิ้วอื่นกำไว้"],
];
const HAND_BY_KEY = Object.fromEntries(HAND_POSES.map((p) => [p[0], p]));

export const MARKS = { hand: [88, 0.65], body: [85, 0.6] };   // คะแนนรวม, ทุกข้อต้องถึง (ปรับตามความเข้ม)

function finish(checks, kind) {
  const [passScore, passEach] = MARKS[kind];
  const score = 100 * wsum(checks);
  let worst = checks[0];
  for (const c of checks) if (c[1] < worst[1]) worst = c;
  const ok = score >= passScore && worst[1] >= passEach;
  return { score: Math.round(score), ok, hint: ok ? "" : worst[2], checks: checks.map((c) => ({ hint: c[2], v: Math.round(c[1] * 100) / 100 })) };
}

export function judgeHand(key, hands) {
  const [, , need, fn] = HAND_BY_KEY[key];
  const hs = (hands || []).filter((p) => p && p.length >= 21).map((p) => new Hand(p));
  if (hs.length < need) {
    return { score: 0, ok: false, checks: [], hint: need === 2 ? "ยกมือให้เห็นทั้งสองข้าง" : "ยกมือขึ้นมาให้กล้องเห็น" };
  }
  const cands = [];
  if (need === 1) for (const h of hs) cands.push(fn(h));
  else for (let i = 0; i < hs.length; i++) for (let j = i + 1; j < hs.length; j++) cands.push(fn(hs[i], hs[j]));
  let best = null;
  for (const c of cands) { const s = wsum(c); if (!best || s > best[0]) best = [s, c]; }
  return finish(best[1], "hand");
}

// ================================================================ ท่าโพส (ให้กล้องเห็นถึงเอว)
const NOSE = 0, L_EYE = 2, R_EYE = 5;
const SIDES = { L: [11, 13, 15, 23, 25, 27], R: [12, 14, 16, 24, 26, 28] };
const OTHER = { L: "R", R: "L" };

export class Body {
  constructor(pts) {
    this.p = pts.map((q) => [q[0], q[1], q[2] || 0, q[3] === undefined ? 1 : q[3]]);
    this.S = Math.max(1e-6, this.dist(11, 12));
    this.midx = (this.p[11][0] + this.p[12][0]) / 2;
  }
  pt(a) { return typeof a === "number" ? this.p[a] : a; }
  dist(a, b) { return d2(this.pt(a), this.pt(b)); }
  nd(a, b) { return this.dist(a, b) / this.S; }
  vis(...ids) { return Math.min(...ids.map((i) => this.p[i][3])); }
  j(s, k) { return SIDES[s]["sewhka".indexOf(k)]; }
  elbow(s) {
    const a = this.p[this.j(s, "s")], b = this.p[this.j(s, "e")], c = this.p[this.j(s, "w")];
    const v1 = [a[0] - b[0], a[1] - b[1]], v2 = [c[0] - b[0], c[1] - b[1]];
    const n = (Math.hypot(...v1) * Math.hypot(...v2)) || 1e-6;
    return Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / n))) * DEG;
  }
  out(s, i) {
    const sign = this.p[this.j(s, "s")][0] >= this.midx ? 1 : -1;
    return (this.p[i][0] - this.midx) * sign / this.S;
  }
  up(i, ref) {
    const ry = typeof ref === "number" ? this.p[ref][1] : ref;
    return (ry - this.p[i][1]) / this.S;
  }
  hand(s) {
    const w = this.p[this.j(s, "w")], f = this.p[s === "L" ? 19 : 20];
    return [(w[0] + f[0]) / 2, (w[1] + f[1]) / 2];
  }
  headTop() { const n = this.p[NOSE]; return [n[0], n[1] - 0.45 * this.S]; }
  chin() { const n = this.p[NOSE]; return [n[0], n[1] + 0.35 * this.S]; }
}

const straight = (b, s, w = 1, side = "") => [w, ramp(b.elbow(s), 130, 162), `เหยียดแขน${side}ให้ตรง`];
const bent = (b, s, w = 1, side = "") => [w, ramp(b.elbow(s), 150, 115), `งอข้อศอก${side}`];
const onHip = (b, s, side = "") => [
  [1.5, ramp(b.nd(b.j(s, "w"), b.j(s, "h")), 0.75, 0.4), `วางมือ${side}ที่เอว`],
  [0.8, ramp(b.out(s, b.j(s, "e")), 0.55, 0.8), `กางศอก${side}ออกข้าง`],
];
const armDown = (b, s, side = "") => [0.7, ramp(b.up(b.j(s, "w"), b.j(s, "s")), -0.4, -0.9), `ปล่อยแขน${side}ลงข้างตัว`];
const aboveHead = (b, i, lo = 0.15, hi = 0.5, text = "ยกมือขึ้นเหนือหัว") => [1.5, ramp(b.up(i, NOSE), lo, hi), text];
const seeHips = (b) => [1, ramp(b.vis(23, 24), 0.15, 0.4), "ถอยห่างกล้องอีกนิด ให้เห็นถึงเอว"];
function both(fn) {   // ท่าที่ไม่สมมาตร: ลองทั้งแขนซ้ายและขวา เอาที่ดีกว่า
  return (b, hands) => {
    let best = null;
    for (const s of ["L", "R"]) { const c = fn(b, s, OTHER[s], hands); const sc = wsum(c); if (!best || sc > best[0]) best = [sc, c]; }
    return best[1];
  };
}

const pHooray = (b) => [aboveHead(b, 15), aboveHead(b, 16), straight(b, "L"), straight(b, "R"),
  [1, ramp(b.nd(15, 16), 1.0, 1.6), "กางแขนออกเป็นรูปตัว V"]];
const pHips = (b) => [seeHips(b), ...onHip(b, "L", "ซ้าย"), ...onHip(b, "R", "ขวา")];
const pWaveHip = both((b, s, o) => {
  const w = b.j(o, "w"), e = b.j(o, "e");
  return [seeHips(b), ...onHip(b, s),
    [1.5, ramp(b.up(w, b.j(o, "s")), 0.25, 0.55), "ยกอีกมือขึ้นมาโบกข้างหัว"],
    bent(b, o, 0.8),
    [0.8, ramp(b.out(o, w), 0.4, 0.75), "ยกมือโบกไว้ข้างหัว ไม่ใช่บนหัว"],
    [0.8, ramp(b.up(e, b.j(o, "s")), 0.15, -0.15), "ศอกต่ำกว่าไหล่ โบกมือสบายๆ"]];
});
function pCross(b) {
  const out = [];
  for (const s of ["L", "R"]) {
    const w = b.j(s, "w"), u = b.up(w, b.j(s, "s"));
    out.push([1.5, ramp(-b.out(s, w), -0.1, 0.1), "ไขว้แขนกอดอก ให้มือไปอยู่อีกฝั่ง"]);
    out.push([0.8, ramp(u, -1.4, -0.4) * ramp(u, 0.2, -0.2), "กอดอกไว้ระดับหน้าอก"]);
    out.push(bent(b, s, 0.8));
  }
  return out;
}
const pHeadHeart = (b) => [aboveHead(b, 15, 0.1, 0.35), aboveHead(b, 16, 0.1, 0.35),
  [1.5, ramp(b.dist(b.hand("L"), b.hand("R")) / b.S, 0.75, 0.35), "ให้มือสองข้างแตะกันบนหัว"],
  [1, ramp(b.nd(13, 14), 1.1, 1.5), "กางศอกออกให้เป็นรูปหัวใจ"],
  bent(b, "L", 0.8), bent(b, "R", 0.8)];
const pHandHead = both((b, s, o) => [
  [2, ramp(b.dist(b.hand(s), b.headTop()) / b.S, 0.65, 0.3), "วางมือบนหัว"],
  [1, ramp(b.up(b.j(s, "w"), NOSE), 0.25, 0.4), "วางมือให้สูงขึ้น บนกลางหัว"],
  [0.8, ramp(b.out(s, b.j(s, "e")), 0.5, 0.8), "กางศอกออกข้าง"],
  armDown(b, o)]);
const pDisco = both((b, s, o) => {
  const w1 = b.j(s, "w"), w2 = b.j(o, "w");
  return [straight(b, s, 1), straight(b, o, 1),
    [1.5, ramp(b.up(w1, NOSE), 0.25, 0.6), "ชี้มือหนึ่งขึ้นฟ้าเฉียงๆ"],
    [0.8, ramp(b.out(s, w1), 0.4, 0.8), "ชี้ขึ้นเฉียงออกด้านข้าง"],
    [1.5, ramp(b.up(w2, b.j(o, "s")), -0.6, -1.1), "ชี้อีกมือลงพื้นเฉียงๆ"],
    [0.8, ramp(b.out(o, w2), 0.8, 1.2), "ชี้ลงเฉียงออกด้านข้าง"]];
});
function pAirplane(b) {
  const out = [[1, ramp(b.nd(15, 16), 2.0, 2.8), "กางแขนออกให้สุด"]];
  for (const s of ["L", "R"]) {
    out.push(straight(b, s));
    out.push([1, ramp(Math.abs(b.up(b.j(s, "w"), b.j(s, "s"))), 0.55, 0.2), "ยกแขนให้อยู่ระดับไหล่"]);
  }
  return out;
}
function pCheekV(b, hands) {
  let bestV = 0, bestNear = 0;
  for (const p of hands) {
    if (!p || p.length < 21) continue;
    const hd = new Hand(p);
    const v = wsum(cV(hd).slice(0, 5));
    const near = ramp(Math.hypot(hd.p[0][0] - b.p[NOSE][0], hd.p[0][1] - b.p[NOSE][1]) / b.S, 1.1, 0.6);
    if (v + near > bestV + bestNear) { bestV = v; bestNear = near; }
  }
  return [[2, bestV, "ชูสองนิ้วเป็นตัว V ให้กล้องเห็นชัดๆ"], [1.5, bestNear, "ยกมือที่ชูสองนิ้วมาไว้ข้างแก้ม"]];
}
function pCheeks(b) {
  const out = [];
  for (const s of ["L", "R"]) {
    out.push([1.5, ramp(b.dist(b.hand(s), NOSE) / b.S, 1.0, 0.55), "เอามือแนบแก้มทั้งสองข้าง"]);
    out.push([0.6, ramp(Math.abs(b.up(b.j(s, "w"), NOSE)), 0.6, 0.25), "มืออยู่ระดับแก้ม"]);
  }
  out.push([1, ramp(b.nd(15, 16), 0.5, 0.8), "มือสองข้างอยู่คนละฝั่งของหน้า"]);
  return out;
}
const pThink = both((b, s, o) => {
  const w2 = b.j(o, "w");
  return [[2, ramp(b.dist(b.hand(s), b.chin()) / b.S, 0.7, 0.35), "เอามือท้าวคาง"],
    bent(b, s, 0.8),
    [1, ramp(-b.out(o, w2), -0.3, 0.05), "อีกแขนพาดไว้หน้าท้อง"],
    [0.7, ramp(b.up(w2, b.j(o, "s")), -0.3, -0.6), "แขนที่พาดอยู่ต่ำกว่าอก"]];
});
const pLookFar = both((b, s, o) => {
  const eye = [(b.p[L_EYE][0] + b.p[R_EYE][0]) / 2, (b.p[L_EYE][1] + b.p[R_EYE][1]) / 2 - 0.2 * b.S];
  const up = b.up(b.j(s, "w"), NOSE);
  return [[2, ramp(b.dist(b.hand(s), eye) / b.S, 0.65, 0.3), "ป้องมือไว้เหนือคิ้ว เหมือนมองไกล"],
    [1, ramp(up, 0.45, 0.3) * ramp(up, -0.05, 0.08), "มือไว้ระดับคิ้ว ไม่ใช่บนหัว"],
    [0.8, ramp(b.out(s, b.j(s, "e")), 0.5, 0.85), "กางศอกออกข้าง"],
    armDown(b, o)];
});
const pMuscle = both((b, s, o) => {
  const e = b.j(s, "e"), w = b.j(s, "w");
  return [[1.2, ramp(Math.abs(b.up(e, b.j(s, "s"))), 0.5, 0.2), "ยกศอกขึ้นระดับไหล่"],
    [1.2, ramp(b.out(s, e), 0.7, 1.0), "กางศอกออกข้าง"],
    [1.5, ramp(b.up(w, e), 0.2, 0.6), "ตั้งแขนท่อนล่างขึ้น เบ่งกล้าม"],
    armDown(b, o),
    [0.8, ramp(b.elbow(o), 135, 155), "ปล่อยแขนอีกข้างลงตรงๆ ไม่ต้องเท้าเอว"]];
});
const pSuperhero = both((b, s, o) => [seeHips(b), straight(b, s, 1.2),
  [1.5, ramp(b.up(b.j(s, "w"), NOSE), 0.45, 0.85), "ชกหมัดขึ้นฟ้าให้สุดแขน"],
  [0.8, ramp(b.out(s, b.j(s, "w")), 0.95, 0.65), "ชูขึ้นตรงๆ"], ...onHip(b, o)]);
const pPointSide = both((b, s, o) => {
  const w = b.j(s, "w");
  return [seeHips(b), straight(b, s, 1.2),
    [1.2, ramp(Math.abs(b.up(w, b.j(s, "s"))), 0.5, 0.2), "ชี้แขนออกข้างระดับไหล่"],
    [1.2, ramp(b.out(s, w), 1.1, 1.5), "เหยียดแขนชี้ออกไปด้านข้าง"], ...onHip(b, o)];
});
function pWArms(b) {
  const out = [];
  for (const s of ["L", "R"]) {
    const e = b.j(s, "e"), w = b.j(s, "w");
    out.push([1, ramp(Math.abs(b.up(e, b.j(s, "s"))), 0.5, 0.2), "ยกศอกทั้งสองข้างขึ้นระดับไหล่"]);
    out.push([1, ramp(b.out(s, e), 0.7, 1.0), "กางศอกออกข้าง"]);
    out.push([1.2, ramp(b.up(w, e), 0.2, 0.6), "ตั้งมือขึ้นทั้งสองข้าง เป็นรูปตัว W"]);
  }
  return out;
}
const pSideStretch = both((b, s, o) => {
  const hipx = (b.p[23][0] + b.p[24][0]) / 2;
  const lean = (b.midx - hipx) / b.S;
  const sign = b.p[b.j(o, "s")][0] >= b.midx ? 1 : -1;
  const w = b.j(s, "w");
  return [seeHips(b),
    [1.5, ramp(lean * sign, 0.1, 0.35), "เอียงตัวไปด้านข้าง"],
    [1.5, ramp(b.up(w, NOSE), 0.05, 0.3), "ยกแขนขึ้นเหนือหัว"],
    [0.8, ramp(b.out(o, w), -0.45, -0.05), "เอื้อมแขนข้ามหัวไปทางที่เอียง"]];
});
function pBunny(b) {
  const out = [[1, ramp(b.nd(15, 16), 0.45, 0.75) * ramp(b.nd(15, 16), 1.6, 1.2), "มือสองข้างอยู่ข้างหัว ห่างกันนิดหน่อย"]];
  for (const s of ["L", "R"]) {
    out.push([1.5, ramp(b.up(b.j(s, "w"), NOSE), 0.1, 0.35), "ยกมือขึ้นไว้ข้างหัว สูงกว่าตา"]);
    out.push([1, ramp(b.dist(b.hand(s), b.headTop()) / b.S, 0.95, 0.6), "เอามือไว้ชิดหัว เป็นหูกระต่าย"]);
    out.push(bent(b, s, 0.8));
  }
  return out;
}
function pTwoThumbs(b, hands) {
  const vals = hands.filter((p) => p && p.length >= 21).map((p) => wsum(cThumbsUp(new Hand(p)))).sort((x, y) => y - x);
  const out = [[1.5, vals[0] || 0, "กำมือ ชูนิ้วโป้งขึ้น ให้กล้องเห็นชัดๆ"], [1.5, vals[1] || 0, "ชูนิ้วโป้งทั้งสองมือ"]];
  for (const s of ["L", "R"]) {
    const up = b.up(b.j(s, "w"), b.j(s, "s"));
    out.push([0.8, ramp(up, -1.3, -0.9) * ramp(up, 0.3, 0.0), "ยกมือไว้ระดับหน้าอก"]);
  }
  return out;
}
const pShy = (b) => [
  [1.5, ramp(b.dist(b.hand("L"), NOSE) / b.S, 0.8, 0.4), "เอามือปิดหน้า"],
  [1.5, ramp(b.dist(b.hand("R"), NOSE) / b.S, 0.8, 0.4), "เอามือปิดหน้าทั้งสองข้าง"],
  [1, ramp(b.dist(b.hand("L"), b.hand("R")) / b.S, 0.8, 0.4), "มือสองข้างชิดกันหน้าหน้า"],
  bent(b, "L", 0.6), bent(b, "R", 0.6)];

export const BODY_POSES = [
  // key, ชื่อ, ตัวตรวจ, คำอธิบาย, ต้องดูนิ้วด้วย
  ["b_hooray", "เย้!", pHooray, "ชูแขนสองข้างขึ้นเหนือหัวเป็นรูปตัว V", false],
  ["b_head_heart", "หัวใจเหนือหัว", pHeadHeart, "ยกแขนขึ้น มือแตะกันบนหัว กางศอกให้เป็นรูปหัวใจ", false],
  ["b_hips", "เท้าเอว", pHips, "มือสองข้างเท้าเอว กางศอกออก", false],
  ["b_wave_hip", "เท้าเอวโบกมือ", pWaveHip, "มือหนึ่งเท้าเอว อีกมือยกโบกข้างหัว", false],
  ["b_cross", "กอดอก", pCross, "ไขว้แขนกอดอกไว้ระดับหน้าอก", false],
  ["b_hand_head", "มือแตะหัว", pHandHead, "มือหนึ่งวางบนหัว อีกแขนปล่อยลงข้างตัว", false],
  ["b_disco", "ดิสโก้", pDisco, "แขนหนึ่งชี้ฟ้าเฉียงๆ อีกแขนชี้ลงพื้นเฉียงๆ", false],
  ["b_airplane", "เครื่องบิน", pAirplane, "กางแขนตรงออกสองข้าง ระดับไหล่", false],
  ["b_cheek_v", "สองนิ้วข้างแก้ม", pCheekV, "ชูสองนิ้วเป็นตัว V ไว้ข้างแก้ม", true],
  ["b_cheeks", "มือแนบแก้ม", pCheeks, "เอามือแนบแก้มทั้งสองข้าง", false],
  ["b_think", "ท้าวคาง", pThink, "มือหนึ่งท้าวคาง อีกแขนพาดหน้าท้อง", false],
  ["b_look_far", "มองไกล", pLookFar, "ป้องมือไว้เหนือคิ้ว เหมือนมองไปไกลๆ", false],
  ["b_muscle", "เบ่งกล้าม", pMuscle, "ยกศอกระดับไหล่ ตั้งแขนขึ้นเบ่งกล้าม", false],
  ["b_w_arms", "ตัว W", pWArms, "ยกศอกสองข้างระดับไหล่ ตั้งมือขึ้นเป็นตัว W", false],
  ["b_superhero", "ซูเปอร์ฮีโร่", pSuperhero, "ชกหมัดขึ้นฟ้า อีกมือเท้าเอว", false],
  ["b_point_side", "ชี้ทาง", pPointSide, "เหยียดแขนชี้ออกด้านข้าง อีกมือเท้าเอว", false],
  ["b_side_stretch", "ยืดเส้น", pSideStretch, "ยกแขนข้ามหัว เอียงตัวไปด้านข้าง", false],
  ["b_shy", "เขินจัง", pShy, "เอามือสองข้างปิดหน้า", false],
  ["b_bunny", "หูกระต่าย", pBunny, "ยกมือสองข้างไว้ข้างหัว เป็นหูกระต่าย", false],
  ["b_two_thumbs", "เยี่ยมสองมือ", pTwoThumbs, "ชูนิ้วโป้งทั้งสองมือไว้ระดับหน้าอก", true],
];
const BODY_BY_KEY = Object.fromEntries(BODY_POSES.map((p) => [p[0], p]));

export function judgeBody(key, body, hands) {
  const fn = BODY_BY_KEY[key][2];
  if (!body) return { score: 0, ok: false, checks: [], hint: "ยืนให้กล้องเห็นตัวตั้งแต่หัวถึงเอว" };
  const b = new Body(body);
  const checks = fn(b, hands || []);
  // ตัดสินจากแขนที่กล้องเห็นจริงเท่านั้น ไม่ใช่จุดที่ AI เดา
  checks.push([1.2, ramp(b.vis(11, 12, 13, 14, 15, 16), 0.35, 0.65), "ให้กล้องเห็นแขนทั้งสองข้างชัดๆ"]);
  return finish(checks, "body");
}
