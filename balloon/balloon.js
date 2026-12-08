// ตีลูกโป่ง by ssp
// กล้อง -> MediaPipe Pose (หลายคน) ในเบราว์เซอร์ -> ตำแหน่งมือ -> ชนลูกโป่ง
// ?demo = ทดสอบโดยไม่ใช้กล้อง (มือปลอมขยับเอง), ?demo=2 = สองคน (ซ้าย/ขวา)

const MP_VER = "0.10.14";
const MP_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}`;
const POSE_MODEL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";
const MAX_PEOPLE = 6;
const TIME_MIN = 10, TIME_MAX = 600;   // เวลาเล่นที่ตั้งเองได้ (วินาที)
let GAME_TIME = 60;
const COUNT_IN = 3;

const PINK = "#e06b92", BLUE = "#3d7fc4", GOLD = "#e8b13a", SPIKE = "#2b3542";
const PASTELS = ["#e06b92", "#3d7fc4", "#3f9468", "#e08a3c", "#8a6fd1", "#d0574a", "#2fa3a3"];
// สีของแต่ละฝั่ง (ซ้ายไปขวา): สีหลัก, สีอ่อนสำหรับตัวหนังสือบนภาพกล้อง, ชื่อเริ่มต้น
const LANES = [
  { c: PINK, light: "#f4a9c2", name: "ทีมชมพู" },
  { c: BLUE, light: "#9cc4ee", name: "ทีมฟ้า" },
  { c: "#3f9468", light: "#9fd8b8", name: "ทีมเขียว" },
  { c: "#e08a3c", light: "#f5c79a", name: "ทีมส้ม" },
];
// กันจับผิด (เช่นตุ๊กตา รูปคนบนโปสเตอร์): ต้องเห็นไหล่และหน้าชัด ตัวไม่เล็กเกิน และต้องขยับมือก่อน
const MIN_VIS = 0.65, MIN_SHOULDER = 0.045, SEEN_FRAMES = 6;
const MOTION_ON = 1.2, MOTION_OFF = 0.3, MOTION_DECAY = 0.95;

const params = new URLSearchParams(location.search);
const DEMO = params.has("demo") ? Math.max(1, parseInt(params.get("demo") || "1", 10) || 1) : 0;
const $ = (id) => document.getElementById(id);
const rand = (a, b) => a + Math.random() * (b - a);
const lerp = (a, b, t) => a + (b - a) * t;
const clock = () => performance.now() / 1000;

function load(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* โหมดส่วนตัว */ }
}
const stats = load("pb-stats", { games: 0, best: 0, bestDate: "" });
// สถิติแยกตามเวลาเล่น (เล่นนานคะแนนก็มากกว่า) ของเดิมเป็นเกม 60 วินาที
if (!stats.bestBy) { stats.bestBy = {}; if (stats.best) stats.bestBy[60] = { score: stats.best, date: stats.bestDate }; }
const bestFor = (t) => stats.bestBy[t] || { score: 0, date: "" };
const timeText = (t) => t % 60 === 0 && t >= 120 ? `${t / 60} นาที` : `${t} วินาที`;

// ---------------------------------------------------------------- สถานะเกม
let mode = "solo";                 // solo | vs (แบ่งจอเป็นหลายฝั่ง)
let lanes = 2;                     // จำนวนฝั่งในโหมด vs (2-4)
let phase = "menu";                // menu | count | play | end
let names = LANES.map((l) => l.name);
let score = 0, scores = [0, 0, 0, 0], laneRR = 0, noHandSince = 0;
const laneOf = (x) => Math.max(0, Math.min(lanes - 1, Math.floor(x / (W / lanes))));
let tStart = 0, tCount = 0, spawnAt = 0, shakeUntil = 0;
let balloons = [], bits = [], floats = [], hands = [], prevHands = [];
let popped = 0;

// ---------------------------------------------------------------- เสียง (สังเคราะห์เอง ไม่ใช้ไฟล์)
let audio = null, soundOn = load("pb-sound", true);
function tone(kind) {
  if (!soundOn) return;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const t = audio.currentTime, out = audio.createGain();
    out.connect(audio.destination);
    if (kind === "pop" || kind === "gold") {
      // เสียงแตก: noise สั้นๆ ผ่าน bandpass
      const len = 0.09, buf = audio.createBuffer(1, audio.sampleRate * len, audio.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
      const src = audio.createBufferSource(), bp = audio.createBiquadFilter();
      bp.type = "bandpass"; bp.frequency.value = rand(1400, 2200); bp.Q.value = 0.8;
      src.buffer = buf; src.connect(bp); bp.connect(out);
      out.gain.setValueAtTime(0.5, t);
      src.start(t);
    }
    if (kind === "gold") {
      for (const [f, dt] of [[880, 0.04], [1320, 0.12]]) {
        const o = audio.createOscillator(), g = audio.createGain();
        o.type = "triangle"; o.frequency.value = f; o.connect(g); g.connect(audio.destination);
        g.gain.setValueAtTime(0.0001, t + dt); g.gain.exponentialRampToValueAtTime(0.18, t + dt + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dt + 0.35);
        o.start(t + dt); o.stop(t + dt + 0.4);
      }
    }
    if (kind === "bad" || kind === "spike") {
      const o = audio.createOscillator();
      o.type = kind === "spike" ? "sawtooth" : "square";
      o.frequency.setValueAtTime(kind === "spike" ? 160 : 260, t);
      o.frequency.exponentialRampToValueAtTime(60, t + 0.3);
      o.connect(out);
      out.gain.setValueAtTime(0.12, t); out.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
      o.start(t); o.stop(t + 0.35);
    }
    if (kind === "tick" || kind === "go") {
      const o = audio.createOscillator();
      o.type = "sine"; o.frequency.value = kind === "go" ? 1040 : 620; o.connect(out);
      out.gain.setValueAtTime(0.0001, t); out.gain.exponentialRampToValueAtTime(0.2, t + 0.01);
      out.gain.exponentialRampToValueAtTime(0.0001, t + (kind === "go" ? 0.5 : 0.18));
      o.start(t); o.stop(t + 0.55);
    }
  } catch { /* เบราว์เซอร์ไม่มีเสียง: ไม่เป็นไร */ }
}

// ---------------------------------------------------------------- กล้องและ AI
let video = null, poseAI = null, ready = !!DEMO;
let W = 1280, H = 720;
const canvas = $("view"), ctx = canvas.getContext("2d");
canvas.width = W; canvas.height = H;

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
    canvas.width = W; canvas.height = H;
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
    return false;
  }
  gateTitle.textContent = "กำลังโหลด AI...";
  gateText.textContent = "ครั้งแรกจะโหลดนานสักครู่ (ไม่กี่ MB)";
  try {
    const vision = await import(`${MP_URL}/vision_bundle.mjs`);
    const files = await vision.FilesetResolver.forVisionTasks(`${MP_URL}/wasm`);
    const opts = {
      baseOptions: { modelAssetPath: POSE_MODEL },
      runningMode: "VIDEO", numPoses: MAX_PEOPLE,
      minPoseDetectionConfidence: 0.6, minPosePresenceConfidence: 0.6, minTrackingConfidence: 0.5,
    };
    try { poseAI = await vision.PoseLandmarker.createFromOptions(files, { ...opts, baseOptions: { ...opts.baseOptions, delegate: "GPU" } }); }
    catch { poseAI = await vision.PoseLandmarker.createFromOptions(files, { ...opts, baseOptions: { ...opts.baseOptions, delegate: "CPU" } }); }
    gateText.textContent = "กำลังเตรียม AI อีกนิด...";
    poseAI.detectForVideo(video, performance.now());   // รอบแรกช้า รันทิ้งก่อนเริ่มเล่น
  } catch (e) {
    console.error(e);
    gateBtn.disabled = false;
    gateBtn.textContent = "ลองอีกครั้ง";
    gateTitle.textContent = "โหลด AI ไม่สำเร็จ";
    gateText.textContent = "เช็กอินเทอร์เน็ตแล้วกดลองอีกครั้ง";
    return false;
  }
  ready = true;
  $("gatePanel").hidden = true;
  return true;
}

// ---------------------------------------------------------------- หาตำแหน่งมือ
// ใช้จุดจาก Pose: ข้อมือ + โคนนิ้วชี้ + โคนนิ้วก้อย แล้วยื่นออกไปนิดให้ตรงกลางฝ่ามือ
const SIDES = [[15, 17, 19], [16, 18, 20]];
const people = new Map();   // id -> { cx, cy, miss, age, motion, active, hand: [ {x,y}|null, ... ] }
let nextPersonId = 1, lastVideoTime = -1;

function readHands() {
  if (DEMO) return demoHands(clock());
  if (!poseAI || !video || video.readyState < 2) return hands;
  if (video.currentTime === lastVideoTime) return hands;
  lastVideoTime = video.currentTime;
  let res;
  try { res = poseAI.detectForVideo(video, performance.now()); } catch { return hands; }
  return processBodies(res.landmarks || []);
}

function processBodies(list) {
  // 1) คัดเฉพาะที่ดูเป็นคนจริง: เห็นไหล่ทั้งสองข้างและจมูกชัด และไหล่กว้างพอ
  const found = [];
  for (const lm of list) {
    const P = (i) => ({ x: (1 - lm[i].x) * W, y: lm[i].y * H, v: lm[i].visibility ?? 1 });
    const ls = P(11), rs = P(12), nose = P(0);
    if (ls.v < MIN_VIS || rs.v < MIN_VIS || nose.v < 0.5) continue;
    const shw = Math.hypot(ls.x - rs.x, ls.y - rs.y);
    if (shw < W * MIN_SHOULDER) continue;
    found.push({ P, cx: (ls.x + rs.x) / 2, cy: (ls.y + rs.y) / 2, shw });
  }

  // 2) จับคู่กับคนเฟรมก่อน (จากกลางไหล่) เพื่อดูว่าแต่ละคนขยับมือหรือเปล่า
  const used = new Set();
  for (const f of found) {
    let id = null, best = W * 0.15;
    for (const [pid, p] of people) {
      if (used.has(pid)) continue;
      const d = Math.hypot(p.cx - f.cx, p.cy - f.cy);
      if (d < best) { best = d; id = pid; }
    }
    if (id === null) { id = nextPersonId++; people.set(id, { cx: f.cx, cy: f.cy, miss: 0, age: 0, motion: 0, active: false, hand: [null, null] }); }
    const p = people.get(id);
    used.add(id);
    p.cx = f.cx; p.cy = f.cy; p.miss = 0; p.age++;
    p.motion *= MOTION_DECAY;
    for (let s = 0; s < 2; s++) {
      const [w, pk, ix] = SIDES[s], a = f.P(w), b = f.P(pk), c = f.P(ix);
      if (a.v < MIN_VIS) { p.hand[s] = null; continue; }
      const ok = b.v > 0.3 && c.v > 0.3;
      const mx = (b.x + c.x) / 2, my = (b.y + c.y) / 2;
      const raw = { x: ok ? a.x + (mx - a.x) * 1.3 : a.x, y: ok ? a.y + (my - a.y) * 1.3 : a.y };
      const old = p.hand[s];
      if (old) {
        p.motion += Math.hypot(raw.x - old.x, raw.y - old.y) / f.shw;   // การขยับเทียบกับความกว้างไหล่
        p.hand[s] = { x: old.x + 0.65 * (raw.x - old.x), y: old.y + 0.65 * (raw.y - old.y) };
      } else p.hand[s] = raw;
    }
    // ตุ๊กตาหรือรูปภาพไม่ขยับ: มือจะเริ่มนับเมื่อขยับจริง และหยุดนับถ้านิ่งนานๆ
    if (p.motion > MOTION_ON && p.age >= SEEN_FRAMES) p.active = true;
    else if (p.motion < MOTION_OFF) p.active = false;
  }
  for (const [pid, p] of people) if (!used.has(pid) && ++p.miss > 8) people.delete(pid);

  const out = [];
  for (const [pid, p] of people) {
    if (!p.active || p.miss) continue;
    const team = mode === "vs" ? laneOf(p.cx) : 0;
    for (const h of p.hand) if (h) out.push({ x: h.x, y: h.y, team, pid });
  }
  return out;
}

// มือปลอมสำหรับ ?demo: วนเป็นวงรีทั่วจอ
function demoHands(t) {
  const out = [];
  for (let p = 0; p < DEMO; p++) {
    const cx = DEMO === 1 ? W / 2 : (p + 0.5) * W / DEMO, team = mode === "vs" ? laneOf(cx) : 0;
    for (let s = 0; s < 2; s++) {
      const k = t * (1.3 + 0.4 * s + 0.2 * p) + s * 2.1 + p;
      out.push({ x: cx + Math.sin(k) * W * (0.42 / DEMO), y: H * 0.55 + Math.cos(k * 1.4) * H * 0.38, team });
    }
  }
  return out;
}

// ---------------------------------------------------------------- ลูกโป่ง
function spawn(p) {
  const r = H * rand(0.055, 0.08);
  const roll = Math.random();
  let kind, color, team = -1, x = rand(0.07, 0.93) * W, wa = W * rand(0.01, 0.035);
  if (mode === "vs") {
    // ปล่อยวนทีละฝั่งให้ทุกฝั่งได้ลูกเท่ากัน ส่วนใหญ่เป็นสีของฝั่งนั้น บางลูกเป็นสีฝั่งอื่นไว้หลอก
    const lane = laneRR++ % lanes, lw = W / lanes;
    x = lane * lw + rand(0.15, 0.85) * lw;
    wa = lw * rand(0.01, 0.04);
    team = Math.random() < 0.75 ? lane : (lane + 1 + Math.floor(Math.random() * (lanes - 1))) % lanes;
  }
  if (roll < 0.08) { kind = "gold"; color = GOLD; }
  else if (roll < 0.16 && p > 0.08) { kind = "spike"; color = SPIKE; }
  else if (mode === "vs") { kind = "team"; color = LANES[team].c; }
  else { kind = "any"; color = PASTELS[Math.floor(Math.random() * PASTELS.length)]; }
  balloons.push({
    x, y: H + r * 1.4, r, kind, color, team,
    vy: H * lerp(0.17, 0.33, p) * rand(0.85, 1.15),
    wf: rand(0.8, 1.6), wa, ph: rand(0, 6.28),
  });
}

// ระยะจากจุดถึงเส้น (มือที่ปัดเร็ว ระหว่างสองเฟรมก็ยังโดน)
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function pointsFor(b, team) {
  if (b.kind === "gold") return 3;
  if (b.kind === "spike") return -3;
  if (b.kind === "any") return 1;
  return b.team === team ? 1 : -1;
}

function pop(b, hand, now) {
  const pts = pointsFor(b, hand.team);
  if (mode === "vs") scores[hand.team] = Math.max(0, scores[hand.team] + pts);
  else score = Math.max(0, score + pts);
  popped++;
  tone(b.kind === "spike" ? "spike" : b.kind === "gold" ? "gold" : pts < 0 ? "bad" : "pop");
  if (b.kind === "spike") shakeUntil = now + 0.35;
  const n = b.kind === "gold" ? 26 : 16;
  for (let i = 0; i < n; i++) {
    const a = rand(0, 6.28), s = H * rand(0.25, 0.7);
    bits.push({ x: b.x, y: b.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 1, size: b.r * rand(0.08, 0.16), color: b.kind === "gold" ? (i % 2 ? GOLD : "#fff3c4") : b.color });
  }
  bits.push({ ring: true, x: b.x, y: b.y, r: b.r, life: 1, color: b.color });
  const tc = mode === "vs" ? LANES[hand.team].light : "#fff";
  floats.push({ x: b.x, y: b.y, text: (pts > 0 ? "+" : "") + pts, life: 1, color: pts < 0 ? "#ff8c80" : tc });
  updateHud();
}

function update(dt, now) {
  hands = readHands();
  const playing = phase === "play";
  if (playing) {
    const p = Math.min(1, (now - tStart) / GAME_TIME);
    if (now >= spawnAt && balloons.length < 10 + lanes * 3) {
      spawn(p);
      // หลายฝั่ง: ปล่อยลูกเพิ่มตามจำนวนฝั่ง ให้แต่ละฝั่งไม่รอนาน
      if (mode === "vs") for (let i = 1; i < lanes; i++) if (Math.random() < 0.55) spawn(p);
      spawnAt = now + lerp(0.85, 0.36, p) * rand(0.8, 1.2);
    }
    const hr = H * 0.045;
    for (const h of hands) {
      // มือในเฟรมก่อนที่อยู่ใกล้สุด = มือเดียวกัน
      let prev = null, best = W * 0.15;
      for (const q of prevHands) { if (q.pid !== h.pid) continue; const d = Math.hypot(q.x - h.x, q.y - h.y); if (d < best) { best = d; prev = q; } }
      for (const b of balloons) {
        if (b.dead) continue;
        const d = prev ? segDist(b.x, b.y, prev.x, prev.y, h.x, h.y) : Math.hypot(b.x - h.x, b.y - h.y);
        if (d < b.r + hr) { b.dead = true; pop(b, h, now); }
      }
    }
    // ไม่มีมือที่ใช้ได้นาน 2 วินาที: บอกให้โบกมือ
    if (hands.length) noHandSince = now;
    $("hintBar").hidden = now - noHandSince < 2;
    const left = Math.max(0, Math.ceil(GAME_TIME - (now - tStart)));
    if ($("stTime").textContent !== String(left)) {
      $("stTime").textContent = left;
      if (left <= 5 && left > 0) tone("tick");
    }
    if (now - tStart >= GAME_TIME) endGame();
  }
  prevHands = hands;

  for (const b of balloons) {
    b.y -= b.vy * dt * (phase === "end" ? 2.5 : 1);
    b.x += Math.sin(now * b.wf + b.ph) * b.wa * dt;
  }
  balloons = balloons.filter((b) => !b.dead && b.y > -b.r * 3);
  for (const s of bits) {
    s.life -= dt * (s.ring ? 3 : 1.6);
    if (!s.ring) { s.x += s.vx * dt; s.y += s.vy * dt; s.vy += H * 1.2 * dt; s.vx *= 0.98; }
  }
  bits = bits.filter((s) => s.life > 0);
  for (const f of floats) { f.life -= dt * 1.2; f.y -= H * 0.12 * dt; }
  floats = floats.filter((f) => f.life > 0);

  if (phase === "count") {
    const n = COUNT_IN - Math.floor(now - tCount);
    const el = $("countBig");
    const txt = n > 0 ? String(n) : "";
    if (el.dataset.n !== txt) {
      el.dataset.n = txt;
      if (n > 0) { el.innerHTML = `<div>${n}<small>${mode === "vs" ? "ยืนในฝั่งของทีม แล้วตีลูกสีของทีมตัวเอง" : "โบกมือให้ AI เห็น แล้วเตรียมตี"}</small></div>`; tone("tick"); }
    }
    if (n <= 0) { el.hidden = true; phase = "play"; tStart = now; spawnAt = now; noHandSince = now; tone("go"); }
  }
}

// ---------------------------------------------------------------- วาด
function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const t = k > 0 ? 255 : 0, a = Math.abs(k);
  r = Math.round(r + (t - r) * a); g = Math.round(g + (t - g) * a); b = Math.round(b + (t - b) * a);
  return `rgb(${r},${g},${b})`;
}

function drawBalloon(b, now) {
  const { r } = b, sway = Math.sin(now * b.wf + b.ph) * 0.12;
  ctx.save();
  ctx.translate(b.x, b.y); ctx.rotate(sway);
  // เชือก
  ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.lineWidth = Math.max(1.5, r * 0.035);
  ctx.beginPath(); ctx.moveTo(0, r * 1.08);
  for (let i = 1; i <= 6; i++) ctx.lineTo(Math.sin(now * 3 + b.ph + i) * r * 0.12, r * 1.08 + i * r * 0.26);
  ctx.stroke();
  // หนาม
  if (b.kind === "spike") {
    ctx.fillStyle = SPIKE;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + now * 0.8;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a - 0.18) * r * 0.82, Math.sin(a - 0.18) * r * 0.95);
      ctx.lineTo(Math.cos(a) * r * 1.22, Math.sin(a) * r * 1.3);
      ctx.lineTo(Math.cos(a + 0.18) * r * 0.82, Math.sin(a + 0.18) * r * 0.95);
      ctx.fill();
    }
  }
  // ตัวลูกโป่ง
  const g = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.08, 0, 0, r * 1.2);
  g.addColorStop(0, shade(b.color, 0.55)); g.addColorStop(0.45, b.color); g.addColorStop(1, shade(b.color, -0.35));
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.ellipse(0, 0, r * 0.86, r, 0, 0, Math.PI * 2); ctx.fill();
  // ปม
  ctx.fillStyle = shade(b.color, -0.2);
  ctx.beginPath(); ctx.moveTo(-r * 0.1, r * 1.1); ctx.lineTo(r * 0.1, r * 1.1); ctx.lineTo(0, r * 0.96); ctx.fill();
  // แสงสะท้อน
  ctx.fillStyle = "rgba(255,255,255,.55)";
  ctx.beginPath(); ctx.ellipse(-r * 0.34, -r * 0.42, r * 0.13, r * 0.24, -0.5, 0, Math.PI * 2); ctx.fill();
  // ป้ายแต้ม
  if (b.kind === "gold" || b.kind === "spike") {
    ctx.fillStyle = b.kind === "gold" ? "#6b4a08" : "#fff";
    ctx.font = `600 ${Math.round(r * 0.62)}px "IBM Plex Sans Thai", sans-serif`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(b.kind === "gold" ? "+3" : "-3", 0, r * 0.06);
  }
  ctx.restore();
}

function draw(now) {
  ctx.save();
  if (now < shakeUntil) ctx.translate(rand(-1, 1) * H * 0.012, rand(-1, 1) * H * 0.012);
  // ภาพกล้อง (กลับซ้ายขวาเหมือนกระจก)
  if (video && !DEMO) {
    ctx.save(); ctx.scale(-1, 1); ctx.drawImage(video, -W, 0, W, H); ctx.restore();
    ctx.fillStyle = "rgba(20,28,38,.18)"; ctx.fillRect(0, 0, W, H);
  } else {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#1b2533"); g.addColorStop(1, "#2a3646");
    ctx.fillStyle = g; ctx.fillRect(-20, -20, W + 40, H + 40);
  }
  // แบ่งฝั่ง: แต้มสีจางๆ เส้นประ และป้ายชื่อ + คะแนนบนหัวแต่ละฝั่ง
  if (mode === "vs" && phase !== "menu") {
    ctx.save();
    const lw = W / lanes;
    ctx.font = `500 ${Math.round(H * (lanes > 2 ? 0.03 : 0.035))}px "IBM Plex Sans Thai", sans-serif`;
    ctx.textBaseline = "top"; ctx.textAlign = "center";
    for (let i = 0; i < lanes; i++) {
      ctx.globalAlpha = 0.09; ctx.fillStyle = LANES[i].c; ctx.fillRect(i * lw, 0, lw, H);
      ctx.globalAlpha = 1;
      if (i) {
        ctx.setLineDash([H * 0.02, H * 0.02]); ctx.strokeStyle = "rgba(255,255,255,.45)"; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(i * lw, 0); ctx.lineTo(i * lw, H); ctx.stroke();
        ctx.setLineDash([]);
      }
      let label = `${names[i]}  ${scores[i]}`;
      const maxW = lw - H * 0.06;
      while (ctx.measureText(label).width > maxW && label.length > 4) label = label.slice(0, -4) + "…" + label.slice(-3);
      const w = Math.min(maxW, ctx.measureText(label).width) + H * 0.04, cx = (i + 0.5) * lw;
      ctx.fillStyle = "rgba(20,28,38,.5)";
      ctx.beginPath(); ctx.roundRect(cx - w / 2, H * 0.02, w, H * 0.062, H * 0.03); ctx.fill();
      ctx.fillStyle = LANES[i].light;
      ctx.fillText(label, cx, H * 0.032, maxW);
    }
    ctx.restore();
  }
  for (const b of balloons) drawBalloon(b, now);
  // เศษลูกโป่ง
  for (const s of bits) {
    ctx.globalAlpha = Math.max(0, s.life);
    if (s.ring) {
      ctx.strokeStyle = s.color; ctx.lineWidth = H * 0.008;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r * (1 + (1 - s.life) * 0.9), 0, Math.PI * 2); ctx.stroke();
    } else {
      ctx.fillStyle = s.color;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  // มือ
  const hr = H * 0.045;
  for (const h of hands) {
    const c = mode === "vs" ? LANES[h.team].c : "#ffffff";
    ctx.globalAlpha = mode === "vs" ? 0.3 : 0.22; ctx.fillStyle = c;
    ctx.beginPath(); ctx.arc(h.x, h.y, hr, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = c; ctx.lineWidth = H * 0.006;
    ctx.beginPath(); ctx.arc(h.x, h.y, hr, 0, Math.PI * 2); ctx.stroke();
  }
  // แต้มลอย
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.font = `600 ${Math.round(H * 0.06)}px "IBM Plex Sans Thai", sans-serif`;
  for (const f of floats) {
    ctx.globalAlpha = Math.min(1, f.life * 1.5);
    ctx.lineWidth = H * 0.008; ctx.strokeStyle = "rgba(20,28,38,.55)";
    ctx.strokeText(f.text, f.x, f.y);
    ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, f.y);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

// ---------------------------------------------------------------- หน้าจอและปุ่ม
function updateHud() {
  $("stScore").textContent = score;
  for (let i = 0; i < lanes; i++) { const el = $("stL" + i); if (el) el.textContent = scores[i]; }
}

function balloonIcon(color, label) {
  const spikes = color === SPIKE
    ? Array.from({ length: 10 }, (_, i) => {
      const a = (i / 10) * Math.PI * 2;
      return `<path d="M${11 + Math.cos(a - .25) * 8} ${12 + Math.sin(a - .25) * 9} L${11 + Math.cos(a) * 11.5} ${12 + Math.sin(a) * 12.5} L${11 + Math.cos(a + .25) * 8} ${12 + Math.sin(a + .25) * 9}Z" fill="${SPIKE}"/>`;
    }).join("") : "";
  return `<svg viewBox="0 0 22 30" aria-hidden="true">${spikes}<ellipse cx="11" cy="12" rx="8.5" ry="10" fill="${color}"/>
    <ellipse cx="7.8" cy="7.5" rx="1.6" ry="2.8" fill="#fff" opacity=".55" transform="rotate(-28 7.8 7.5)"/>
    <path d="M11 22 Q8.5 25 11 27.5 Q13 29 11 30" stroke="#9aa5b2" fill="none"/>${label || ""}</svg>`;
}

function readNames() {
  document.querySelectorAll("#duelNames input").forEach((el) => { names[+el.dataset.i] = el.value.trim() || LANES[+el.dataset.i].name; });
}

const SIDE_TEXT = { 2: ["ซ้าย", "ขวา"], 3: ["ซ้าย", "กลาง", "ขวา"], 4: ["ซ้ายสุด", "ซ้ายกลาง", "ขวากลาง", "ขวาสุด"] };

function renderMenu() {
  document.querySelectorAll("#setSeg button").forEach((b) => b.classList.toggle("on", b.dataset.mode === mode));
  document.querySelectorAll("#laneSeg button").forEach((b) => b.classList.toggle("on", +b.dataset.lanes === lanes));
  $("laneSeg").hidden = $("duelNames").hidden = mode !== "vs";
  $("duelNames").innerHTML = Array.from({ length: lanes }, (_, i) =>
    `<label class="side" style="--lane:${LANES[i].c}"><span>ยืนฝั่ง${SIDE_TEXT[lanes][i]}ของจอ</span>` +
    `<input data-i="${i}" maxlength="20" value="${esc(names[i])}" autocomplete="off"></label>`).join("");
  const rows = mode === "vs"
    ? [[Array.from({ length: lanes }, (_, i) => balloonIcon(LANES[i].c)).join(""), "ตีลูกสีของฝั่งตัวเอง", "+1", "plus"],
       [balloonIcon("#a7b1bd"), "ตีสีของฝั่งอื่น", "-1", "minus"], [balloonIcon(GOLD), "ลูกทอง", "+3", "plus"], [balloonIcon(SPIKE), "ลูกหนาม", "-3", "minus"]]
    : [[balloonIcon(PINK) + balloonIcon(BLUE), "ลูกสี", "+1", "plus"], [balloonIcon(GOLD), "ลูกทอง", "+3", "plus"], [balloonIcon(SPIKE), "ลูกหนาม ห้ามตี", "-3", "minus"]];
  $("legend").innerHTML = rows.map(([ic, t, p, c]) => `<div>${ic}<span>${t}</span><b class="${c}">${p}</b></div>`).join("");
  $("menuStats").innerHTML =
    `<div class="stat"><span>เล่นในเครื่องนี้</span><b>${stats.games}</b><small>รอบ</small></div>` +
    `<div class="stat"><span>สถิติเล่นรวมกัน ${timeText(GAME_TIME)}</span><b>${bestFor(GAME_TIME).score}</b><small>${bestFor(GAME_TIME).date || "ยังไม่มี"}</small></div>`;
  renderTime();
}

function renderTime() {
  let preset = false;
  document.querySelectorAll("#timeSeg button").forEach((b) => { const on = +b.dataset.time === GAME_TIME; b.classList.toggle("on", on); preset ||= on; });
  const inp = $("timeInput");
  if (document.activeElement !== inp) inp.value = preset ? "" : GAME_TIME;
  inp.placeholder = "ตั้งเอง";
  inp.parentElement.classList.toggle("on", !preset);
}

function setTime(t) {
  t = Math.round(+t);
  if (!Number.isFinite(t)) return;
  GAME_TIME = Math.max(TIME_MIN, Math.min(TIME_MAX, t));
  save("pb-time", GAME_TIME);
  $("stTime").textContent = GAME_TIME;
  renderMenu();
}

function setHudMode() {
  $("chipSolo").hidden = mode === "vs";
  $("teamChips").innerHTML = mode !== "vs" ? "" : Array.from({ length: lanes }, (_, i) =>
    `<div class="chip team" style="--lane:${LANES[i].c}"><span>${esc(names[i])}</span><b id="stL${i}">${scores[i]}</b></div>`).join("");
}

async function startGame() {
  readNames();
  save("pb-names", names);
  $("menuPanel").hidden = true; $("endPanel").hidden = true;
  if (!ready) {
    $("gatePanel").hidden = false;
    $("gateTitle").textContent = "เปิดกล้องเพื่อเล่น";
    $("gateText").textContent = "ภาพจากกล้องใช้ในเครื่องนี้เท่านั้น ไม่ถูกส่งออกไปไหน";
    $("gateBtn").textContent = "เปิดกล้อง"; $("gateBtn").disabled = false;
    return;   // กดปุ่มเปิดกล้องแล้วจะเริ่มต่อเอง
  }
  const typed = $("timeInput").value;
  if (typed !== "" && +typed !== GAME_TIME) setTime(typed);
  score = 0; scores = [0, 0, 0, 0]; popped = 0; laneRR = 0;
  balloons = []; bits = []; floats = [];
  setHudMode(); updateHud();
  $("stTime").textContent = GAME_TIME;
  phase = "count"; tCount = clock();
  $("countBig").dataset.n = ""; $("countBig").hidden = false;
  $("stopBtn").hidden = false;
}

function endGame() {
  phase = "end";
  $("stopBtn").hidden = true; $("hintBar").hidden = true;
  $("stTime").textContent = 0;
  stats.games++;
  const today = new Date().toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "2-digit" });
  let title, line, sub;
  if (mode === "vs") {
    const order = Array.from({ length: lanes }, (_, i) => i).sort((a, b) => scores[b] - scores[a]);
    const top = scores[order[0]], winners = order.filter((i) => scores[i] === top);
    title = winners.length > 1 ? (winners.length === lanes ? "เสมอกันหมด!" : "เสมอกัน! " + winners.map((i) => names[i]).join(" กับ ")) : `${names[order[0]]} ชนะ!`;
    line = order.map((i) => `<b style="--lane:${LANES[i].c}">${esc(names[i])} ${scores[i]}</b>`).join(" · ");
    sub = `เล่น ${timeText(GAME_TIME)} · ตีแตกไปทั้งหมด ${popped} ลูก`;
  } else {
    const record = score > bestFor(GAME_TIME).score;
    if (record) stats.bestBy[GAME_TIME] = { score, date: today };
    if (score > stats.best) { stats.best = score; stats.bestDate = today; }
    title = record && score > 0 ? "สถิติใหม่!" : "เก่งมาก!";
    line = `ได้ <b>${score}</b> คะแนน`;
    sub = `เล่น ${timeText(GAME_TIME)} · ตีแตกไปทั้งหมด ${popped} ลูก · สถิติเครื่องนี้ (${timeText(GAME_TIME)}) ${bestFor(GAME_TIME).score} คะแนน`;
  }
  save("pb-stats", stats);
  $("endTitle").textContent = title;
  $("endScore").innerHTML = line;
  $("endSub").textContent = sub;
  setTimeout(() => { if (phase === "end") $("endPanel").hidden = false; }, 1200);
}

function toMenu() {
  phase = "menu";
  balloons = []; bits = []; floats = [];
  $("countBig").hidden = true; $("endPanel").hidden = true; $("stopBtn").hidden = true; $("hintBar").hidden = true;
  $("stTime").textContent = GAME_TIME;
  renderMenu();
  $("menuPanel").hidden = false;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

$("setSeg").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  readNames(); mode = b.dataset.mode; save("pb-mode", mode); renderMenu(); setHudMode();
});
$("laneSeg").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  readNames(); lanes = +b.dataset.lanes; save("pb-lanes", lanes); renderMenu(); setHudMode();
});
$("duelNames").addEventListener("input", () => { readNames(); setHudMode(); });
$("timeSeg").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  readNames(); setTime(b.dataset.time);
});
$("timeInput").addEventListener("change", (e) => { if (e.target.value !== "") { readNames(); setTime(e.target.value); e.target.blur(); } });
$("timeInput").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.blur(); });
$("startBtn").addEventListener("click", startGame);
$("againBtn").addEventListener("click", startGame);
$("backBtn").addEventListener("click", toMenu);
$("stopBtn").addEventListener("click", toMenu);
$("gateBtn").addEventListener("click", async () => { if (await openCamera()) startGame(); });
$("soundBtn").addEventListener("click", () => {
  soundOn = !soundOn; save("pb-sound", soundOn);
  $("soundBtn").textContent = "เสียง: " + (soundOn ? "เปิด" : "ปิด");
});

// ---------------------------------------------------------------- เริ่ม
mode = load("pb-mode", "solo") === "vs" ? "vs" : "solo";
lanes = Math.max(2, Math.min(4, +load("pb-lanes", 2) || 2));
GAME_TIME = Math.max(TIME_MIN, Math.min(TIME_MAX, Math.round(+load("pb-time", 60)) || 60));
if (params.has("time")) GAME_TIME = Math.max(TIME_MIN, Math.min(TIME_MAX, +params.get("time") || 60));
$("stTime").textContent = GAME_TIME;
const savedNames = load("pb-names", null);
if (Array.isArray(savedNames)) names = LANES.map((l, i) => (typeof savedNames[i] === "string" && savedNames[i].trim()) || l.name);
if (params.has("lanes")) lanes = Math.max(2, Math.min(4, +params.get("lanes") || 2));
if (DEMO >= 2 && !params.has("solo")) { mode = "vs"; if (!params.has("lanes")) lanes = Math.min(4, DEMO); }
$("soundBtn").textContent = "เสียง: " + (soundOn ? "เปิด" : "ปิด");
renderMenu(); setHudMode();

let last = clock();
function frame() {
  const now = clock(), dt = Math.min(0.05, now - last);
  last = now;
  update(dt, now);
  draw(now);
}
// demo ใช้ setInterval เพื่อให้ทดสอบได้แม้แท็บถูกซ่อน (requestAnimationFrame หยุดเมื่อซ่อน)
if (DEMO) setInterval(frame, 1000 / 60);
if (DEMO) window.__pbTest = { processBodies, people };   // ใช้ทดสอบตัวกรองคนเท่านั้น
else { const loop = () => { frame(); requestAnimationFrame(loop); }; requestAnimationFrame(loop); }
if (params.has("autostart")) startGame();
