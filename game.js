(() => {
  "use strict";

  const STORAGE_KEY = "airport_tug_progress_v1";
  const CANVAS_W = 1100;
  const CANVAS_H = 620;

  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");

  const levels = window.AIRPORT_LEVELS || [];

  // UI elements
  const hudLevel = document.getElementById("hud-level");
  const hudGate = document.getElementById("hud-gate");
  const hudStatus = document.getElementById("hud-status");
  const hudScore = document.getElementById("hud-score");
  const hudTime = document.getElementById("hud-time");
  const hudPar = document.getElementById("hud-par");
  const hudHint = document.getElementById("hud-hint");

  const overlayMenu = document.getElementById("overlay-menu");
  const overlayInstructions = document.getElementById("overlay-instructions");
  const overlayLevels = document.getElementById("overlay-levels");
  const overlayPause = document.getElementById("overlay-pause");
  const overlayResult = document.getElementById("overlay-result");
  const levelGrid = document.getElementById("level-grid");

  const resultEyebrow = document.getElementById("result-eyebrow");
  const resultTitle = document.getElementById("result-title");
  const resultMessage = document.getElementById("result-message");
  const resultMeta = document.getElementById("result-meta");
  const btnResultNext = document.getElementById("btn-result-next");
  const btnSound = document.getElementById("btn-sound");
  const audio = window.TUG_AUDIO || null;

  function syncSoundButton() {
    if (!btnSound || !audio) return;
    btnSound.textContent = audio.isEnabled() ? "Sound: ON" : "Sound: OFF";
  }

  // Progress state
  const progress = loadProgress();

  // Game state
  let mode = "menu"; // "menu" | "playing" | "paused" | "won" | "crashed"
  let currentLevelIndex = 0;
  let elapsed = 0;
  let timeLimit = 55;
  let timeRemaining = 55;
  let lastFrame = 0;
  let hitched = false;
  let tug = null;
  let aircraft = null;
  let levelData = null;
  let traffic = [];
  let warningText = "";
  let warningTimer = 0;
  let trafficPenaltyCooldown = 0;
  let totalScore = 0;

  function updateScoreHud() {
    if (hudScore) hudScore.textContent = String(totalScore);
  }

  function addScore(delta) {
    totalScore = Math.max(0, totalScore + delta);
    progress.score = totalScore;
    saveProgress();
    updateScoreHud();
  }

  function showWarning(msg, duration = 1.6) {
    warningText = msg;
    warningTimer = duration;
    hudHint.textContent = msg;
  }

  function initTraffic(levelId = 1) {
    // Designated eastbound (y=561) and westbound (y=581) lanes on the SERVICE ROAD
    const speedBoost =
      levelId >= 10 ? 1.65 :
      levelId >= 8 ? 1.5 :
      levelId >= 6 ? 1.35 :
      levelId >= 4 ? 1.18 : 1.0;

    traffic = [
      { kind: "fuel", x: 140, y: 561, dir: 1, baseSpeed: 68 * speedBoost, speed: 68 * speedBoost, w: 46, h: 16, color: "#d9534f", label: "FUEL" },
      { kind: "baggage", x: 640, y: 561, dir: 1, baseSpeed: 56 * speedBoost, speed: 56 * speedBoost, w: 38, h: 14, color: "#3aa0ff", label: "BAG" },
      { kind: "van", x: 900, y: 581, dir: -1, baseSpeed: 76 * speedBoost, speed: 76 * speedBoost, w: 32, h: 14, color: "#e8eef5", label: "OPS" },
      { kind: "catering", x: 420, y: 581, dir: -1, baseSpeed: 52 * speedBoost, speed: 52 * speedBoost, w: 44, h: 16, color: "#2ed573", label: "CAT" },
    ];
    if (levelId >= 4) {
      traffic.push({
        kind: "gpu",
        x: 380,
        y: 561,
        dir: 1,
        baseSpeed: 62 * speedBoost,
        speed: 62 * speedBoost,
        w: 36,
        h: 15,
        color: "#f5b700",
        label: "GPU",
      });
    }
    if (levelId >= 6) {
      traffic.push({
        kind: "shuttle",
        x: 160,
        y: 581,
        dir: -1,
        baseSpeed: 64 * speedBoost,
        speed: 64 * speedBoost,
        w: 48,
        h: 16,
        color: "#a78bfa",
        label: "BUS",
      });
    }
    if (levelId >= 8) {
      traffic.push({
        kind: "fire",
        x: 840,
        y: 561,
        dir: 1,
        baseSpeed: 74 * speedBoost,
        speed: 74 * speedBoost,
        w: 46,
        h: 16,
        color: "#ff5c5c",
        label: "ARFF",
      });
    }
    if (levelId >= 9) {
      traffic.push({
        kind: "followme",
        x: 680,
        y: 581,
        dir: -1,
        baseSpeed: 78 * speedBoost,
        speed: 78 * speedBoost,
        w: 32,
        h: 14,
        color: "#f5b700",
        label: "FM-1",
      });
    }
  }

  function updateTraffic(dt) {
    for (const v of traffic) {
      // Yield smoothly if the player's tug or aircraft is directly ahead on the service road
      let shouldYield = false;
      const checkTargets = [
        { x: tug.x, y: tug.y, r: 42 },
        { x: aircraft.x, y: aircraft.y, r: 62 },
      ];
      let blockedByPlayer = false;
      for (const t of checkTargets) {
        const ahead = (t.x - v.x) * v.dir;
        const lateral = Math.abs(t.y - v.y);
        if (ahead > 0 && ahead < 85 && lateral < t.r * 0.55) {
          shouldYield = true;
          blockedByPlayer = true;
          break;
        }
      }

      // Also keep safe following distance from other traffic in the same lane
      for (const other of traffic) {
        if (other === v || other.dir !== v.dir) continue;
        const ahead = (other.x - v.x) * v.dir;
        if (ahead > 0 && ahead < 90) {
          shouldYield = true;
          break;
        }
      }

      if (blockedByPlayer) {
        showWarning("⚠ WARNING: Blocking airport traffic! Please clear the service road. (-25 pts)", 0.6);
        if (trafficPenaltyCooldown <= 0) {
          addScore(-25);
          trafficPenaltyCooldown = 1.0;
          if (audio) audio.playWarning();
        }
      }

      const targetSpeed = shouldYield ? 0 : v.baseSpeed;
      v.speed += (targetSpeed - v.speed) * Math.min(1, dt * 4.5);
      v.x += v.dir * v.speed * dt;

      // Wrap cleanly around the service road ends
      if (v.dir > 0 && v.x > CANVAS_W + 40) v.x = -40;
      if (v.dir < 0 && v.x < -40) v.x = CANVAS_W + 40;
    }
  }

  function drawTraffic() {
    for (const v of traffic) {
      ctx.save();
      ctx.translate(v.x, v.y);
      if (v.dir < 0) ctx.rotate(Math.PI);

      // Shadow
      ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
      ctx.fillRect(-v.w / 2 + 2, -v.h / 2 + 3, v.w, v.h);

      // Vehicle body
      ctx.fillStyle = v.color;
      ctx.strokeStyle = "#182028";
      ctx.lineWidth = 1.5;
      ctx.fillRect(-v.w / 2, -v.h / 2, v.w, v.h);
      ctx.strokeRect(-v.w / 2, -v.h / 2, v.w, v.h);

      // Windshield
      ctx.fillStyle = "#1f2a35";
      ctx.fillRect(v.w / 2 - 11, -v.h / 2 + 2, 7, v.h - 4);

      // Headlights
      ctx.fillStyle = "#fff6b0";
      ctx.fillRect(v.w / 2 - 1, -v.h / 2 + 2, 2, 3);
      ctx.fillRect(v.w / 2 - 1, v.h / 2 - 5, 2, 3);

      // Amber beacon
      ctx.fillStyle = "#f5b700";
      ctx.beginPath();
      ctx.arc(-4, 0, 2.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
  }

  const keys = Object.create(null);

  function loadProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          unlocked: 10,
          completed: parsed.completed || {},
          score: Math.max(0, Number(parsed.score) || 0),
        };
      }
    } catch (_) {
      // ignore storage errors
    }
    return { unlocked: 10, completed: {}, score: 0 };
  }

  function saveProgress() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
    } catch (_) {
      // ignore storage errors
    }
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }

  function showOverlay(target) {
    [overlayMenu, overlayInstructions, overlayLevels, overlayPause, overlayResult].forEach((el) => {
      if (el) el.classList.toggle("visible", el === target);
    });
  }

  function buildLevelGrid() {
    levelGrid.innerHTML = "";
    levels.forEach((lvl, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      const isUnlocked = lvl.id <= progress.unlocked;
      const isDone = Boolean(progress.completed[lvl.id]);
      btn.className = "level-card" + (isDone ? " completed" : "");
      btn.disabled = !isUnlocked;

      const best = progress.completed[lvl.id];
      const tag = isDone ? `Done · ${formatTime(best)}` : isUnlocked ? "Ready" : "Locked";

      btn.innerHTML = `<span class="level-num">${lvl.id}</span><span class="level-tag">${tag}</span>`;
      btn.addEventListener("click", () => {
        startLevel(idx);
      });
      levelGrid.appendChild(btn);
    });
  }

  function loadLevel(index) {
    currentLevelIndex = Math.max(0, Math.min(levels.length - 1, index));
    levelData = levels[currentLevelIndex];
    elapsed = 0;
    timeLimit = levelData.parTime + 15;
    timeRemaining = timeLimit;
    hitched = false;
    warningText = "";
    warningTimer = 0;
    trafficPenaltyCooldown = 0;

    tug = {
      x: levelData.tug.x,
      y: levelData.tug.y,
      angle: levelData.tug.angle,
      speed: 0,
      steerAngle: 0,
      w: 44,
      h: 24,
    };

    aircraft = {
      x: levelData.aircraft.x,
      y: levelData.aircraft.y,
      angle: levelData.aircraft.angle,
      length: levelData.aircraft.length,
      wingspan: levelData.aircraft.wingspan,
    };

    hudLevel.textContent = `${levelData.id} / ${levels.length}`;
    if (hudGate) hudGate.textContent = levelData.bay.label;
    hudPar.textContent = formatTime(levelData.parTime);
    hudTime.textContent = formatTime(timeRemaining);
    hudTime.style.color = "";
    hudHint.textContent = levelData.hint;
    initTraffic(levelData.id);
    updateStatusHud();
  }

  function startLevel(index) {
    loadLevel(index);
    mode = "playing";
    showOverlay(null);
  }

  function updateStatusHud() {
    hudStatus.textContent = hitched ? "HITCHED" : "UNHITCHED";
    hudStatus.classList.toggle("hitched", hitched);
  }

  function getNoseWheelPos() {
    const noseOffset = aircraft.length * 0.42;
    return {
      x: aircraft.x + Math.cos(aircraft.angle) * noseOffset,
      y: aircraft.y + Math.sin(aircraft.angle) * noseOffset,
    };
  }

  function getTugRearPos() {
    const rearOffset = tug.w * 0.5;
    return {
      x: tug.x - Math.cos(tug.angle) * rearOffset,
      y: tug.y - Math.sin(tug.angle) * rearOffset,
    };
  }

  function toggleHitch() {
    if (mode !== "playing") return;
    if (hitched) {
      hitched = false;
      hudHint.textContent = "Unhitched. Drive close to the aircraft nose wheel and press Space to reconnect.";
      if (audio) audio.playHitch(false);
      updateStatusHud();
      return;
    }
    const nose = getNoseWheelPos();
    const dist = Math.hypot(tug.x - nose.x, tug.y - nose.y);
    if (dist <= 62) {
      hitched = true;
      hudHint.textContent = `Connected! Pull the aircraft into ${levelData.bay.label}.`;
      if (audio) audio.playHitch(true);
      updateStatusHud();
    }
  }

  function normalizeAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function rectCircleHit(rx, ry, rw, rh, cx, cy, cr) {
    const nearX = Math.max(rx, Math.min(cx, rx + rw));
    const nearY = Math.max(ry, Math.min(cy, ry + rh));
    const dx = cx - nearX;
    const dy = cy - nearY;
    return dx * dx + dy * dy < cr * cr;
  }

  function checkCollisions() {
    // Aircraft center bounds
    if (
      aircraft.x < 35 ||
      aircraft.x > CANVAS_W - 35 ||
      aircraft.y < 35 ||
      aircraft.y > CANVAS_H - 35
    ) {
      return "Aircraft exited the apron boundary.";
    }

    // Sample points on aircraft (nose, center, tail, left wing, right wing)
    const cos = Math.cos(aircraft.angle);
    const sin = Math.sin(aircraft.angle);
    const planePoints = [
      { x: aircraft.x + cos * (aircraft.length * 0.42), y: aircraft.y + sin * (aircraft.length * 0.42), r: 12 },
      { x: aircraft.x, y: aircraft.y, r: 16 },
      { x: aircraft.x - cos * (aircraft.length * 0.4), y: aircraft.y - sin * (aircraft.length * 0.4), r: 13 },
      { x: aircraft.x - sin * (aircraft.wingspan * 0.42), y: aircraft.y + cos * (aircraft.wingspan * 0.42), r: 12 },
      { x: aircraft.x + sin * (aircraft.wingspan * 0.42), y: aircraft.y - cos * (aircraft.wingspan * 0.42), r: 12 },
    ];

    for (const obs of levelData.obstacles) {
      if (obs.type === "cone") {
        if (Math.hypot(tug.x - obs.x, tug.y - obs.y) < 16 + obs.r) {
          return "Hit a safety cone with the tug.";
        }
        for (const p of planePoints) {
          if (Math.hypot(p.x - obs.x, p.y - obs.y) < p.r + obs.r) {
            return "Aircraft clipped a safety cone.";
          }
        }
      } else {
        if (rectCircleHit(obs.x, obs.y, obs.w, obs.h, tug.x, tug.y, 14)) {
          return `Collided with ${obs.label || "obstacle"}.`;
        }
        for (const p of planePoints) {
          if (rectCircleHit(obs.x, obs.y, obs.w, obs.h, p.x, p.y, p.r)) {
            return `Aircraft struck ${obs.label || "obstacle"}.`;
          }
        }
      }
    }

    // Collision detection against moving airport traffic vehicles
    for (const v of traffic) {
      const vx = v.x - v.w / 2;
      const vy = v.y - v.h / 2;
      if (rectCircleHit(vx, vy, v.w, v.h, tug.x, tug.y, 13)) {
        return `Tug collided with ${v.label} service vehicle.`;
      }
      for (const p of planePoints) {
        if (rectCircleHit(vx, vy, v.w, v.h, p.x, p.y, p.r)) {
          return `Aircraft struck ${v.label} service vehicle.`;
        }
      }
    }
    return null;
  }

  function isAircraftInBay() {
    const bay = levelData.bay;
    const dx = Math.abs(aircraft.x - bay.x);
    const dy = Math.abs(aircraft.y - bay.y);
    return dx < bay.w * 0.28 && dy < bay.h * 0.28;
  }

  function triggerWin() {
    mode = "won";
    const id = levelData.id;
    const prev = progress.completed[id];
    if (prev == null || elapsed < prev) {
      progress.completed[id] = elapsed;
    }
    if (id < levels.length && progress.unlocked < id + 1) {
      progress.unlocked = id + 1;
    }
    saveProgress();

    const parBonus = elapsed <= levelData.parTime ? 200 : 0;
    const earned = 500 + parBonus;
    addScore(earned);
    if (audio) {
      audio.updateEngine(0, false);
      audio.playLevelComplete();
    }

    const completedCount = Object.keys(progress.completed).length;
    const isFinal = currentLevelIndex === levels.length - 1;
    resultEyebrow.textContent = isFinal ? "SHIFT COMPLETE" : "GATE CLEARED — YOU WIN!";
    resultTitle.textContent = isFinal ? "All 10 Levels Complete!" : `Level ${id} Complete!`;
    resultMessage.textContent = `Parked inside ${levelData.bay.label}. (+${earned} pts${parBonus ? " incl. par bonus!" : ""})`;
    resultMeta.innerHTML =
      `<span>Final Score: <strong>${totalScore}</strong></span>` +
      `<span>Completed: <strong>${completedCount} / ${levels.length}</strong></span>` +
      `<span>Time: <strong>${formatTime(elapsed)}</strong></span>`;
    btnResultNext.style.display = "";
    btnResultNext.textContent = isFinal ? "Play Level 1" : "Next Level";
    showOverlay(overlayResult);
  }

  function triggerCrash(reason) {
    mode = "crashed";
    addScore(-150);
    if (audio) {
      audio.updateEngine(0, false);
      audio.playCollision();
    }
    const completedCount = Object.keys(progress.completed).length;
    showWarning(`⚠ ${reason} (-150 pts)`, 3.0);
    resultEyebrow.textContent = "GAME OVER";
    resultTitle.textContent = "Collision!";
    resultMessage.textContent = `${reason} (-150 pts)`;
    resultMeta.innerHTML =
      `<span>Final Score: <strong>${totalScore}</strong></span>` +
      `<span>Completed: <strong>${completedCount} / ${levels.length}</strong></span>`;
    btnResultNext.style.display = "none";
    showOverlay(overlayResult);
  }

  function triggerTimeUp() {
    mode = "crashed";
    if (audio) {
      audio.updateEngine(0, false);
      audio.playCollision();
    }
    const completedCount = Object.keys(progress.completed).length;
    showWarning("⚠ TIME'S UP! Shift limit exceeded.", 3.0);
    resultEyebrow.textContent = "GAME OVER";
    resultTitle.textContent = "Time's Up!";
    resultMessage.textContent = `You ran out of time to reach ${levelData.bay.label}.`;
    resultMeta.innerHTML =
      `<span>Final Score: <strong>${totalScore}</strong></span>` +
      `<span>Completed: <strong>${completedCount} / ${levels.length}</strong></span>`;
    btnResultNext.style.display = "none";
    showOverlay(overlayResult);
  }

  function update(dt) {
    if (mode !== "playing") return;

    elapsed += dt;
    timeRemaining = Math.max(0, timeLimit - elapsed);
    hudTime.textContent = formatTime(timeRemaining);

    if (timeRemaining <= 10) {
      hudTime.style.color = "#ff5c5c";
    } else if (timeRemaining <= 20) {
      hudTime.style.color = "#f5b700";
    } else {
      hudTime.style.color = "";
    }

    if (timeRemaining <= 0) {
      triggerTimeUp();
      return;
    }

    const throttle =
      (keys["ArrowUp"] || keys["KeyW"] ? 1 : 0) -
      (keys["ArrowDown"] || keys["KeyS"] ? 1 : 0);
    const steer =
      (keys["ArrowRight"] || keys["KeyD"] ? 1 : 0) -
      (keys["ArrowLeft"] || keys["KeyA"] ? 1 : 0);

    const maxForward = hitched ? 135 : 220;
    const maxReverse = hitched ? 85 : 130;
    const accelForward = hitched ? 210 : 340;
    const accelReverse = hitched ? 160 : 250;
    const brakePower = 480;
    const drag = 190;

    // Forward / reverse throttle with smooth braking when switching direction
    if (throttle > 0) {
      if (tug.speed < 0) {
        tug.speed = Math.min(0, tug.speed + brakePower * dt);
      } else {
        tug.speed += accelForward * dt;
      }
    } else if (throttle < 0) {
      if (tug.speed > 0) {
        tug.speed = Math.max(0, tug.speed - brakePower * dt);
      } else {
        tug.speed -= accelReverse * dt;
      }
    } else if (tug.speed > 0) {
      tug.speed = Math.max(0, tug.speed - drag * dt);
    } else if (tug.speed < 0) {
      tug.speed = Math.min(0, tug.speed + drag * dt);
    }
    tug.speed = Math.max(-maxReverse, Math.min(maxForward, tug.speed));

    // Smooth interpolated steering angle
    const maxSteer = hitched ? 0.65 : 0.9;
    const targetSteer = steer * maxSteer;
    const steerLerp = Math.min(1, dt * 8.5);
    tug.steerAngle += (targetSteer - tug.steerAngle) * steerLerp;

    const speedRatio = Math.min(1, Math.abs(tug.speed) / maxForward);
    const turnRate = hitched ? 2.4 : 3.4;
    if (Math.abs(tug.speed) > 3) {
      const dir = tug.speed >= 0 ? 1 : -1;
      tug.angle += tug.steerAngle * turnRate * (0.35 + 0.65 * speedRatio) * dir * dt;
    }

    tug.x += Math.cos(tug.angle) * tug.speed * dt;
    tug.y += Math.sin(tug.angle) * tug.speed * dt;

    // Prevent the tug from leaving the airport apron & road boundaries (stay below runway)
    const minX = 38;
    const maxX = CANVAS_W - 38;
    const minY = 108;
    const maxY = CANVAS_H - 36;
    if (tug.x < minX) {
      tug.x = minX;
      tug.speed *= 0.25;
    } else if (tug.x > maxX) {
      tug.x = maxX;
      tug.speed *= 0.25;
    }
    if (tug.y < minY) {
      tug.y = minY;
      tug.speed *= 0.25;
    } else if (tug.y > maxY) {
      tug.y = maxY;
      tug.speed *= 0.25;
    }

    // Tow bar physics when hitched
    if (hitched) {
      const rear = getTugRearPos();
      const noseOffset = aircraft.length * 0.42;
      const towLen = 22;
      const desiredNoseX = rear.x - Math.cos(tug.angle) * towLen;
      const desiredNoseY = rear.y - Math.sin(tug.angle) * towLen;
      const targetAngle = Math.atan2(desiredNoseY - aircraft.y, desiredNoseX - aircraft.x);
      const diff = normalizeAngle(targetAngle - aircraft.angle);
      aircraft.angle += diff * Math.min(1, dt * 6);
      aircraft.x = desiredNoseX - Math.cos(aircraft.angle) * noseOffset;
      aircraft.y = desiredNoseY - Math.sin(aircraft.angle) * noseOffset;
    }

    if (tug) {
      const ratio = Math.abs(tug.speed) / (hitched ? 135 : 220);
      if (audio) audio.updateEngine(ratio, true);
    }

    const crashReason = checkCollisions();
    if (crashReason) {
      triggerCrash(crashReason);
      return;
    }

    if (warningTimer > 0) {
      warningTimer = Math.max(0, warningTimer - dt);
    }
    if (trafficPenaltyCooldown > 0) {
      trafficPenaltyCooldown = Math.max(0, trafficPenaltyCooldown - dt);
    }

    updateTraffic(dt);

    if (isAircraftInBay()) {
      btnResultNext.style.display = "";
      triggerWin();
    }
  }

  // Rendering
  function drawRunway() {
    const rwY = 26;
    const rwH = 74;

    // Dark asphalt runway strip
    ctx.fillStyle = "#1f2429";
    ctx.fillRect(20, rwY, CANVAS_W - 40, rwH);

    // Side edge lines (white)
    ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(26, rwY + 4);
    ctx.lineTo(CANVAS_W - 26, rwY + 4);
    ctx.moveTo(26, rwY + rwH - 4);
    ctx.lineTo(CANVAS_W - 26, rwY + rwH - 4);
    ctx.stroke();

    // Threshold piano keys (left & right)
    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    for (let i = 0; i < 6; i++) {
      const ky = rwY + 10 + i * 9.5;
      ctx.fillRect(32, ky, 26, 5);
      ctx.fillRect(CANVAS_W - 58, ky, 26, 5);
    }

    // Runway numbers
    ctx.save();
    ctx.fillStyle = "rgba(255, 255, 255, 0.78)";
    ctx.font = "bold 20px 'Segoe UI', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.translate(92, rwY + rwH / 2);
    ctx.rotate(Math.PI / 2);
    ctx.fillText("09", 0, 0);
    ctx.restore();

    ctx.save();
    ctx.fillStyle = "rgba(255, 255, 255, 0.78)";
    ctx.font = "bold 20px 'Segoe UI', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.translate(CANVAS_W - 92, rwY + rwH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText("27", 0, 0);
    ctx.restore();

    // Aiming point markers
    ctx.fillStyle = "rgba(255, 255, 255, 0.65)";
    ctx.fillRect(190, rwY + 14, 48, 12);
    ctx.fillRect(190, rwY + rwH - 26, 48, 12);
    ctx.fillRect(CANVAS_W - 238, rwY + 14, 48, 12);
    ctx.fillRect(CANVAS_W - 238, rwY + rwH - 26, 48, 12);

    // Centerline dashes
    ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
    ctx.lineWidth = 3;
    ctx.setLineDash([28, 22]);
    ctx.beginPath();
    ctx.moveTo(125, rwY + rwH / 2);
    ctx.lineTo(CANVAS_W - 125, rwY + rwH / 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function drawTaxiwaysAndRoads() {
    // Connector taxiways from runway to main apron
    const connectors = [220, 550, 880];
    for (const cx of connectors) {
      ctx.fillStyle = "#262c33";
      ctx.fillRect(cx - 32, 100, 64, 44);

      // Hold-short double yellow lines (solid + dashed)
      ctx.strokeStyle = "#f5b700";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx - 30, 110);
      ctx.lineTo(cx + 30, 110);
      ctx.stroke();
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(cx - 30, 116);
      ctx.lineTo(cx + 30, 116);
      ctx.stroke();
      ctx.setLineDash([]);

      // Taxiway centerline leading into apron
      ctx.beginPath();
      ctx.moveTo(cx, 100);
      ctx.lineTo(cx, 175);
      ctx.stroke();
    }

    // Horizontal main taxiway lane
    ctx.strokeStyle = "rgba(245, 183, 0, 0.72)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(45, 175);
    ctx.lineTo(CANVAS_W - 45, 175);
    ctx.stroke();

    // Service road for tugs along bottom apron
    const roadY = 550;
    const roadH = 42;
    ctx.fillStyle = "#252b32";
    ctx.fillRect(20, roadY, CANVAS_W - 40, roadH);

    // Service road white borders
    ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(20, roadY + 2);
    ctx.lineTo(CANVAS_W - 20, roadY + 2);
    ctx.moveTo(20, roadY + roadH - 2);
    ctx.lineTo(CANVAS_W - 20, roadY + roadH - 2);
    ctx.stroke();

    // Service road dashed yellow centerline
    ctx.strokeStyle = "rgba(245, 183, 0, 0.55)";
    ctx.lineWidth = 2;
    ctx.setLineDash([14, 14]);
    ctx.beginPath();
    ctx.moveTo(30, roadY + roadH / 2);
    ctx.lineTo(CANVAS_W - 30, roadY + roadH / 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Zebra crosswalks on service road
    const crosswalks = [180, 550, 920];
    ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
    for (const wx of crosswalks) {
      for (let i = 0; i < 4; i++) {
        ctx.fillRect(wx - 12, roadY + 6 + i * 8, 24, 4);
      }
    }

    // Multiple airport gate stands with visible gate numbers & parking zones
    const gates = [
      { x: 140, label: "G1" },
      { x: 380, label: "G2" },
      { x: 720, label: "G3" },
      { x: 960, label: "G4" },
    ];
    for (const g of gates) {
      // Shaded parking zone
      ctx.fillStyle = "rgba(245, 183, 0, 0.06)";
      ctx.fillRect(g.x - 46, 194, 92, 62);

      // Red equipment-restraint parking box
      ctx.strokeStyle = "rgba(255, 92, 92, 0.5)";
      ctx.lineWidth = 2;
      ctx.strokeRect(g.x - 46, 194, 92, 62);

      // Yellow lead-in line & stop bar
      ctx.strokeStyle = "rgba(245, 183, 0, 0.55)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(g.x, 175);
      ctx.lineTo(g.x, 244);
      ctx.moveTo(g.x - 16, 244);
      ctx.lineTo(g.x + 16, 244);
      ctx.stroke();

      // Gate number sign badge
      ctx.fillStyle = "#1a222b";
      ctx.fillRect(g.x - 18, 178, 36, 16);
      ctx.strokeStyle = "#f5b700";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(g.x - 18, 178, 36, 16);
      ctx.fillStyle = "#f5b700";
      ctx.font = "bold 10px 'Segoe UI', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(g.label, g.x, 190);
    }

    // Taxiway label
    ctx.fillStyle = "rgba(245, 183, 0, 0.55)";
    ctx.font = "bold 11px 'Segoe UI', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("TWY ALPHA", 50, 166);
    ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
    ctx.fillText("SERVICE ROAD", 50, 542);
  }

  function drawApron() {
    // Grass airport infield perimeter
    ctx.fillStyle = "#263829";
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    // Main concrete apron
    ctx.fillStyle = "#313942";
    ctx.fillRect(14, 14, CANVAS_W - 28, CANVAS_H - 28);

    // Subtle concrete expansion joint grid
    ctx.strokeStyle = "rgba(255, 255, 255, 0.04)";
    ctx.lineWidth = 1;
    for (let x = 14; x <= CANVAS_W - 14; x += 55) {
      ctx.beginPath();
      ctx.moveTo(x, 14);
      ctx.lineTo(x, CANVAS_H - 14);
      ctx.stroke();
    }
    for (let y = 14; y <= CANVAS_H - 14; y += 55) {
      ctx.beginPath();
      ctx.moveTo(14, y);
      ctx.lineTo(CANVAS_W - 14, y);
      ctx.stroke();
    }

    // Runway, taxiways, gates & service roads
    drawRunway();
    drawTaxiwaysAndRoads();

    // Apron perimeter safety line (yellow)
    ctx.strokeStyle = "rgba(245, 183, 0, 0.45)";
    ctx.lineWidth = 3;
    ctx.strokeRect(18, 18, CANVAS_W - 36, CANVAS_H - 36);
  }

  function drawBay(bay) {
    const x = bay.x - bay.w / 2;
    const y = bay.y - bay.h / 2;

    const inBay = isAircraftInBay();

    // Parking area fill
    ctx.fillStyle = inBay ? "rgba(46, 213, 115, 0.28)" : "rgba(46, 213, 115, 0.12)";
    ctx.fillRect(x, y, bay.w, bay.h);

    // Outer wingtip clearance box with subtle pulse
    const bayPulse = 0.65 + 0.35 * Math.sin(performance.now() * 0.004);
    ctx.strokeStyle = `rgba(46, 213, 115, ${bayPulse})`;
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 8]);
    ctx.strokeRect(x, y, bay.w, bay.h);
    ctx.setLineDash([]);

    // Corner L-brackets for crisp parking bay look
    const c = 18;
    ctx.strokeStyle = "#f5b700";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x, y + c); ctx.lineTo(x, y); ctx.lineTo(x + c, y);
    ctx.moveTo(x + bay.w - c, y); ctx.lineTo(x + bay.w, y); ctx.lineTo(x + bay.w, y + c);
    ctx.moveTo(x, y + bay.h - c); ctx.lineTo(x, y + bay.h); ctx.lineTo(x + c, y + bay.h);
    ctx.moveTo(x + bay.w - c, y + bay.h); ctx.lineTo(x + bay.w, y + bay.h); ctx.lineTo(x + bay.w, y + bay.h - c);
    ctx.stroke();

    // Center lead-in line and T stop bar
    ctx.strokeStyle = "rgba(245, 183, 0, 0.7)";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(x + 12, bay.y);
    ctx.lineTo(x + bay.w - 28, bay.y);
    ctx.moveTo(x + bay.w - 28, bay.y - 22);
    ctx.lineTo(x + bay.w - 28, bay.y + 22);
    ctx.stroke();

    // Gate/Parking label
    ctx.fillStyle = "rgba(46, 213, 115, 0.95)";
    ctx.font = "bold 13px 'Segoe UI', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(bay.label, bay.x, y + 20);
  }

  function drawObstacles() {
    for (const obs of levelData.obstacles) {
      if (obs.type === "cone") {
        ctx.fillStyle = "#ff6b35";
        ctx.beginPath();
        ctx.arc(obs.x, obs.y, obs.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(obs.x, obs.y, obs.r * 0.45, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const colors = {
          building: { fill: "#465564", stroke: "#6c8094" },
          fuel: { fill: "#7a3b2e", stroke: "#c4624c" },
          cart: { fill: "#3e5166", stroke: "#f5b700" },
        };
        const c = colors[obs.type] || colors.building;
        ctx.fillStyle = c.fill;
        ctx.fillRect(obs.x, obs.y, obs.w, obs.h);
        ctx.strokeStyle = c.stroke;
        ctx.lineWidth = 2;
        ctx.strokeRect(obs.x, obs.y, obs.w, obs.h);

        if (obs.label) {
          ctx.fillStyle = "#dce6ef";
          ctx.font = "bold 12px 'Segoe UI', sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(obs.label, obs.x + obs.w / 2, obs.y + obs.h / 2);
          ctx.textBaseline = "alphabetic";
        }
      }
    }
  }

  function drawTowBar() {
    if (!hitched) return;
    const rear = getTugRearPos();
    const nose = getNoseWheelPos();

    // Subtle dashed guide line from aircraft to assigned gate
    ctx.save();
    ctx.strokeStyle = "rgba(46, 213, 115, 0.35)";
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 10]);
    ctx.beginPath();
    ctx.moveTo(aircraft.x, aircraft.y);
    ctx.lineTo(levelData.bay.x, levelData.bay.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Tow bar shaft
    ctx.strokeStyle = "#f5b700";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(rear.x, rear.y);
    ctx.lineTo(nose.x, nose.y);
    ctx.stroke();

    // Hitch pins at both ends
    ctx.fillStyle = "#1a2026";
    ctx.strokeStyle = "#f5b700";
    ctx.lineWidth = 2;
    for (const pt of [rear, nose]) {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  function renderAircraftShape(x, y, angle, length, wingspan, isParked) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    // Shadow
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.beginPath();
    ctx.ellipse(4, 6, length * 0.48, 15, 0, 0, Math.PI * 2);
    ctx.fill();

    // Main wings
    ctx.fillStyle = isParked ? "#b8c4d1" : "#cfd8e3";
    ctx.strokeStyle = "#7e8e9f";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(14, 0);
    ctx.lineTo(-22, -wingspan * 0.48);
    ctx.lineTo(-34, -wingspan * 0.48);
    ctx.lineTo(-14, 0);
    ctx.lineTo(-34, wingspan * 0.48);
    ctx.lineTo(-22, wingspan * 0.48);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Engine pods under wings
    ctx.fillStyle = "#52606d";
    ctx.fillRect(-10, -wingspan * 0.24 - 5, 16, 10);
    ctx.fillRect(-10, wingspan * 0.24 - 5, 16, 10);

    // Tailplane
    ctx.fillStyle = isParked ? "#b8c4d1" : "#cfd8e3";
    ctx.beginPath();
    ctx.moveTo(-36, 0);
    ctx.lineTo(-54, -24);
    ctx.lineTo(-60, -24);
    ctx.lineTo(-50, 0);
    ctx.lineTo(-60, 24);
    ctx.lineTo(-54, 24);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Fuselage
    ctx.fillStyle = isParked ? "#dce3ec" : "#f4f7fb";
    ctx.beginPath();
    ctx.ellipse(0, 0, length * 0.48, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Cockpit windshield
    ctx.fillStyle = "#26323f";
    ctx.beginPath();
    ctx.arc(length * 0.34, 0, 6, -Math.PI * 0.45, Math.PI * 0.45);
    ctx.fill();

    // Tail livery stripe
    ctx.fillStyle = isParked ? "#3aa0ff" : "#f5b700";
    ctx.fillRect(-length * 0.46, -2.5, 22, 5);

    ctx.restore();
  }

  function drawParkedAircraft() {
    const stands = [
      { x: 140, y: 226, angle: Math.PI / 2, length: 92, wingspan: 96 },
      { x: 380, y: 226, angle: Math.PI / 2, length: 92, wingspan: 96 },
      { x: 720, y: 226, angle: Math.PI / 2, length: 92, wingspan: 96 },
      { x: 960, y: 226, angle: Math.PI / 2, length: 92, wingspan: 96 },
    ];

    for (const s of stands) {
      // Skip if near the active tug, active aircraft, or target bay
      if (Math.hypot(s.x - aircraft.x, s.y - aircraft.y) < 120) continue;
      if (Math.hypot(s.x - tug.x, s.y - tug.y) < 90) continue;
      if (Math.hypot(s.x - levelData.bay.x, s.y - levelData.bay.y) < 125) continue;

      let blocked = false;
      for (const obs of levelData.obstacles) {
        if (obs.type !== "cone" && rectCircleHit(obs.x, obs.y, obs.w, obs.h, s.x, s.y, 50)) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        renderAircraftShape(s.x, s.y, s.angle, s.length, s.wingspan, true);
      }
    }
  }

  function drawAircraft() {
    renderAircraftShape(
      aircraft.x,
      aircraft.y,
      aircraft.angle,
      aircraft.length,
      aircraft.wingspan,
      false
    );

    // Assigned destination gate badge above the active aircraft
    const badgeText = `→ ${levelData.bay.label}`;
    ctx.save();
    ctx.font = "bold 11px 'Segoe UI', sans-serif";
    const bw = Math.max(76, ctx.measureText(badgeText).width + 18);
    const bx = aircraft.x - bw / 2;
    const by = aircraft.y - 44;
    ctx.fillStyle = "rgba(17, 22, 28, 0.88)";
    ctx.fillRect(bx, by, bw, 20);
    ctx.strokeStyle = hitched ? "#2ed573" : "#f5b700";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(bx, by, bw, 20);
    ctx.fillStyle = hitched ? "#2ed573" : "#f5b700";
    ctx.textAlign = "center";
    ctx.fillText(badgeText, aircraft.x, by + 14);
    ctx.restore();

    // Nose wheel hitch indicator ring & connect prompt when unhitched
    if (!hitched) {
      const nose = getNoseWheelPos();
      const dist = Math.hypot(tug.x - nose.x, tug.y - nose.y);
      const inRange = dist <= 62;
      ctx.strokeStyle = inRange ? "#2ed573" : "rgba(245, 183, 0, 0.7)";
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(nose.x, nose.y, inRange ? 18 : 14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      if (inRange && mode === "playing") {
        ctx.fillStyle = "rgba(17, 22, 28, 0.85)";
        ctx.fillRect(nose.x - 58, nose.y - 42, 116, 20);
        ctx.fillStyle = "#2ed573";
        ctx.font = "bold 11px 'Segoe UI', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("SPACE: CONNECT", nose.x, nose.y - 28);
      }
    }
  }

  function drawTug() {
    ctx.save();
    ctx.translate(tug.x, tug.y);
    ctx.rotate(tug.angle);

    // Rear wheels
    ctx.fillStyle = "#11161c";
    ctx.fillRect(-16, -tug.h / 2 - 3, 10, 4);
    ctx.fillRect(-16, tug.h / 2 - 1, 10, 4);

    // Front steerable wheels
    for (const wy of [-tug.h / 2 - 1, tug.h / 2 + 1]) {
      ctx.save();
      ctx.translate(12, wy);
      ctx.rotate(tug.steerAngle * 0.6);
      ctx.fillRect(-5, -2, 10, 4);
      ctx.restore();
    }

    // Body
    ctx.fillStyle = "#f5b700";
    ctx.strokeStyle = "#1a2026";
    ctx.lineWidth = 2;
    ctx.fillRect(-tug.w / 2, -tug.h / 2, tug.w, tug.h);
    ctx.strokeRect(-tug.w / 2, -tug.h / 2, tug.w, tug.h);

    // Cab windshield
    ctx.fillStyle = "#1f2a35";
    ctx.fillRect(2, -tug.h / 2 + 4, 14, tug.h - 8);

    // Smooth animated beacon glow
    const pulse = 0.55 + 0.45 * Math.sin(performance.now() * 0.008);
    ctx.fillStyle = hitched
      ? `rgba(46, 213, 115, ${pulse * 0.45})`
      : `rgba(255, 107, 53, ${pulse * 0.45})`;
    ctx.beginPath();
    ctx.arc(-6, 0, 9 + pulse * 3, 0, Math.PI * 2);
    ctx.fill();

    // Beacon light core
    ctx.fillStyle = hitched ? "#2ed573" : "#ff6b35";
    ctx.beginPath();
    ctx.arc(-6, 0, 4, 0, Math.PI * 2);
    ctx.fill();

    // Tug headlights
    ctx.fillStyle = "rgba(255, 246, 176, 0.85)";
    ctx.fillRect(tug.w / 2 - 2, -tug.h / 2 + 3, 2, 4);
    ctx.fillRect(tug.w / 2 - 2, tug.h / 2 - 7, 2, 4);

    ctx.restore();
  }

  function drawWarningBanner() {
    if (warningTimer <= 0 || !warningText) return;
    ctx.save();
    ctx.font = "bold 13px 'Segoe UI', sans-serif";
    const textW = ctx.measureText(warningText).width;
    const boxW = Math.min(CANVAS_W - 60, textW + 34);
    const boxX = (CANVAS_W - boxW) / 2;
    const boxY = 116;

    ctx.fillStyle = "rgba(17, 22, 28, 0.9)";
    ctx.fillRect(boxX, boxY, boxW, 30);
    ctx.strokeStyle = "#ff5c5c";
    ctx.lineWidth = 2;
    ctx.strokeRect(boxX, boxY, boxW, 30);

    ctx.fillStyle = "#ffcf5c";
    ctx.textAlign = "center";
    ctx.fillText(warningText, CANVAS_W / 2, boxY + 20);
    ctx.restore();
  }

  function render() {
    drawApron();
    if (!levelData) return;
    drawBay(levelData.bay);
    drawObstacles();
    drawParkedAircraft();
    drawTraffic();
    drawTowBar();
    drawAircraft();
    drawTug();
    drawWarningBanner();
  }

  function loop(now) {
    if (!lastFrame) lastFrame = now;
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;

    update(dt);
    render();
    requestAnimationFrame(loop);
  }

  // Events
  window.addEventListener("keydown", (e) => {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
      e.preventDefault();
    }
    keys[e.code] = true;

    if (e.code === "Space" && !e.repeat) {
      toggleHitch();
    } else if (e.code === "KeyR" && !e.repeat && mode !== "menu") {
      btnResultNext.style.display = "";
      startLevel(currentLevelIndex);
    } else if ((e.code === "KeyP" || e.code === "Escape") && !e.repeat) {
      if (mode === "playing") {
        mode = "paused";
        showOverlay(overlayPause);
      } else if (mode === "paused") {
        mode = "playing";
        showOverlay(null);
      }
    }
  });

  window.addEventListener("keyup", (e) => {
    keys[e.code] = false;
  });

  if (btnSound && audio) {
    syncSoundButton();
    btnSound.addEventListener("click", () => {
      audio.toggle();
      syncSoundButton();
    });
  }

  document.getElementById("btn-play").addEventListener("click", () => {
    if (audio) audio.unlock();
    startLevel(0);
  });
  document.getElementById("btn-menu-instructions").addEventListener("click", () => {
    showOverlay(overlayInstructions);
  });
  document.getElementById("btn-instructions-play").addEventListener("click", () => {
    if (audio) audio.unlock();
    startLevel(0);
  });
  document.getElementById("btn-instructions-close").addEventListener("click", () => {
    showOverlay(overlayMenu);
  });
  document.getElementById("btn-menu-restart").addEventListener("click", () => {
    if (audio) audio.unlock();
    btnResultNext.style.display = "";
    startLevel(currentLevelIndex);
  });
  document.getElementById("btn-menu-levels").addEventListener("click", () => {
    buildLevelGrid();
    showOverlay(overlayLevels);
  });
  document.getElementById("btn-levels").addEventListener("click", () => {
    buildLevelGrid();
    if (mode === "playing") mode = "paused";
    showOverlay(overlayLevels);
  });
  document.getElementById("btn-levels-close").addEventListener("click", () => {
    if (mode === "paused") {
      mode = "playing";
      showOverlay(null);
    } else {
      showOverlay(overlayMenu);
    }
  });
  document.getElementById("btn-restart").addEventListener("click", () => {
    btnResultNext.style.display = "";
    startLevel(currentLevelIndex);
  });
  document.getElementById("btn-pause").addEventListener("click", () => {
    if (mode === "playing") {
      mode = "paused";
      showOverlay(overlayPause);
    } else if (mode === "paused") {
      mode = "playing";
      showOverlay(null);
    }
  });
  document.getElementById("btn-resume").addEventListener("click", () => {
    mode = "playing";
    showOverlay(null);
  });
  document.getElementById("btn-pause-restart").addEventListener("click", () => {
    btnResultNext.style.display = "";
    startLevel(currentLevelIndex);
  });
  document.getElementById("btn-pause-menu").addEventListener("click", () => {
    mode = "menu";
    showOverlay(overlayMenu);
  });
  btnResultNext.addEventListener("click", () => {
    btnResultNext.style.display = "";
    const next = currentLevelIndex + 1 < levels.length ? currentLevelIndex + 1 : 0;
    startLevel(next);
  });
  document.getElementById("btn-result-retry").addEventListener("click", () => {
    btnResultNext.style.display = "";
    startLevel(currentLevelIndex);
  });
  document.getElementById("btn-result-levels").addEventListener("click", () => {
    btnResultNext.style.display = "";
    buildLevelGrid();
    showOverlay(overlayLevels);
  });

  // Boot
  totalScore = progress.score || 0;
  updateScoreHud();
  initTraffic();
  loadLevel(0);
  buildLevelGrid();
  requestAnimationFrame(loop);
})();
