// ตีลูกโป่ง by ssp
// กล้อง -> MediaPipe Pose (หลายคน) ในเบราว์เซอร์ -> ตำแหน่งมือ -> ชนลูกโป่ง
// ?demo = ทดสอบโดยไม่ใช้กล้อง (มือปลอมขยับเอง), ?demo=2 = สองคน (ซ้าย/ขวา)

const MP_VER = "0.10.14";
const MP_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}`;
const POSE_MODEL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";
const HAND_MODEL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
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
// หามือจาก 2 ทาง: AI จับมือโดยตรง (แม่นกว่า) + ข้อมือจาก AI จับท่าตัว (ใช้แทนเมื่อ AI มือหาไม่เจอ)
// กันจับผิด (ตุ๊กตา รูปบนโปสเตอร์): มือจะเริ่มตีได้เมื่อขยับจริงก่อน ของที่นิ่งจึงไม่มีวงกลมขึ้น
const SHOULDER_VIS = 0.5, MIN_SHOULDER = 0.03, WRIST_VIS = 0.3;
const HAND_SCORE = 0.5;
const MOTION_ON = 0.15, MOTION_DECAY = 0.93, SEEN_FRAMES = 3;
const TRACK_MISS = 6;          // หายไปได้กี่เฟรมก่อนลบ (มือเบลอตอนตีเร็ว)
const HIT_R = 0.055;           // รัศมีวงกลมมือ เทียบความสูงภาพ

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
let video = null, poseAI = null, handAI = null, ready = !!DEMO;
let debugView = false, dbg = { bodies: [], palms: [], tracks: [] };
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
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    };
    poseAI = await makeTask(vision.PoseLandmarker, files, opts);
    gateText.textContent = "กำลังโหลด AI จับมือ...";
    try {
      handAI = await makeTask(vision.HandLandmarker, files, {
        baseOptions: { modelAssetPath: HAND_MODEL },
        runningMode: "VIDEO", numHands: MAX_PEOPLE * 2,
        minHandDetectionConfidence: 0.4, minHandPresenceConfidence: 0.4, minTrackingConfidence: 0.4,
      });
    } catch (e) { console.warn("hand AI", e); handAI = null; }   // ไม่มี AI มือก็ยังเล่นได้ด้วยข้อมือจากท่าตัว
    gateText.textContent = "กำลังเตรียม AI อีกนิด...";
    poseAI.detectForVideo(video, performance.now());   // รอบแรกช้า รันทิ้งก่อนเริ่มเล่น
    handAI?.detectForVideo(video, performance.now() + 1);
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
async function makeTask(Task, files, opts) {
  try { return await Task.createFromOptions(files, { ...opts, baseOptions: { ...opts.baseOptions, delegate: "GPU" } }); }
  catch { return await Task.createFromOptions(files, { ...opts, baseOptions: { ...opts.baseOptions, delegate: "CPU" } }); }
}

// ---------------------------------------------------------------- หาตำแหน่งมือ
const SIDES = [[15, 17, 19, 13], [16, 18, 20, 14]];   // ข้อมือ โคนนิ้วก้อย โคนนิ้วชี้ ข้อศอก
const tracks = new Map();   // id -> { x, y, miss, age, motion, active, src, teamX }
let nextTrackId = 1, lastVideoTime = -1, lastBodies = [], frameNo = 0, aiMs = 0;
let lostActive = [];        // มือที่เพิ่งหลุดไป (ถ้ากลับมาใกล้ที่เดิม ไม่ต้องโบกใหม่)

function readHands() {
  if (DEMO) return demoHands(clock());
  if (!poseAI || !video || video.readyState < 2) return hands;
  if (video.currentTime === lastVideoTime) return hands;
  lastVideoTime = video.currentTime;
  const t0 = performance.now();
  // เครื่องช้า: รัน AI ท่าตัวเว้นเฟรม (ใช้หาว่ามือเป็นของใคร) ส่วน AI มือรันทุกเฟรม
  if (!handAI || aiMs < 45 || frameNo % 2 === 0) {
    try { lastBodies = poseAI.detectForVideo(video, t0).landmarks || []; } catch { /* ข้ามเฟรมนี้ */ }
  }
  let palms = [];
  if (handAI) {
    try {
      const r = handAI.detectForVideo(video, t0 + 0.5);
      palms = (r.landmarks || []).map((lm, i) => ({ lm, score: r.handedness?.[i]?.[0]?.score ?? 1 }));
    } catch { /* ข้าม */ }
  }
  frameNo++;
  aiMs = aiMs * 0.9 + (performance.now() - t0) * 0.1;
  return processFrame(lastBodies, palms);
}

// bodies: landmarks ของท่าตัว (33 จุด) / palms: [{ lm: 21 จุดของมือ, score }]
function processFrame(bodies, palms) {
  const M = (q) => ({ x: (1 - q.x) * W, y: q.y * H, v: q.visibility ?? 1 });

  // 1) คนที่ใช้ได้: เห็นไหล่สองข้าง และตัวไม่เล็กเกินไป
  const people = [];
  for (const lm of bodies) {
    const ls = M(lm[11]), rs = M(lm[12]);
    const shw = Math.hypot(ls.x - rs.x, ls.y - rs.y);
    const ok = ls.v >= SHOULDER_VIS && rs.v >= SHOULDER_VIS && shw >= W * MIN_SHOULDER;
    const person = { cx: (ls.x + rs.x) / 2, cy: (ls.y + rs.y) / 2, shw, ok, wrists: [], lm };
    if (ok) {
      for (const [w, pk, ix, el] of SIDES) {
        const a = M(lm[w]), b = M(lm[pk]), c = M(lm[ix]), e = M(lm[el]);
        if (a.v < WRIST_VIS) continue;
        // ยื่นจากข้อมือไปกลางฝ่ามือ (ถ้าเห็นโคนนิ้ว) ไม่งั้นต่อแนวแขนจากข้อศอกออกไปนิด
        let x = a.x, y = a.y;
        if (b.v > 0.3 && c.v > 0.3) { x += ((b.x + c.x) / 2 - a.x) * 1.3; y += ((b.y + c.y) / 2 - a.y) * 1.3; }
        else if (e.v > 0.3) { x += (a.x - e.x) * 0.25; y += (a.y - e.y) * 0.25; }
        person.wrists.push({ x, y });
      }
    }
    people.push(person);
  }

  // 2) มือจาก AI จับมือ: จุดกลางฝ่ามือ
  const points = [];
  for (const p of palms) {
    if (p.score < HAND_SCORE) continue;
    let x = 0, y = 0;
    for (const i of [0, 5, 9, 13, 17]) { x += (1 - p.lm[i].x) * W; y += p.lm[i].y * H; }
    points.push({ x: x / 5, y: y / 5, src: "hand", owner: null });
  }
  // ผูกมือกับคนที่ข้อมืออยู่ใกล้สุด (ใช้แบ่งทีมตามที่คนยืน ไม่ใช่ตามที่มือยื่นไป)
  for (const pt of points) {
    let best = Infinity;
    for (const person of people) {
      if (!person.ok) continue;
      for (const w of person.wrists) {
        const d = Math.hypot(w.x - pt.x, w.y - pt.y);
        if (d < person.shw * 1.2 && d < best) { best = d; pt.owner = person; }
      }
    }
  }
  // ข้อมือจากท่าตัวที่ AI มือหาไม่เจอ (มือเบลอ อยู่ไกล) ใช้แทน
  for (const person of people) {
    if (!person.ok) continue;
    for (const w of person.wrists) {
      const near = points.some((pt) => Math.hypot(pt.x - w.x, pt.y - w.y) < Math.max(W * 0.05, person.shw * 0.7));
      if (!near) points.push({ x: w.x, y: w.y, src: "pose", owner: person });
    }
  }

  // 3) ติดตามมือแต่ละข้างข้ามเฟรม (จับคู่ที่ใกล้สุดก่อน)
  for (const t of tracks.values()) { t.miss++; t.motion *= MOTION_DECAY; }
  const pairs = [];
  points.forEach((pt, i) => {
    for (const [id, t] of tracks) {
      const d = Math.hypot(t.x - pt.x, t.y - pt.y);
      if (d < W * 0.12) pairs.push([d, i, id]);
    }
  });
  pairs.sort((a, b) => a[0] - b[0]);
  const usedP = new Set(), usedT = new Set();
  for (const [, i, id] of pairs) {
    if (usedP.has(i) || usedT.has(id)) continue;
    usedP.add(i); usedT.add(id);
    const t = tracks.get(id), pt = points[i];
    t.motion += Math.hypot(pt.x - t.x, pt.y - t.y) / H;
    const a = pt.src === "hand" ? 0.75 : 0.6;
    t.x += a * (pt.x - t.x); t.y += a * (pt.y - t.y);
    t.miss = 0; t.age++; t.src = pt.src;
    t.teamX = pt.owner ? pt.owner.cx : t.x;
  }
  const now = clock();
  lostActive = lostActive.filter((l) => now - l.t < 1.5);
  points.forEach((pt, i) => {
    if (usedP.has(i)) return;
    // มือที่เพิ่งหลุดแล้วกลับมาใกล้ที่เดิม: นับต่อได้เลย ไม่ต้องโบกใหม่
    const back = lostActive.findIndex((l) => Math.hypot(l.x - pt.x, l.y - pt.y) < W * 0.15);
    if (back >= 0) lostActive.splice(back, 1);
    tracks.set(nextTrackId++, {
      x: pt.x, y: pt.y, miss: 0, age: back >= 0 ? SEEN_FRAMES : 1, motion: 0, active: back >= 0,
      src: pt.src, teamX: pt.owner ? pt.owner.cx : pt.x,
    });
  });
  for (const [id, t] of tracks) {
    if (t.miss > TRACK_MISS) { if (t.active) lostActive.push({ x: t.x, y: t.y, t: now }); tracks.delete(id); continue; }
    // ตุ๊กตาหรือรูปภาพไม่ขยับ: มือเริ่มตีได้เมื่อขยับจริง แล้วนับต่อไปตลอดที่ยังเห็นอยู่
    if (!t.active && t.motion >= MOTION_ON && t.age >= SEEN_FRAMES) t.active = true;
  }

  dbg = { bodies: people, palms: points, tracks: [...tracks.values()] };
  const out = [];
  for (const [id, t] of tracks) {
    if (!t.active || t.miss > 1) continue;   // หลุดไปแค่เฟรมเดียวยังตีได้ (มือเบลอ)
    out.push({ x: t.x, y: t.y, team: mode === "vs" ? laneOf(t.teamX) : 0, pid: id });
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
    const hr = H * HIT_R;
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
  if (debugView) drawDebug();
  // มือ
  const hr = H * HIT_R;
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

// "ดูสิ่งที่ AI เห็น": โครงไหล่-แขนของแต่ละคน (เขียว = ใช้ได้, เทา = ไม่ผ่าน เช่น ไหล่ไม่ชัดหรือตัวเล็กไป)
// จุดมือที่เจอ (ฟ้า = AI จับมือ, ส้ม = ข้อมือจากท่าตัว) และวงประ = เจอมือแล้วแต่ยังไม่ได้โบก
function drawDebug() {
  const M = (q) => [(1 - q.x) * W, q.y * H];
  ctx.save();
  ctx.lineWidth = H * 0.004;
  for (const b of dbg.bodies) {
    ctx.strokeStyle = ctx.fillStyle = b.ok ? "rgba(120,230,160,.9)" : "rgba(180,180,180,.6)";
    for (const [i, j] of [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16]]) {
      const [x1, y1] = M(b.lm[i]), [x2, y2] = M(b.lm[j]);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }
    ctx.font = `500 ${Math.round(H * 0.028)}px "IBM Plex Sans Thai", sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText(b.ok ? "เห็นคน" : "ไม่ชัด/เล็กไป", b.cx, b.cy - b.shw * 0.9);
  }
  for (const p of dbg.palms) {
    ctx.fillStyle = p.src === "hand" ? "#5fb8ff" : "#ffa64d";
    ctx.beginPath(); ctx.arc(p.x, p.y, H * 0.012, 0, Math.PI * 2); ctx.fill();
  }
  ctx.setLineDash([H * 0.012, H * 0.01]);
  ctx.strokeStyle = "rgba(255,255,255,.7)";
  for (const t of dbg.tracks) {
    if (t.active || t.miss) continue;
    ctx.beginPath(); ctx.arc(t.x, t.y, H * HIT_R, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.fillStyle = "rgba(20,28,38,.6)";
  ctx.fillRect(0, H - H * 0.06, W, H * 0.06);
  ctx.fillStyle = "#fff"; ctx.textAlign = "left"; ctx.textBaseline = "middle";
  ctx.font = `400 ${Math.round(H * 0.026)}px "IBM Plex Sans Thai", sans-serif`;
  const ok = dbg.bodies.filter((b) => b.ok).length, nh = dbg.palms.filter((p) => p.src === "hand").length;
  ctx.fillText(`เห็นคน ${ok}/${dbg.bodies.length} · AI จับมือเจอ ${nh} มือ${handAI ? "" : " (โหลด AI มือไม่ได้)"} · มือที่ตีได้ ${hands.length} · AI ใช้ ${Math.round(aiMs)} ms/เฟรม`, H * 0.02, H - H * 0.03);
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
$("debugBtn").addEventListener("click", () => {
  debugView = !debugView;
  $("debugBtn").textContent = debugView ? "ซ่อนสิ่งที่ AI เห็น" : "ดูสิ่งที่ AI เห็น";
});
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
if (DEMO) window.__pbTest = { processFrame, tracks, reset() { tracks.clear(); lostActive = []; }, setMode(m, n) { mode = m; lanes = n || lanes; } };   // ใช้ทดสอบตัวกรองคนเท่านั้น
else { const loop = () => { frame(); requestAnimationFrame(loop); }; requestAnimationFrame(loop); }
if (params.has("autostart")) startGame();
