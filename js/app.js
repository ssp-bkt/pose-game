// เกมทำท่าตามให้เป๊ะ (เวอร์ชันเว็บ)
// กล้อง -> MediaPipe Pose (หลายคน) + Hand (เมื่อจำเป็น) ทำงานในเบราว์เซอร์ -> ตรวจทีละคน -> ผ่านเมื่อถูก >= 60% ของคนในกล้อง
// ?demo  = ทดสอบโดยไม่ใช้กล้อง (ใช้ข้อมูลท่าจาก dev/fixtures.json), ?demo=2 = สองคน
import { judgeHand, judgeBody, HAND_POSES, BODY_POSES, MARKS } from "./judge.js?v=17";

const MP_VER = "0.10.14";
const MP_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}`;
const POSE_MODEL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";
const HAND_MODEL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

const READ_TIME = 5;      // วินาทีให้อ่านท่า (ผู้เล่นจริงบอกว่า 10 วินาทีนานไป)
const ROUND_TIME = 30;    // วินาทีต่อท่า
const PASS_SHOW = 2.2;    // วินาทีที่โชว์ "ถูกต้อง"
const HOLD = 1.0;         // ต้องค้างท่าไว้กี่วินาที
const GRACE = 0.4;        // AI จับเพี้ยนได้ไม่เกินเท่านี้ (วินาที) โดยไม่เริ่มนับค้างท่าใหม่
const NEED_SHARE = 0.6;   // ต้องถูกกี่ส่วนของคนในกล้อง
const MAX_PEOPLE = 6;

const params = new URLSearchParams(location.search);
const DEMO = params.has("demo") ? Math.max(1, parseInt(params.get("demo") || "1", 10) || 1) : 0;

// ท่าที่ใช้ในเกม: คัดเฉพาะท่าที่ AI เห็นชัด (ไม่มีมือบังกัน นิ้วไม่ไขว้ ไม่ปิดหน้า ไม่ต้องเห็นเอว)
// ท่าอื่นยังมีตัวตรวจอยู่ใน judge.js ใส่กลับได้ด้วยการเพิ่มชื่อในรายการนี้
const HAND_KEYS = ["big_heart", "v", "palm", "thumbs_up", "ok", "point_up", "rock", "call", "ily", "fist"];
const BODY_KEYS = ["b_hooray", "b_head_heart", "b_airplane", "b_w_arms", "b_bunny", "b_cheeks", "b_cross", "b_muscle", "b_hand_head", "b_look_far"];
const pick = (list, keys) => keys.map((k) => list.find((p) => p[0] === k)).filter(Boolean);
const HAND_SET = pick(HAND_POSES, HAND_KEYS).map(([key, name, hands, , desc]) => ({ key, name, desc, hands, set: "hand", sign: false }));
const BODY_SET = pick(BODY_POSES, BODY_KEYS).map(([key, name, , desc, sign]) => ({ key, name, desc, hands: 0, set: "body", sign }));
const INFO = Object.fromEntries([...HAND_SET, ...BODY_SET].map((q) => [q.key, q]));
const SETS = { hand: HAND_SET, body: BODY_SET };
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- เก็บในเครื่อง (ทีม คะแนนสูงสุด)
function load(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* โหมดส่วนตัว: ไม่เป็นไร */ }
}
let T = load("pg-teams", { teams: [], current: null, nextId: 1 });
// คะแนนทีม = คะแนนดีที่สุดของท่าโพส + คะแนนดีที่สุดของท่ามือ (เล่นซ้ำกี่รอบก็เก็บรอบที่ดีที่สุดของแต่ละชุด)
for (const t of T.teams) {        // ข้อมูลทีมแบบเก่า (คะแนนบวกสะสม) -> ย้ายไปเป็นคะแนนดีสุดของท่าโพส
  if (t.bestBody === undefined) { t.bestBody = t.total || 0; t.bestHand = 0; }
  t.total = t.bestBody + t.bestHand;
}
let BEST = load("pg-best", {});

const G = {
  state: "ready", set: load("pg-set", "body"), level: load("pg-level", "hard"), order: [], i: 0,
  points: 0, streak: 0, cleared: 0, skipped: 0, t0: 0, tRead: 0, since: null, shown: 0, gain: 0, single: null,
};

const team = (id) => T.teams.find((t) => t.id === id) || null;
const teamLabel = (name) => (name.startsWith("ทีม") ? name : "ทีม " + name);   // ไม่ให้ขึ้น "ทีม ทีม..."

// ---------------------------------------------------------------- รูปตอนทำท่าถูก
// เก็บไว้ในหน่วยความจำของหน้าเว็บนี้เท่านั้น (ปิดหรือรีเฟรชหน้าแล้วหาย ไม่ถูกส่งไปไหน)
let gamePhotos = [];                 // รูปของเกมที่กำลังเล่น / เพิ่งจบ
const teamPhotos = new Map();        // team id -> รูปของเกมล่าสุดของทีมนั้น
const snapCanvas = document.createElement("canvas");
function snap(key, ok = true) {
  const scale = Math.min(1, 1280 / W);
  snapCanvas.width = Math.round(W * scale); snapCanvas.height = Math.round(H * scale);
  const g = snapCanvas.getContext("2d");
  g.save();
  if (video && !DEMO) { g.translate(snapCanvas.width, 0); g.scale(-1, 1); g.drawImage(video, 0, 0, snapCanvas.width, snapCanvas.height); }
  else g.drawImage(canvas, 0, 0, snapCanvas.width, snapCanvas.height);
  g.restore();
  const entry = { key, name: INFO[key].name, ok, url: "" };
  gamePhotos.push(entry);
  snapCanvas.toBlob((b) => { if (b) { entry.url = URL.createObjectURL(b); galleryDrawn = ""; boardDrawn = ""; render(lastView); } }, "image/jpeg", 0.88);
}
// ---------------------------------------------------------------- รูปรวม: ทุกท่าในภาพเดียว พร้อมชื่อทีม
let gameCollage = null;              // { url, name } ของเกมที่เพิ่งจบ
const teamCollage = new Map();       // team id -> รูปรวมของเกมล่าสุด
function loadImg(url) {
  return new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = url; });
}
async function makeCollage(photos, title, sub, points) {
  // รอให้รูปท่าสุดท้ายแปลงไฟล์เสร็จ (ใช้เวลาไม่ถึงวินาที)
  for (let k = 0; k < 40 && photos.some((p) => !p.url); k++) await new Promise((r) => setTimeout(r, 50));
  const list = photos.filter((p) => p.url);
  if (!list.length) return null;
  const FONT = '"IBM Plex Sans Thai", "Leelawadee UI", sans-serif';
  try {
    await Promise.all([200, 300, 500].map((w) => document.fonts.load(`${w} 40px "IBM Plex Sans Thai"`, "ทีม 0123"))
      .concat(document.fonts.load('600 22px "Dancing Script"', "by ssp")));
  } catch { /* ใช้ฟอนต์สำรอง */ }
  const imgs = await Promise.all(list.map((p) => loadImg(p.url)));
  const n = list.length;

  // ภาพ 16:9 เต็มจอ: หัวภาพ + ตารางรูปที่เต็มพื้นที่ที่เหลือพอดี
  const CW = 1920, CH = 1080, pad = 40, gap = 12, headH = 214;
  const gw = CW - pad * 2, gh = CH - headH - pad;
  const photoAR = imgs[0] ? imgs[0].width / imgs[0].height : 4 / 3;
  // ลองจัดทั้งแบบเรียงเป็นแถว และแบบเรียงเป็นคอลัมน์ ทุกแบบเต็มพื้นที่พอดี
  // แล้วเลือกแบบที่ช่องรูปใกล้สัดส่วนรูปจริงที่สุด (ตัดขอบรูปน้อยสุด)
  function layout(groups, byRow) {
    const cells = [];
    const G = groups.length;
    const along = byRow ? gh : gw, across = byRow ? gw : gh;
    const size = (along - gap * (G - 1)) / G;
    groups.forEach((k, gi) => {
      const each = (across - gap * (k - 1)) / k;
      for (let j = 0; j < k; j++) {
        cells.push(byRow
          ? { x: pad + j * (each + gap), y: headH + gi * (size + gap), w: each, h: size }
          : { x: pad + gi * (size + gap), y: headH + j * (each + gap), w: size, h: each });
      }
    });
    return cells;
  }
  let best = null;
  for (const byRow of [true, false]) {
    for (let r = 1; r <= n; r++) {
      const groups = Array.from({ length: r }, (_, i) => Math.floor(n / r) + (i < n % r ? 1 : 0));
      const cells = layout(groups, byRow);
      const cost = cells.reduce((sum, q) => sum + Math.log(q.w / q.h / photoAR) ** 2, 0);
      if (!best || cost < best.cost - 1e-9) best = { cells, cost };
    }
  }
  const c = document.createElement("canvas");
  c.width = CW; c.height = CH;
  const g = c.getContext("2d");
  const font = (w, px) => `${w} ${px}px ${FONT}`;
  const rr = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };

  // พื้นหลังพาสเทลฟุ้งแบบเดียวกับหน้าเว็บ
  g.fillStyle = "#f4f1f7"; g.fillRect(0, 0, CW, CH);
  for (const [x, y, rad, col] of [[200, -80, 700, "rgba(207,226,246,.9)"], [1750, 150, 600, "rgba(248,219,230,.9)"], [1000, 1150, 760, "rgba(221,213,244,.8)"]]) {
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, col); gr.addColorStop(1, "rgba(244,241,247,0)");
    g.fillStyle = gr; g.fillRect(0, 0, CW, CH);
  }

  // หัวภาพ: โลโก้ชื่อเกมด้านบน + "by ssp" ห้อยชิดขวาใต้ชื่อ (แบบโฟโต้บูธ chaechae)
  //         ชื่อทีมตัวบางมินิมอล | คะแนนด้านขวา
  g.textBaseline = "alphabetic";
  g.fillStyle = "#1d2733"; g.font = font(400, 38);
  const gameTxt = "ทำท่าตามให้เป๊ะ";
  g.fillText(gameTxt, pad, 64);
  const gx = pad + g.measureText(gameTxt).width;
  g.font = '600 26px "Dancing Script", cursive';
  g.textAlign = "right"; g.fillStyle = "#7b8796";
  g.fillText("by ssp", gx - 1, 94);
  g.textAlign = "left";
  g.fillStyle = "#1d2733"; g.font = font(200, 80);
  const right = 520;
  let t = title;
  while (g.measureText(t).width > CW - pad * 2 - right && t.length > 3) t = t.slice(0, -2);
  if (t !== title) t += "…";
  g.fillText(t, pad - 4, 186);
  g.textAlign = "right";
  g.fillStyle = "#1d2733"; g.font = font(200, 84);
  g.fillText(points.toLocaleString("en-US"), CW - pad, 146);
  g.fillStyle = "#7b8796"; g.font = font(400, 22);
  g.fillText(sub, CW - pad, 186);
  g.textAlign = "left";

  // ตารางรูป: เต็มพื้นที่พอดี รูปตัดขอบให้เต็มช่อง
  best.cells.forEach((q, i) => {
    const { x, y, w: cw, h: ch } = q, p = list[i], im = imgs[i];
    g.save(); rr(x, y, cw, ch, 14); g.clip();
    g.fillStyle = "#141c26"; g.fillRect(x, y, cw, ch);
    if (im) {
      const s = Math.max(cw / im.width, ch / im.height);
      // ตัดขอบแนวตั้งโดยเก็บส่วนบนไว้มากกว่า (หัวคนเล่นไม่โดนตัด)
      g.drawImage(im, x + (cw - im.width * s) / 2, y + (ch - im.height * s) * 0.3, im.width * s, im.height * s);
    }
    // แถบชื่อท่าด้านล่างแบบไล่เงา
    const fh = Math.min(96, ch * 0.32);
    const gr = g.createLinearGradient(0, y + ch - fh, 0, y + ch);
    gr.addColorStop(0, "rgba(20,28,38,0)"); gr.addColorStop(1, "rgba(20,28,38,.72)");
    g.fillStyle = gr; g.fillRect(x, y + ch - fh, cw, fh);
    const fs = Math.max(18, Math.min(30, Math.min(ch, cw * 0.6) * 0.075));
    g.font = font(300, fs); g.fillStyle = "rgba(255,255,255,.75)";
    const num = String(i + 1).padStart(2, "0");
    g.fillText(num, x + 16, y + ch - 16);
    const nx = x + 22 + g.measureText(num).width;
    // ผ่าน / ไม่ผ่าน: จุดสีกับคำสั้นๆ ชิดขวา
    const tag = p.ok === false ? "ไม่ผ่าน" : "ผ่าน";
    g.font = font(500, fs * 0.72);
    const tw = g.measureText(tag).width;
    g.textAlign = "right"; g.fillStyle = "rgba(255,255,255,.9)";
    g.fillText(tag, x + cw - 16, y + ch - 18);
    g.textAlign = "left";
    g.fillStyle = p.ok === false ? "#ef7d6f" : "#6fd39a";
    g.beginPath(); g.arc(x + cw - 16 - tw - 12, y + ch - 18 - fs * 0.24, fs * 0.2, 0, Math.PI * 2); g.fill();
    g.font = font(500, fs); g.fillStyle = "#fff";
    let label = p.name;
    while (g.measureText(label).width > cw - (nx - x) - tw - 52 && label.length > 2) label = label.slice(0, -1);
    g.fillText(label, nx, y + ch - 16);
    g.restore();
  });
  const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.92));
  return blob ? { url: URL.createObjectURL(blob), name: title } : null;
}
function thaiDate() {
  try { return new Date().toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" }); } catch { return ""; }
}

function photoFile(p, n, teamName) {
  return cleanName(`${GAME_NAME}-${whoName(teamName)}-${String(n + 1).padStart(2, "0")}-${p.name}${p.ok === false ? "-ไม่ผ่าน" : ""}.jpg`);
}

// ---------------------------------------------------------------- สถิติการใช้งาน (เก็บในเครื่องนี้ ไม่หายตอนรีเซ็ตเกม)
let STATS = load("pg-stats", { games: 0, teams: 0, best: 0, bestTeam: "", bestDate: "" });

// ตัวนับรวมทุกเครื่อง: บริการนับฟรี Abacus (ตัวเดียวกับเว็บโฟโต้บูธ)
// ส่งแค่การนับ +1 ตอนจบเกม ไม่ส่งรูปหรือข้อมูลอื่น นับเฉพาะบนเว็บจริง (github.io) ไม่นับตอนทดสอบ
const COUNT_URL = "https://abacus.jasoncameron.dev", COUNT_NS = "ssp-pose-game";
const countLive = () => /github\.io$/.test(location.hostname) && !DEMO;
let allGames = null;                 // จำนวนรอบที่ทุกคนเล่นไปแล้ว (null = ยังไม่รู้ / ต่อไม่ได้)
function cfetch(u) { const ac = new AbortController(); setTimeout(() => ac.abort(), 8000); return fetch(u, { signal: ac.signal }); }
async function loadAllGames() {
  try {
    const r = await cfetch(`${COUNT_URL}/get/${COUNT_NS}/games`);
    if (r.status === 404) allGames = 0;               // ยังไม่เคยมีใครเล่นจบ
    else if (r.ok) { const j = await r.json(); if (typeof j.value === "number") allGames = j.value; }
  } catch { /* ต่อไม่ได้: ไม่แสดงตัวเลข */ }
  render(lastView);
}
function countGame() {
  if (!countLive()) return;
  cfetch(`${COUNT_URL}/hit/${COUNT_NS}/games`).then((r) => r.ok && r.json())
    .then((j) => { if (j && typeof j.value === "number") { allGames = j.value; render(lastView); } }).catch(() => {});
}

function statsHtml() {
  const s = STATS;
  return `<div class="stat all"><span>ทุกคนเล่นไปแล้ว</span><b>${allGames === null ? "–" : allGames.toLocaleString("en-US")}</b> รอบ<small class="muted2">รวมทุกเครื่อง</small></div>`
    + `<div class="stat"><span>เครื่องนี้เล่นไป</span><b>${s.games}</b> รอบ</div>`
    + `<div class="stat"><span>ทีมที่ร่วมเล่น</span><b>${s.teams}</b> ทีม</div>`
    + `<div class="stat"><span>คะแนนสูงสุดที่เคยทำได้</span><b>${s.best}</b><small class="bestBy"></small></div>`;
}
function fillStats(el) {
  const sig = JSON.stringify([STATS, allGames]);
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  el.innerHTML = statsHtml();
  el.querySelector(".bestBy").textContent = STATS.bestTeam ? `${STATS.bestTeam}${STATS.bestDate ? " · " + STATS.bestDate : ""}` : "ยังไม่มี";
}
// ชื่อไฟล์ = ชื่อเกม + ชื่อทีม (+ ลำดับและชื่อท่า)
const GAME_NAME = "ทำท่าตามให้เป๊ะ";
const cleanName = (s) => s.replace(/[\\/:*?"<>|]/g, "").trim();
function whoName(teamName) {
  return teamName || (G.single ? "ฝึกท่า" : team(T.current)?.name) || "ไม่มีทีม";
}
function collageFile(teamName) {
  return cleanName(`${GAME_NAME}-${whoName(teamName)}-รูปรวม.jpg`);
}
function openPhoto(p, n, teamName) {
  if (!p.url) return;
  $("photoBig").src = p.url;
  setText($("photoName"), n < 0 ? (teamName ? `รูปรวม · ${teamLabel(teamName)}` : p.name) : `${n + 1}. ${p.name}`);
  $("photoSave").href = p.url;
  $("photoSave").download = n < 0 ? collageFile(teamName) : photoFile(p, n, teamName);
  $("photoPanel").hidden = false;
}
function addTeam(name) {
  name = (name || "").trim().slice(0, 24);
  if (!name) return;
  const same = T.teams.find((t) => t.name === name);
  if (same) T.current = same.id;
  else {
    const t = { id: T.nextId++, name, total: 0, bestBody: 0, bestHand: 0, games: 0, last: 0 }; T.teams.push(t); T.current = t.id;
    STATS.teams++; save("pg-stats", STATS);
  }
  save("pg-teams", T);
}

// ---------------------------------------------------------------- ลำดับเกม
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function newOrder(which) {
  const keys = shuffle(SETS[which].map((q) => q.key));
  const first = which === "hand" ? "big_heart" : "b_head_heart";
  keys.splice(keys.indexOf(first), 1);
  keys.unshift(first);
  return keys;
}
function start(which, single = null) {
  which = which || G.set;
  Object.assign(G, { set: which, i: 0, points: 0, streak: 0, cleared: 0, skipped: 0, single,
    order: single ? [single] : newOrder(which) });
  gamePhotos = [];          // รูปเก่าของทีมยังอยู่ใน teamPhotos
  gameCollage = null;
  galleryDrawn = "";
  beginRound();
}
function beginRound() {
  const now = clock();
  Object.assign(G, { state: "read", tRead: now, t0: now, since: null, gain: 0 });
  for (const p of people.values()) p.ema = 0;
}
function advance() {
  G.i++;
  if (G.i >= G.order.length) {
    G.state = "done";
    const t = team(T.current);
    if (t && !G.single) {
      if (G.set === "hand") t.bestHand = Math.max(t.bestHand || 0, G.points);
      else t.bestBody = Math.max(t.bestBody || 0, G.points);
      t.total = (t.bestBody || 0) + (t.bestHand || 0);
      t.games += 1; t.last = G.points; save("pg-teams", T);
      teamPhotos.set(t.id, gamePhotos);
      boardDrawn = "";
    }
    // รวมรูปทุกท่าเป็นภาพเดียว พร้อมชื่อทีม
    const photos = gamePhotos, forTeam = t && !G.single ? t.id : null;
    // ชื่อใหญ่บนรูปรวม = ชื่อทีมเท่านั้น ไม่มีทีม (หรือโหมดฝึก) ปล่อยว่าง (ชื่อเกมมีอยู่มุมซ้ายบนแล้ว)
    const title = t && !G.single ? teamLabel(t.name) : "";
    const sub = `คะแนน · ทำได้ ${G.cleared}/${G.order.length} ท่า` + (forTeam !== null ? ` · รวมทีม ${t.total.toLocaleString("en-US")}` : "") + ` · ${thaiDate()}`;
    makeCollage(photos, title, sub, G.points).then((col) => {
      // เก็บรูปรวมให้ทีมเสมอ แม้ทีมถัดไปจะเริ่มเล่นไปแล้ว
      if (col && forTeam !== null && team(forTeam)) teamCollage.set(forTeam, col);
      if (photos === gamePhotos) gameCollage = col;      // หน้าจบเกมยังเป็นเกมนี้อยู่
      galleryDrawn = ""; boardDrawn = "";
      render(lastView);
    });
    if (!G.single && G.points > (BEST[G.set] || 0)) { BEST[G.set] = G.points; save("pg-best", BEST); }
    G.record = false;
    if (!G.single) {
      STATS.games++;
      countGame();                                   // ตัวนับรวมทุกเครื่อง
      if (G.points > STATS.best) {
        Object.assign(STATS, { best: G.points, bestTeam: t ? teamLabel(t.name) : "ไม่มีทีม", bestDate: thaiDate() });
        G.record = true;
      }
      save("pg-stats", STATS);
    }
  } else beginRound();
}
function command(c) {
  if (c === "start") start();
  else if (c === "skip" && ["read", "play", "timeout"].includes(G.state)) {
    if (G.state === "play") snap(G.order[G.i], false);      // ไม่ผ่าน: เก็บช็อตสุดท้ายไว้
    G.skipped++; G.streak = 0; advance();
  }
  else if (c.startsWith("pick:") && INFO[c.slice(5)]) start(INFO[c.slice(5)].set, c.slice(5));
  else if (c === "easy" || c === "hard") { G.level = c; save("pg-level", c); }
  else if (c === "menu") G.state = "ready";
  else if (c.startsWith("set:")) { G.set = c.slice(4); save("pg-set", G.set); }
  else if (c.startsWith("team_add:")) addTeam(c.slice(9));
  else if (c.startsWith("team_pick:")) {
    const id = +c.slice(10);
    if (team(id) && ["ready", "done", "board"].includes(G.state)) { T.current = id; save("pg-teams", T); }
  } else if (c === "board") G.state = "board";
  else if (c === "reset_all") {
    T = { teams: [], current: null, nextId: 1 }; save("pg-teams", T);
    for (const list of [gamePhotos, ...teamPhotos.values()]) for (const p of list) if (p.url) URL.revokeObjectURL(p.url);
    for (const col of [gameCollage, ...teamCollage.values()]) if (col) URL.revokeObjectURL(col.url);
    teamPhotos.clear(); teamCollage.clear(); gamePhotos = []; gameCollage = null; galleryDrawn = ""; boardDrawn = "";
    Object.assign(G, { state: "ready", points: 0, streak: 0, cleared: 0, skipped: 0, order: [], i: 0 });
  }
  render(lastView);
}
function setMarks() {
  const easy = G.level === "easy";
  MARKS.hand[0] = easy ? 88 * 0.9 : 88; MARKS.hand[1] = easy ? 0.65 * 0.78 : 0.65;
  // ท่าโพส: ผ่อนกว่าท่ามือ (ผู้เล่นทำถูกแล้วแต่ AI ไม่ให้ผ่าน) ดูภาพรวมมากกว่าบังคับทุกข้อ
  MARKS.body[0] = easy ? 70 : 78; MARKS.body[1] = easy ? 0.28 : 0.4;
}
const clock = () => performance.now() / 1000;

// ---------------------------------------------------------------- กล้องและ AI
let video = null, poseAI = null, handAI = null, handLoading = null, ready = false;
let W = 1280, H = 720;
const people = new Map();     // id -> { ema, lm, cx, cy, seen }
let nextPersonId = 1;

async function openCamera() {
  const gateTitle = $("gateTitle"), gateText = $("gateText"), gateBtn = $("gateBtn");
  gateBtn.disabled = true;
  gateTitle.textContent = "กำลังเปิดกล้อง...";
  gateText.textContent = "ถ้าเบราว์เซอร์ถามขอใช้กล้อง ให้กด \"อนุญาต\"";
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("no api"), { name: "NoApi" });
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
    });
    video = document.createElement("video");
    video.muted = true; video.playsInline = true; video.srcObject = stream;
    await video.play();
    W = video.videoWidth || 1280; H = video.videoHeight || 720;
  } catch (e) {
    gateBtn.disabled = false;
    gateBtn.textContent = "ลองอีกครั้ง";
    gateTitle.textContent = "เปิดกล้องไม่ได้";
    gateText.textContent =
      e.name === "NotAllowedError" ? "เบราว์เซอร์ไม่ได้อนุญาตให้ใช้กล้อง กดรูปกล้องหรือรูปแม่กุญแจที่ช่องที่อยู่เว็บ เลือก \"อนุญาต\" แล้วกดลองอีกครั้ง"
      : e.name === "NotFoundError" || e.name === "OverconstrainedError" ? "ไม่พบกล้องในเครื่องนี้"
      : e.name === "NotReadableError" ? "กล้องถูกโปรแกรมอื่นใช้อยู่ ปิดโปรแกรมนั้นก่อน แล้วกดลองอีกครั้ง"
      : e.name === "NoApi" ? "เบราว์เซอร์นี้ใช้กล้องไม่ได้ ลองเปิดด้วย Chrome, Edge หรือ Safari รุ่นใหม่"
      : "เปิดกล้องไม่ได้ (" + e.name + ")";
    return;
  }
  gateTitle.textContent = "กำลังโหลด AI...";
  gateText.textContent = "ครั้งแรกจะโหลดนานสักครู่ (ไม่กี่ MB)";
  try {
    const vision = await import(`${MP_URL}/vision_bundle.mjs`);
    const files = await vision.FilesetResolver.forVisionTasks(`${MP_URL}/wasm`);
    poseAI = await makeTask(vision.PoseLandmarker, files, {
      baseOptions: { modelAssetPath: POSE_MODEL },
      runningMode: "VIDEO", numPoses: MAX_PEOPLE,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
    // รอบแรกของ AI ช้า (เบราว์เซอร์เตรียมการ์ดจอ) จึงรันทิ้งหนึ่งครั้งก่อนเริ่มเล่น
    gateText.textContent = "กำลังเตรียม AI อีกนิด...";
    poseAI.detectForVideo(video, performance.now());
    handLoading = makeTask(vision.HandLandmarker, files, {
      baseOptions: { modelAssetPath: HAND_MODEL },
      runningMode: "VIDEO", numHands: MAX_PEOPLE * 2,
      minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    }).then((h) => { h.detectForVideo(video, performance.now()); handAI = h; }).catch(() => { handLoading = null; });
  } catch (e) {
    console.error(e);
    gateBtn.disabled = false;
    gateBtn.textContent = "ลองอีกครั้ง";
    gateTitle.textContent = "โหลด AI ไม่สำเร็จ";
    gateText.textContent = "เช็กอินเทอร์เน็ตแล้วกดลองอีกครั้ง";
    return;
  }
  ready = true;
  $("gatePanel").hidden = true;
}
async function makeTask(Task, files, opts) {
  try { return await Task.createFromOptions(files, { ...opts, baseOptions: { ...opts.baseOptions, delegate: "GPU" } }); }
  catch { return await Task.createFromOptions(files, { ...opts, baseOptions: { ...opts.baseOptions, delegate: "CPU" } }); }
}

const visOf = (q) => {
  if (q.x < -0.02 || q.x > 1.02 || q.y < -0.02 || q.y > 1.02) return 0;
  return q.visibility === undefined || q.visibility === null ? 1 : q.visibility;
};

function smoothBody(p, pts) {
  if (!p.lm || p.lm.length !== pts.length) { p.lm = pts.map((q) => q.slice()); return p.lm; }
  p.lm = p.lm.map((o, i) => {
    const q = pts[i], a = q[3] > 0.5 ? 0.6 : 0.3;
    return [o[0] + a * (q[0] - o[0]), o[1] + a * (q[1] - o[1]), q[2], o[3] + 0.5 * (q[3] - o[3])];
  });
  return p.lm;
}

// จับคู่คนในเฟรมนี้กับคนเฟรมก่อน (จากกลางไหล่) ให้เลขและค่าที่เกลี่ยไว้ไม่สลับคน
function trackPeople(bodies) {
  const used = new Set(), ids = [];
  for (const b of bodies) {
    const cx = (b[11][0] + b[12][0]) / 2, cy = (b[11][1] + b[12][1]) / 2;
    let best = null, bestD = 0.2 * W;
    for (const [id, p] of people) {
      if (used.has(id)) continue;
      const d = Math.hypot(p.cx - cx, p.cy - cy);
      if (d < bestD) { bestD = d; best = id; }
    }
    if (best === null) { best = nextPersonId++; people.set(best, { ema: 0, lm: null, cx, cy, seen: 0 }); }
    const p = people.get(best);
    p.cx = cx; p.cy = cy; p.seen = 0;
    used.add(best); ids.push(best);
  }
  for (const [id, p] of people) if (!used.has(id) && ++p.seen > 30) people.delete(id);
  return ids;
}

function boxOf(points, pad) {
  const xs = [], ys = [];
  for (const q of points) if (q[3] === undefined || q[3] > 0.5) { xs.push(q[0]); ys.push(q[1]); }
  if (!xs.length) return null;
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const px = (x1 - x0) * pad + 10, py = (y1 - y0) * pad + 10;
  return [Math.max(0, x0 - px), Math.max(0, y0 - py * 1.6), Math.min(W, x1 + px) - Math.max(0, x0 - px), Math.min(H, y1 + py) - Math.max(0, y0 - py * 1.6)];
}

// ---------------------------------------------------------------- ข้อมูลทดสอบ (?demo)
let demoCases = null;
async function loadDemo() {
  try { demoCases = await (await fetch("dev/fixtures.json")).json(); } catch { demoCases = []; }
  try {
    const more = await (await fetch("dev/hand_fixtures.json")).json();
    for (const [k, hands] of Object.entries(more)) demoCases.push({ name: k + "#0", kind: "hand", hands });
  } catch { /* ไม่มีก็ได้ */ }
}
function demoFrame(key) {
  const c = demoCases?.find((x) => x.name === key + "#0") || demoCases?.find((x) => x.name === key.replace("thumbs_up", "thumbs") + "#0");
  const bodies = [], hands = [];
  const wrong = Math.min(DEMO, parseInt(params.get("wrong") || "0", 10) || 0);   // ?wrong=N: N คนทำท่าผิด
  const bad = demoCases?.find((x) => x.name === (key === "b_cross" ? "b_hooray" : "b_cross") + "#0");
  for (let n = 0; n < DEMO; n++) {
    const dx = (n - (DEMO - 1) / 2) * 420;
    if (n < wrong && bad) {
      bodies.push(bad.body.map((q) => [q[0] * 1.3 + W / 2 + dx, q[1] * 1.3 + H * 0.95, 0, q[3]]));
    } else if (c && c.body) {
      bodies.push(c.body.map((q) => [q[0] * 1.3 + W / 2 + dx, q[1] * 1.3 + H * 0.95, 0, q[3]]));
    }
    if (c && c.hands && c.kind === "hand") for (const h of c.hands) hands.push(h.map((q) => [q[0] * 1.2 + W / 2 - 360 + dx, q[1] * 1.2 + 20, q[2]]));
  }
  return { bodies, hands };
}

// ---------------------------------------------------------------- ทีละเฟรม
let lastView = null, lastVideoTime = -1;

function frame() {
  requestAnimationFrame(frame);
  if (DEMO) return;                    // โหมดจำลองเดินด้วยตัวจับเวลา (ด้านล่าง) ทดสอบได้แม้แท็บถูกซ่อน
  if (ready && video && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    step(performance.now());
  }
}

function step(ts) {
  const now = clock();
  if (G.state === "read" && now - G.tRead >= READ_TIME) { G.state = "play"; G.t0 = now; }
  const playing = G.state === "play";
  const key = G.order.length && G.i < G.order.length ? G.order[G.i] : (G.set === "hand" ? "big_heart" : "b_head_heart");
  const info = INFO[key];
  setMarks();
  const needHands = info.set === "hand" || info.sign;
  if (needHands && !handAI && !handLoading && !DEMO) { /* โหลดไม่สำเร็จ: ท่ามือจะไม่ผ่าน */ }

  // 1) หาคนและมือ
  let bodies = [], hands = [];
  if (DEMO) ({ bodies, hands } = demoFrame(key));
  else {
    const pr = poseAI.detectForVideo(video, ts);
    bodies = (pr.landmarks || []).map((lm) => lm.map((q) => [q.x * W, q.y * H, q.z * W, visOf(q)]));
    if (needHands && handAI) {
      const hr = handAI.detectForVideo(video, ts);
      hands = (hr.landmarks || []).map((lm) => lm.map((q) => [q.x * W, q.y * H, q.z * W]));
    }
  }
  // นับเฉพาะคนที่กล้องเห็นหัวกับไหล่ชัด และไม่เล็กเกินไป (คนไกลๆ / รูปบนผนัง)
  bodies = bodies.filter((b) => Math.min(b[0][3], b[11][3], b[12][3]) > 0.5 && Math.hypot(b[11][0] - b[12][0], b[11][1] - b[12][1]) > 0.04 * W);
  const ids = trackPeople(bodies);
  const persons = bodies.map((b, n) => ({ id: ids[n], body: smoothBody(people.get(ids[n]), b), hands: [] }));

  // 2) แจกมือให้เจ้าของ (ข้อมือที่ใกล้ข้อมือของคนนั้นที่สุด)
  const spare = [];
  for (const h of hands) {
    let best = null, bestD = Infinity;
    for (const p of persons) {
      const S = Math.hypot(p.body[11][0] - p.body[12][0], p.body[11][1] - p.body[12][1]);
      for (const wi of [15, 16]) {
        const d = Math.hypot(p.body[wi][0] - h[0][0], p.body[wi][1] - h[0][1]) / S;
        if (d < 0.9 && d < bestD) { bestD = d; best = p; }
      }
    }
    if (best) best.hands.push(h); else spare.push(h);
  }
  if (persons.length === 1) persons[0].hands.push(...spare);
  else if (!persons.length && spare.length && info.set === "hand") persons.push({ id: 0, body: null, hands: spare });

  // 3) ตรวจทีละคน
  const results = [];
  for (const p of persons) {
    const v = info.set === "body" ? judgeBody(key, p.body, p.hands) : judgeHand(key, p.hands);
    const st = people.get(p.id);
    let score = v.score;
    if (st) { st.ema = st.ema * 0.6 + v.score * 0.4; score = st.ema; }
    const pts = p.body || p.hands.flat().map((q) => [q[0], q[1], 0, 1]);
    results.push({ ...p, ok: v.ok, score: Math.round(score), hint: v.hint, box: boxOf(pts, p.body ? 0.08 : 0.15) });
  }
  results.sort((a, b) => (b.box ? b.box[0] : 0) - (a.box ? a.box[0] : 0));    // เรียงจากซ้ายของจอ (ภาพกลับด้านเหมือนกระจก)
  results.forEach((r, n) => { r.n = n + 1; });

  const total = results.length;
  const need = total ? Math.max(1, Math.ceil(NEED_SHARE * total - 1e-9)) : 1;
  const right = results.filter((r) => r.ok).length;
  const groupOk = total > 0 && right >= need;

  // 4) เดินเกม
  if (playing) {
    if (groupOk) {
      G.lastOk = now;
      G.since = G.since ?? now;
      if (now - G.since >= HOLD) {
        const left = Math.max(0, ROUND_TIME - (now - G.t0));
        G.streak++; G.cleared++;
        G.gain = (100 + Math.floor(left * 5) + 20 * (G.streak - 1)) * Math.max(1, right);
        G.points += G.gain;
        G.state = "pass"; G.shown = now;
        snap(key);
      }
    } else if (G.since !== null && now - (G.lastOk || 0) > GRACE) G.since = null;   // เพี้ยนแวบเดียวไม่นับใหม่
    if (G.state === "play" && now - G.t0 > ROUND_TIME) { G.streak = 0; G.state = "timeout"; G.shown = now; snap(key, false); }
  } else if (G.state === "pass" && now - G.shown > PASS_SHOW) advance();
  else if (G.state === "timeout" && now - G.shown > PASS_SHOW + 0.8) { G.skipped++; advance(); }

  let hint;
  if (!total) hint = info.set === "body" ? "ยืนให้กล้องเห็นตัวตั้งแต่หัวถึงเอว" : "ยกมือขึ้นมาให้กล้องเห็น";
  else if (groupOk) hint = "ใช่เลย ค้างไว้อีกนิด";
  else {
    const worst = results.filter((r) => !r.ok).sort((a, b) => a.score - b.score)[0];
    hint = (total > 1 ? `คนที่ ${worst.n}: ` : "") + (worst.hint || "ใกล้แล้ว");
  }
  lastView = {
    key, info, results, total, need, right, groupOk, hint,
    score: total ? Math.min(100, Math.round(results.reduce((s, r) => s + r.score, 0) / total)) : 0,
    hold: G.since ? Math.min(1, (now - G.since) / HOLD) : 0,
    timeLeft: G.state === "play" ? Math.max(0, ROUND_TIME - (now - G.t0)) : 0,
    readLeft: G.state === "read" ? Math.max(0, Math.ceil(READ_TIME - (now - G.tRead))) : 0,
  };
  draw(lastView);
  render(lastView);
}

// ---------------------------------------------------------------- วาดภาพกล้อง + โครงคน
const canvas = $("view"), ctx = canvas.getContext("2d");
const HB = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[0,17],[17,18],[18,19],[19,20]];
const BB = [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[0,11],[0,12]];
const JOINTS = [0, 11, 12, 13, 14, 15, 16, 23, 24];

function draw(v) {
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const X = (x) => W - x;           // ภาพกลับด้านเหมือนส่องกระจก
  ctx.save();
  if (video && !DEMO) { ctx.translate(W, 0); ctx.scale(-1, 1); ctx.drawImage(video, 0, 0, W, H); }
  else { ctx.fillStyle = "#3a4b5c"; ctx.fillRect(0, 0, W, H); }
  ctx.restore();
  const lw = Math.max(3, W / 300);
  ctx.lineCap = "round";
  for (const r of v.results) {
    const col = r.ok ? "#4f9a6a" : "#e08a3c";
    if (r.body) {
      ctx.strokeStyle = col; ctx.lineWidth = lw * 1.6; ctx.globalAlpha = 0.9;
      ctx.beginPath();
      for (const [a, b] of BB) {
        const p = r.body[a], q = r.body[b];
        if (p[3] < 0.5 || q[3] < 0.5) continue;
        ctx.moveTo(X(p[0]), p[1]); ctx.lineTo(X(q[0]), q[1]);
      }
      ctx.stroke();
      ctx.globalAlpha = 1; ctx.fillStyle = "#fff"; ctx.lineWidth = lw * 0.8;
      for (const j of JOINTS) {
        const p = r.body[j];
        if (p[3] < 0.5) continue;
        ctx.beginPath(); ctx.arc(X(p[0]), p[1], lw * 1.7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }
    for (const h of r.hands) {
      ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.globalAlpha = 0.85;
      ctx.beginPath();
      for (const [a, b] of HB) { ctx.moveTo(X(h[a][0]), h[a][1]); ctx.lineTo(X(h[b][0]), h[b][1]); }
      ctx.stroke();
      ctx.globalAlpha = 1; ctx.fillStyle = "#fff";
      for (let t = 0; t < 21; t++) { ctx.beginPath(); ctx.arc(X(h[t][0]), h[t][1], t % 4 === 0 ? lw * 1.4 : lw, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
    }
    if (r.box) {
      const [bx, by, bw, bh] = r.box, x = X(bx + bw);
      ctx.strokeStyle = col; ctx.lineWidth = lw * 0.7;
      roundRect(x, by, bw, bh, 12); ctx.stroke();
      const label = `คนที่ ${r.n}` + (r.ok ? "  ถูก" : `  ${r.score}%`);
      const fs = Math.max(18, W / 55);
      ctx.font = `500 ${fs}px "IBM Plex Sans Thai", "Leelawadee UI", sans-serif`;
      const tw = ctx.measureText(label).width + fs;
      ctx.fillStyle = col;
      roundRect(x + 8, by + 8, tw, fs * 1.6, fs * 0.8); ctx.fill();
      ctx.fillStyle = "#fff"; ctx.textBaseline = "middle";
      ctx.fillText(label, x + 8 + fs / 2, by + 8 + fs * 0.82);
    }
  }
}
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// ---------------------------------------------------------------- หน้าจอ
const imgOf = (key) => `img/${key}.png`;
const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; };
const show = (el, on) => { if (el.hidden === on) el.hidden = !on; };
let teamsDrawn = "", gridDrawn = "", galleryDrawn = "", boardDrawn = "";

function render(v) {
  const st = G.state;
  const key = v ? v.key : (G.set === "hand" ? "big_heart" : "b_head_heart");
  const info = INFO[key];

  setText($("stRound"), G.order.length ? `${Math.min(G.i + 1, G.order.length)}/${G.order.length}` : `1/${SETS[G.set].length}`);
  setText($("stPoints"), String(G.points));
  setText($("stStreak"), String(G.streak));
  setText($("stTeam"), team(T.current)?.name || "ยังไม่เลือก");

  setText($("poseName"), info.name);
  const src = imgOf(key);
  if (!$("poseImg").src.endsWith(src)) $("poseImg").src = src;
  setText($("poseBadge"), info.set === "body" ? "ให้เห็นถึงเอว" : info.hands === 2 ? "ใช้สองมือ" : "ใช้มือเดียว");
  setText($("poseDesc"), info.desc);
  const good = v && v.groupOk && (st === "play" || st === "read");
  $("hintBox").classList.toggle("good", !!good);
  setText($("hintText"), !v ? (ready || DEMO ? "-" : "รอกล้อง...") : st === "read" ? "ลองทำดูได้เลย: " + v.hint : st === "play" ? v.hint : "-");

  // แถบเวลา คะแนน
  $("timeFill").style.width = `${v && st === "play" ? (100 * v.timeLeft) / ROUND_TIME : 0}%`;
  $("timeFill").classList.toggle("low", !!(v && v.timeLeft < 8));
  const sc = v && (st === "play" || st === "read") ? v.score : 0;
  setText($("scoreNum"), `${sc}%`);
  const col = sc >= 88 ? "var(--sage)" : sc >= 60 ? "var(--orange)" : "var(--coral)";
  $("scoreNum").style.color = v ? col : "var(--muted)";
  $("scoreFill").style.width = `${sc}%`; $("scoreFill").style.background = col;
  $("holdFill").style.width = `${v ? v.hold * 100 : 0}%`;
  show($("posePill"), st === "play");
  setText($("posePill"), "ท่า: " + info.name);
  const crowd = $("crowd");
  show(crowd, !!v && st === "play");
  if (v) {
    const txt = v.total === 0 ? "ยังไม่เห็นใคร" : `ถูก ${v.right}/${v.total} คน · ต้องถูก ${v.need}`;
    setText(crowd, txt);
    crowd.classList.toggle("ok", v.groupOk);
    // ช่วงอ่านท่า: บอกผลสดในแถบคำอธิบาย (ยังไม่นับคะแนน)
    setText($("readLive"), v.total === 0 ? "ตอนนี้: ยังไม่เห็นใครในกล้อง" : `ตอนนี้: ${txt} · ${v.groupOk ? "ทำได้แล้ว!" : v.hint}`);
    $("readLive").classList.toggle("ok", v.groupOk);
  }

  // นับถอยหลัง / ผล / เมนู
  show($("readPanel"), st === "read");
  if (st === "read") { setText($("readPose"), info.name); setText($("readDesc"), info.desc); setText($("readNum"), String(v ? v.readLeft : READ_TIME)); }
  show($("resultPanel"), st === "pass" || st === "timeout");
  $("resultPanel").classList.toggle("timeout", st === "timeout");
  setText($("resultTitle"), st === "pass" ? "ถูกต้อง!" : "หมดเวลา");
  setText($("resultSub"), st === "pass" ? (v && v.total > 1 ? `ถูก ${v.right}/${v.total} คน · ` : "") + `+${G.gain} คะแนน` + (G.streak > 1 ? ` · ต่อเนื่อง ${G.streak} ท่า` : "") : "ไปท่าต่อไป");

  show($("menuPanel"), st === "ready" || st === "done");
  if (st === "ready" || st === "done") {
    setText($("menuTitle"), st === "done" ? "จบเกม" : "พร้อมไหม?");
    const tn = team(T.current)?.name;
    setText($("menuSub"), st === "done"
      ? (tn && !G.single ? `${teamLabel(tn)} · ` : "") + `ทำได้ ${G.cleared} ท่า · ข้าม ${G.skipped} ท่า · คะแนน ${G.points}` + (G.record ? " · สถิติใหม่!" : "")
        + (tn && !G.single ? ` · คะแนนทีมตอนนี้ ${team(T.current).total} (ท่าโพส ${team(T.current).bestBody} + ท่ามือ ${team(T.current).bestHand})` : "")
      : !T.teams.length ? "เพิ่มชื่อทีมที่แถบด้านล่างก่อน แล้วกดเริ่มเกม (เล่นแบบไม่มีทีมก็ได้)"
      : (G.set === "hand" ? `${HAND_SET.length} ท่ามือ` : `${BODY_SET.length} ท่าโพส (ให้กล้องเห็นถึงเอว)`) + " ท่าละ 30 วินาที · เล่นได้หลายคน ต้องทำถูกอย่างน้อย 60% ของคนในกล้อง");
    setText($("startBtn"), st === "done" ? "เล่นอีกครั้ง" : "เริ่มเกม");
    fillStats($("menuStats"));
    // รูปของเกมที่เพิ่งจบ
    show($("galleryWrap"), st === "done");
    const gsig = st === "done" ? gamePhotos.map((p) => p.url).join("|") + gamePhotos.length + (gameCollage ? gameCollage.url : "") : "";
    if (st === "done" && gsig !== galleryDrawn) {
      galleryDrawn = gsig;
      // รูปรวม (ด้านบน) + รูปแยกทีละท่า (ด้านล่าง)
      const ci = $("collageImg");
      show(ci, !!gameCollage);
      if (gameCollage) { ci.src = gameCollage.url; ci.onclick = () => openPhoto({ url: gameCollage.url, name: "รูปรวม" }, -1); }
      setText($("collageNote"), gamePhotos.length && !gameCollage ? "กำลังรวมรูป..." : gameCollage ? "รูปรวม · กดที่รูปเพื่อดูใหญ่ · ด้านล่างเป็นรูปแยกทีละท่า" : "");
      show($("saveCollage"), !!gameCollage);
      if (gameCollage) { $("saveCollage").href = gameCollage.url; $("saveCollage").download = collageFile(); }
      const box = $("gallery");
      box.innerHTML = "";
      if (!gamePhotos.length) box.innerHTML = `<div class="noPhotos">เกมนี้ยังไม่มีรูป (ถ่ายให้อัตโนมัติตอนทำท่าถูก)</div>`;
      gamePhotos.forEach((p, n) => {
        const b = document.createElement("button");
        b.innerHTML = `<img alt=""><span></span>`;
        if (p.url) b.querySelector("img").src = p.url;
        b.querySelector("span").textContent = `${n + 1}. ${p.name}` + (p.ok === false ? " (ไม่ผ่าน)" : "");
        b.onclick = () => openPhoto(p, n);
        box.appendChild(b);
      });
      show($("saveAllBtn"), gamePhotos.length > 0);
    }
    for (const b of $("setSeg").querySelectorAll("button")) b.classList.toggle("on", b.dataset.set === G.set);
    for (const b of $("levelSeg").querySelectorAll("button")) b.classList.toggle("on", b.dataset.level === G.level);
    if (gridDrawn !== G.set) {
      gridDrawn = G.set;
      $("poseGrid").innerHTML = "";
      for (const q of SETS[G.set]) {
        const b = document.createElement("button");
        b.innerHTML = `<img alt="" src="${imgOf(q.key)}"><span></span>`;
        b.querySelector("span").textContent = q.name;
        b.onclick = () => command("pick:" + q.key);
        $("poseGrid").appendChild(b);
      }
    }
  }

  // คะแนนรวมทีม
  show($("boardPanel"), st === "board");
  if (st === "board") fillStats($("boardStats"));
  const sorted = [...T.teams].sort((a, b) => b.total - a.total);
  if (st === "board") {
    setText($("boardSub"), !sorted.length ? "ยังไม่มีทีม กด \"+ เพิ่มทีม\" ด้านล่าง" : sorted[0].total > 0 ? `ทีมที่นำอยู่: ${sorted[0].name}` : "ยังไม่มีทีมไหนได้คะแนน");
    const bsig = JSON.stringify(sorted) + [...teamPhotos.values()].map((l) => l.map((p) => p.url).join()).join("|")
      + [...teamCollage.values()].map((c) => c.url).join();
    if (bsig !== boardDrawn) {
      boardDrawn = bsig;
      const list = $("boardList");
      list.innerHTML = "";
      sorted.forEach((t, n) => {
        const lead = n === 0 && t.total > 0;
        const li = document.createElement("li");
        if (lead) li.className = "lead";
        li.innerHTML = `<span class="rank">${n + 1}</span><span class="tname"><b></b><small></small></span><span class="ttotal">${t.total}</span>`;
        li.querySelector("b").textContent = t.name + (lead ? "  ·  ชนะ" : "");
        li.querySelector("small").textContent = `ท่าโพสดีสุด ${t.bestBody || 0} + ท่ามือดีสุด ${t.bestHand || 0} · เล่น ${t.games} รอบ`;
        const photos = teamPhotos.get(t.id) || [];
        const col = teamCollage.get(t.id);
        if (photos.length || col) {
          const row = document.createElement("div");
          row.className = "thumbs";
          if (col) {
            const cb = document.createElement("button");
            cb.className = "collageThumb";
            cb.title = "รูปรวม";
            cb.innerHTML = `<img alt="รูปรวม">`;
            cb.querySelector("img").src = col.url;
            cb.onclick = () => openPhoto({ url: col.url, name: "รูปรวม" }, -1, t.name);
            row.appendChild(cb);
          }
          photos.forEach((p, k) => {
            const b = document.createElement("button");
            b.title = p.name;
            b.innerHTML = `<img alt="">`;
            if (p.url) b.querySelector("img").src = p.url;
            b.onclick = () => openPhoto(p, k, t.name);
            row.appendChild(b);
          });
          li.appendChild(row);
        }
        list.appendChild(li);
      });
    }
  }

  // แถบทีม
  const canPick = ["ready", "done", "board"].includes(st);
  const sig = JSON.stringify([T, canPick]);
  if (sig !== teamsDrawn) {
    teamsDrawn = sig;
    const box = $("teamChips");
    box.innerHTML = "";
    for (const t of T.teams) {
      const b = document.createElement("button");
      b.className = "teamChip" + (t.id === T.current ? " on" : "");
      b.innerHTML = "<b></b><span></span>";
      b.querySelector("b").textContent = t.name;
      b.querySelector("span").textContent = t.total;
      b.disabled = !canPick && t.id !== T.current;
      b.onclick = () => command("team_pick:" + t.id);
      box.appendChild(b);
    }
  }
  const practising = G.single && ["read", "play", "pass", "timeout", "done"].includes(st);
  setText($("modeText"), practising ? "โหมดฝึกท่าเดียว" : G.level === "easy" ? "ความเข้ม: สบายๆ" : "ความเข้ม: ต้องเป๊ะ");
  show($("boardBtn"), ["ready", "done"].includes(st));
  show($("resetBtn"), ["ready", "done", "board"].includes(st));
  show($("skipBtn"), st === "play" || st === "read");
  show($("menuBtn"), st !== "ready");
}

// ---------------------------------------------------------------- ปุ่ม
$("startBtn").onclick = () => command("start");
$("setSeg").onclick = (e) => { const b = e.target.closest("button"); if (b) { command("set:" + b.dataset.set); } };
$("levelSeg").onclick = (e) => { const b = e.target.closest("button"); if (b) command(b.dataset.level); };
$("skipBtn").onclick = () => command("skip");
$("menuBtn").onclick = () => command("menu");
$("boardBtn").onclick = () => command("board");
let armTimer = 0;
$("resetBtn").onclick = () => {
  const b = $("resetBtn");
  if (b.classList.contains("armed")) { clearTimeout(armTimer); b.classList.remove("armed"); b.textContent = "รีเซ็ตเกม"; command("reset_all"); return; }
  b.classList.add("armed"); b.textContent = "กดอีกครั้งเพื่อล้างทั้งหมด";
  armTimer = setTimeout(() => { b.classList.remove("armed"); b.textContent = "รีเซ็ตเกม"; }, 4000);
};
$("addTeamBtn").onclick = () => { $("addPanel").hidden = false; $("nameInput").value = ""; $("nameInput").focus(); };
$("addCancel").onclick = () => { $("addPanel").hidden = true; };
$("addPanel").onclick = (e) => { if (e.target === $("addPanel")) $("addPanel").hidden = true; };
$("addForm").onsubmit = (e) => {
  e.preventDefault();
  const n = $("nameInput").value.trim();
  if (!n) return;
  command("team_add:" + n);
  $("addPanel").hidden = true;
};
document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("addPanel").hidden = true; });
$("gateBtn").onclick = () => openCamera();
$("photoClose").onclick = () => { $("photoPanel").hidden = true; };
$("photoPanel").onclick = (e) => { if (e.target === $("photoPanel")) $("photoPanel").hidden = true; };
document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("photoPanel").hidden = true; });
$("saveAllBtn").onclick = async () => {
  for (const [n, p] of gamePhotos.entries()) {
    if (!p.url) continue;
    const a = document.createElement("a");
    a.href = p.url; a.download = photoFile(p, n);
    document.body.appendChild(a); a.click(); a.remove();
    await new Promise((r) => setTimeout(r, 350));     // เบราว์เซอร์บางตัวไม่ยอมโหลดหลายไฟล์พร้อมกัน
  }
};

// ---------------------------------------------------------------- เริ่ม
if (DEMO) { await loadDemo(); ready = true; setInterval(() => step(null), 100); }
else $("gatePanel").hidden = false;
loadAllGames();
// โหลดฟอนต์ที่ใช้วาดรูปรวมไว้ก่อน รูปรวมตอนจบเกมจะได้เสร็จเร็ว
try {
  for (const w of [200, 300, 400, 500]) document.fonts.load(`${w} 40px "IBM Plex Sans Thai"`, "ทีมกขค 0123456789,.");
  document.fonts.load('600 22px "Dancing Script"', "by ssp");
} catch { /* ไม่เป็นไร */ }
render(null);
requestAnimationFrame(frame);
window.__pg = { G, T: () => T, command, view: () => lastView };   // ไว้ตรวจตอนทดสอบ
