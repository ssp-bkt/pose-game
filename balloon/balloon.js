// ตีลูกโป่ง by ssp
// กล้อง -> MediaPipe Pose (หลายคน) ในเบราว์เซอร์ -> ตำแหน่งมือ -> ชนลูกโป่ง
// ?demo = ทดสอบโดยไม่ใช้กล้อง (มือปลอมขยับเอง), ?demo=2 = สองคน (ซ้าย/ขวา)

const MP_VER = "0.10.14";
const MP_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}`;
const POSE_MODEL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";
const MAX_PEOPLE = 6;
const GAME_TIME = 60;
const COUNT_IN = 3;

const PINK = "#e06b92", BLUE = "#3d7fc4", GOLD = "#e8b13a", SPIKE = "#2b3542";
const PASTELS = ["#e06b92", "#3d7fc4", "#3f9468", "#e08a3c", "#8a6fd1", "#d0574a", "#2fa3a3"];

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

// ---------------------------------------------------------------- สถานะเกม
let mode = "solo";                 // solo | duel
let phase = "menu";                // menu | count | play | end
let names = ["ทีมชมพู", "ทีมฟ้า"];
let score = 0, scoreAB = [0, 0];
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
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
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
const SIDES = [[15, 17, 19, 11, 12], [16, 18, 20, 11, 12]];
let lastVideoTime = -1;
function readHands() {
  if (DEMO) return demoHands(clock());
  if (!poseAI || !video || video.readyState < 2) return hands;
  if (video.currentTime === lastVideoTime) return hands;
  lastVideoTime = video.currentTime;
  let res;
  try { res = poseAI.detectForVideo(video, performance.now()); } catch { return hands; }
  const out = [];
  for (const lm of res.landmarks || []) {
    const P = (i) => ({ x: (1 - lm[i].x) * W, y: lm[i].y * H, v: lm[i].visibility ?? 1 });
    const sh = (P(11).x + P(12).x) / 2;
    const team = sh < W / 2 ? 0 : 1;
    for (const [w, pk, ix] of SIDES) {
      const a = P(w), b = P(pk), c = P(ix);
      if (a.v < 0.5) continue;
      const mx = (b.x + c.x) / 2, my = (b.y + c.y) / 2;
      const ok = b.v > 0.3 && c.v > 0.3;
      out.push({ x: ok ? a.x + (mx - a.x) * 1.3 : a.x, y: ok ? a.y + (my - a.y) * 1.3 : a.y, team });
    }
  }
  return out;
}

// มือปลอมสำหรับ ?demo: วนเป็นวงรีทั่วจอ
function demoHands(t) {
  const out = [];
  for (let p = 0; p < DEMO; p++) {
    const cx = DEMO === 1 ? W / 2 : (p + 0.5) * W / DEMO, team = cx < W / 2 ? 0 : 1;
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
  let kind, color;
  if (roll < 0.08) { kind = "gold"; color = GOLD; }
  else if (roll < 0.16 && p > 0.08) { kind = "spike"; color = SPIKE; }
  else if (mode === "duel") { kind = Math.random() < 0.5 ? "a" : "b"; color = kind === "a" ? PINK : BLUE; }
  else { kind = "any"; color = PASTELS[Math.floor(Math.random() * PASTELS.length)]; }
  balloons.push({
    x: rand(0.07, 0.93) * W, y: H + r * 1.4, r, kind, color,
    vy: H * lerp(0.17, 0.33, p) * rand(0.85, 1.15),
    wf: rand(0.8, 1.6), wa: W * rand(0.01, 0.035), ph: rand(0, 6.28),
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
  return (b.kind === "a" ? 0 : 1) === team ? 1 : -1;
}

function pop(b, hand, now) {
  const pts = pointsFor(b, hand.team);
  if (mode === "duel") scoreAB[hand.team] = Math.max(0, scoreAB[hand.team] + pts);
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
  const tc = mode === "duel" ? (hand.team ? BLUE : PINK) : "#fff";
  floats.push({ x: b.x, y: b.y, text: (pts > 0 ? "+" : "") + pts, life: 1, color: pts < 0 ? "#ff8c80" : tc });
  updateHud();
}

function update(dt, now) {
  hands = readHands();
  const playing = phase === "play";
  if (playing) {
    const p = Math.min(1, (now - tStart) / GAME_TIME);
    if (now >= spawnAt && balloons.length < 16) {
      spawn(p);
      if (mode === "duel" && Math.random() < 0.35) spawn(p);   // สองทีมได้ลูกโป่งมากขึ้นนิด
      spawnAt = now + lerp(0.85, 0.36, p) * rand(0.8, 1.2);
    }
    const hr = H * 0.045;
    for (const h of hands) {
      // มือในเฟรมก่อนที่อยู่ใกล้สุด = มือเดียวกัน
      let prev = null, best = W * 0.15;
      for (const q of prevHands) { const d = Math.hypot(q.x - h.x, q.y - h.y); if (d < best) { best = d; prev = q; } }
      for (const b of balloons) {
        if (b.dead) continue;
        const d = prev ? segDist(b.x, b.y, prev.x, prev.y, h.x, h.y) : Math.hypot(b.x - h.x, b.y - h.y);
        if (d < b.r + hr) { b.dead = true; pop(b, h, now); }
      }
    }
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
      if (n > 0) { el.innerHTML = `<div>${n}<small>${mode === "duel" ? "ทีมซ้ายตีสีชมพู ทีมขวาตีสีฟ้า" : "เตรียมมือให้พร้อม"}</small></div>`; tone("tick"); }
    }
    if (n <= 0) { el.hidden = true; phase = "play"; tStart = now; spawnAt = now; tone("go"); }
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
  // เส้นแบ่งสองทีม
  if (mode === "duel" && phase !== "menu") {
    ctx.save();
    ctx.fillStyle = "rgba(224,107,146,.08)"; ctx.fillRect(0, 0, W / 2, H);
    ctx.fillStyle = "rgba(61,127,196,.08)"; ctx.fillRect(W / 2, 0, W / 2, H);
    ctx.setLineDash([H * 0.02, H * 0.02]); ctx.strokeStyle = "rgba(255,255,255,.45)"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = `500 ${Math.round(H * 0.035)}px "IBM Plex Sans Thai", sans-serif`; ctx.textBaseline = "top";
    for (const [i, x, al] of [[0, H * 0.03, "left"], [1, W - H * 0.03, "right"]]) {
      ctx.textAlign = al;
      ctx.fillStyle = "rgba(20,28,38,.45)";
      const label = `${names[i]}  ${scoreAB[i]}`;
      const w = ctx.measureText(label).width + H * 0.04;
      const bx = al === "left" ? x - H * 0.02 : x - w + H * 0.02;
      ctx.beginPath(); ctx.roundRect(bx, H * 0.02, w, H * 0.065, H * 0.03); ctx.fill();
      ctx.fillStyle = i ? "#9cc4ee" : "#f4a9c2";
      ctx.fillText(label, x, H * 0.033);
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
    const c = mode === "duel" ? (h.team ? BLUE : PINK) : "#ffffff";
    ctx.fillStyle = mode === "duel" ? (h.team ? "rgba(61,127,196,.28)" : "rgba(224,107,146,.28)") : "rgba(255,255,255,.22)";
    ctx.beginPath(); ctx.arc(h.x, h.y, hr, 0, Math.PI * 2); ctx.fill();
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
  $("stA").textContent = scoreAB[0];
  $("stB").textContent = scoreAB[1];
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

function renderMenu() {
  document.querySelectorAll("#setSeg button").forEach((b) => b.classList.toggle("on", b.dataset.mode === mode));
  $("duelNames").hidden = mode !== "duel";
  const rows = mode === "duel"
    ? [[balloonIcon(PINK), "ทีมซ้ายตีสีชมพู", "+1", "plus"], [balloonIcon(BLUE), "ทีมขวาตีสีฟ้า", "+1", "plus"],
       [balloonIcon("#a7b1bd"), "ตีสีของอีกทีม", "-1", "minus"], [balloonIcon(GOLD), "ลูกทอง", "+3", "plus"], [balloonIcon(SPIKE), "ลูกหนาม", "-3", "minus"]]
    : [[balloonIcon(PINK) + balloonIcon(BLUE), "ลูกสี", "+1", "plus"], [balloonIcon(GOLD), "ลูกทอง", "+3", "plus"], [balloonIcon(SPIKE), "ลูกหนาม ห้ามตี", "-3", "minus"]];
  $("legend").innerHTML = rows.map(([ic, t, p, c]) => `<div>${ic}<span>${t}</span><b class="${c}">${p}</b></div>`).join("");
  $("menuStats").innerHTML =
    `<div class="stat"><span>เล่นในเครื่องนี้</span><b>${stats.games}</b><small>รอบ</small></div>` +
    `<div class="stat"><span>สถิติเล่นรวมกัน</span><b>${stats.best}</b><small>${stats.bestDate || "ยังไม่มี"}</small></div>`;
}

function setHudMode() {
  $("chipSolo").hidden = mode === "duel";
  $("chipA").hidden = $("chipB").hidden = mode !== "duel";
  $("nameA").textContent = names[0]; $("nameB").textContent = names[1];
}

async function startGame() {
  names = [$("inA").value.trim() || "ทีมชมพู", $("inB").value.trim() || "ทีมฟ้า"];
  save("pb-names", names);
  $("menuPanel").hidden = true; $("endPanel").hidden = true;
  if (!ready) {
    $("gatePanel").hidden = false;
    $("gateTitle").textContent = "เปิดกล้องเพื่อเล่น";
    $("gateText").textContent = "ภาพจากกล้องใช้ในเครื่องนี้เท่านั้น ไม่ถูกส่งออกไปไหน";
    $("gateBtn").textContent = "เปิดกล้อง"; $("gateBtn").disabled = false;
    return;   // กดปุ่มเปิดกล้องแล้วจะเริ่มต่อเอง
  }
  score = 0; scoreAB = [0, 0]; popped = 0;
  balloons = []; bits = []; floats = [];
  setHudMode(); updateHud();
  $("stTime").textContent = GAME_TIME;
  phase = "count"; tCount = clock();
  $("countBig").dataset.n = ""; $("countBig").hidden = false;
  $("stopBtn").hidden = false;
}

function endGame() {
  phase = "end";
  $("stopBtn").hidden = true;
  $("stTime").textContent = 0;
  stats.games++;
  const today = new Date().toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "2-digit" });
  let title, line, sub;
  if (mode === "duel") {
    const [a, b] = scoreAB;
    title = a === b ? "เสมอกัน!" : `${a > b ? names[0] : names[1]} ชนะ!`;
    line = `<b class="a">${esc(names[0])} ${a}</b> : <b class="b">${b} ${esc(names[1])}</b>`;
    sub = `ตีแตกไปทั้งหมด ${popped} ลูก`;
  } else {
    const record = score > stats.best;
    if (record) { stats.best = score; stats.bestDate = today; }
    title = record && score > 0 ? "สถิติใหม่!" : "เก่งมาก!";
    line = `ได้ <b>${score}</b> คะแนน`;
    sub = `ตีแตกไปทั้งหมด ${popped} ลูก · สถิติเครื่องนี้ ${stats.best} คะแนน`;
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
  $("countBig").hidden = true; $("endPanel").hidden = true; $("stopBtn").hidden = true;
  $("stTime").textContent = GAME_TIME;
  renderMenu();
  $("menuPanel").hidden = false;
}

const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

$("setSeg").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  mode = b.dataset.mode; save("pb-mode", mode); renderMenu(); setHudMode();
});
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
mode = load("pb-mode", "solo") === "duel" ? "duel" : "solo";
const savedNames = load("pb-names", null);
if (Array.isArray(savedNames)) { $("inA").value = savedNames[0] || "ทีมชมพู"; $("inB").value = savedNames[1] || "ทีมฟ้า"; names = [$("inA").value, $("inB").value]; }
if (DEMO === 2 && !params.has("solo")) mode = "duel";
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
else { const loop = () => { frame(); requestAnimationFrame(loop); }; requestAnimationFrame(loop); }
if (params.has("autostart")) startGame();
