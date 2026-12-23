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
  const hudStatus = document.getElementById("hud-status");
  const hudTime = document.getElementById("hud-time");
  const hudPar = document.getElementById("hud-par");
  const hudHint = document.getElementById("hud-hint");

  const overlayMenu = document.getElementById("overlay-menu");
  const overlayLevels = document.getElementById("overlay-levels");
  const overlayPause = document.getElementById("overlay-pause");
  const overlayResult = document.getElementById("overlay-result");
  const levelGrid = document.getElementById("level-grid");

  const resultEyebrow = document.getElementById("result-eyebrow");
  const resultTitle = document.getElementById("result-title");
  const resultMessage = document.getElementById("result-message");
  const resultMeta = document.getElementById("result-meta");
  const btnResultNext = document.getElementById("btn-result-next");

  // Progress state
  const progress = loadProgress();

  // Game state
  let mode = "menu"; // "menu" | "playing" | "paused" | "won" | "crashed"
  let currentLevelIndex = 0;
  let elapsed = 0;
  let lastFrame = 0;
  let hitched = false;
  let tug = null;
  let aircraft = null;
  let levelData = null;

  const keys = Object.create(null);

  function loadProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          unlocked: Math.max(1, Number(parsed.unlocked) || 1),
          completed: parsed.completed || {},
        };
      }
    } catch (_) {
      // ignore storage errors
    }
    return { unlocked: 1, completed: {} };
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
    [overlayMenu, overlayLevels, overlayPause, overlayResult].forEach((el) => {
      el.classList.toggle("visible", el === target);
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
    hitched = false;

    tug = {
      x: levelData.tug.x,
      y: levelData.tug.y,
      angle: levelData.tug.angle,
      speed: 0,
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
    hudPar.textContent = formatTime(levelData.parTime);
    hudTime.textContent = "00:00";
    hudHint.textContent = levelData.hint;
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
      updateStatusHud();
      return;
    }
    const nose = getNoseWheelPos();
    const dist = Math.hypot(tug.x - nose.x, tug.y - nose.y);
    if (dist <= 62) {
      hitched = true;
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
    // Tug bounds
    if (tug.x < 18 || tug.x > CANVAS_W - 18 || tug.y < 18 || tug.y > CANVAS_H - 18) {
      return "Tug left the apron boundary.";
    }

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

    const isFinal = currentLevelIndex === levels.length - 1;
    resultEyebrow.textContent = isFinal ? "SHIFT COMPLETE" : "GATE CLEARED";
    resultTitle.textContent = isFinal ? "All 10 Levels Complete!" : `Level ${id} Complete!`;
    resultMessage.textContent = `Parked inside ${levelData.bay.label}.`;
    resultMeta.innerHTML = `<span>Time: <strong>${formatTime(elapsed)}</strong></span><span>Par: <strong>${formatTime(levelData.parTime)}</strong></span>`;
    btnResultNext.textContent = isFinal ? "Play Level 1" : "Next Level";
    showOverlay(overlayResult);
  }

  function triggerCrash(reason) {
    mode = "crashed";
    resultEyebrow.textContent = "GROUND INCIDENT";
    resultTitle.textContent = "Collision!";
    resultMessage.textContent = reason;
    resultMeta.innerHTML = `<span>Level: <strong>${levelData.id}</strong></span><span>Time: <strong>${formatTime(elapsed)}</strong></span>`;
    btnResultNext.textContent = "Next Level";
    btnResultNext.style.display = "none";
    showOverlay(overlayResult);
  }

  function update(dt) {
    if (mode !== "playing") return;

    elapsed += dt;
    hudTime.textContent = formatTime(elapsed);

    const throttle =
      (keys["ArrowUp"] || keys["KeyW"] ? 1 : 0) -
      (keys["ArrowDown"] || keys["KeyS"] ? 1 : 0);
    const steer =
      (keys["ArrowRight"] || keys["KeyD"] ? 1 : 0) -
      (keys["ArrowLeft"] || keys["KeyA"] ? 1 : 0);

    const maxSpeed = hitched ? 130 : 210;
    const accel = hitched ? 220 : 340;
    const drag = 260;

    if (throttle !== 0) {
      tug.speed += throttle * accel * dt;
    } else if (tug.speed > 0) {
      tug.speed = Math.max(0, tug.speed - drag * dt);
    } else if (tug.speed < 0) {
      tug.speed = Math.min(0, tug.speed + drag * dt);
    }
    tug.speed = Math.max(-maxSpeed * 0.65, Math.min(maxSpeed, tug.speed));

    const speedFactor = Math.abs(tug.speed) / maxSpeed;
    const steerDir = tug.speed >= -5 ? 1 : -1;
    const turnRate = hitched ? 2.1 : 3.0;
    if (Math.abs(tug.speed) > 4) {
      tug.angle += steer * turnRate * (0.4 + 0.6 * speedFactor) * steerDir * dt;
    }

    tug.x += Math.cos(tug.angle) * tug.speed * dt;
    tug.y += Math.sin(tug.angle) * tug.speed * dt;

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

    const crashReason = checkCollisions();
    if (crashReason) {
      triggerCrash(crashReason);
      return;
    }

    if (isAircraftInBay()) {
      btnResultNext.style.display = "";
      triggerWin();
    }
  }

  // Rendering
  function drawApron() {
    ctx.fillStyle = "#2d353e";
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    // Subtle concrete grid
    ctx.strokeStyle = "rgba(255, 255, 255, 0.045)";
    ctx.lineWidth = 1;
    for (let x = 0; x <= CANVAS_W; x += 55) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, CANVAS_H);
      ctx.stroke();
    }
    for (let y = 0; y <= CANVAS_H; y += 55) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(CANVAS_W, y);
      ctx.stroke();
    }

    // Perimeter yellow line
    ctx.strokeStyle = "rgba(245, 183, 0, 0.35)";
    ctx.lineWidth = 4;
    ctx.strokeRect(12, 12, CANVAS_W - 24, CANVAS_H - 24);
  }

  function drawBay(bay) {
    const x = bay.x - bay.w / 2;
    const y = bay.y - bay.h / 2;

    const inBay = isAircraftInBay();
    ctx.fillStyle = inBay ? "rgba(46, 213, 115, 0.28)" : "rgba(46, 213, 115, 0.12)";
    ctx.fillRect(x, y, bay.w, bay.h);

    ctx.strokeStyle = "#2ed573";
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 8]);
    ctx.strokeRect(x, y, bay.w, bay.h);
    ctx.setLineDash([]);

    ctx.fillStyle = "rgba(46, 213, 115, 0.9)";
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
    ctx.strokeStyle = "#f5b700";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(rear.x, rear.y);
    ctx.lineTo(nose.x, nose.y);
    ctx.stroke();
  }

  function drawAircraft() {
    ctx.save();
    ctx.translate(aircraft.x, aircraft.y);
    ctx.rotate(aircraft.angle);

    // Shadow
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.beginPath();
    ctx.ellipse(4, 6, aircraft.length * 0.48, 15, 0, 0, Math.PI * 2);
    ctx.fill();

    // Main wings
    ctx.fillStyle = "#cfd8e3";
    ctx.strokeStyle = "#7e8e9f";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(14, 0);
    ctx.lineTo(-22, -aircraft.wingspan * 0.48);
    ctx.lineTo(-34, -aircraft.wingspan * 0.48);
    ctx.lineTo(-14, 0);
    ctx.lineTo(-34, aircraft.wingspan * 0.48);
    ctx.lineTo(-22, aircraft.wingspan * 0.48);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Tailplane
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
    ctx.fillStyle = "#f4f7fb";
    ctx.beginPath();
    ctx.ellipse(0, 0, aircraft.length * 0.48, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Cockpit windshield
    ctx.fillStyle = "#26323f";
    ctx.beginPath();
    ctx.arc(aircraft.length * 0.34, 0, 6, -Math.PI * 0.45, Math.PI * 0.45);
    ctx.fill();

    ctx.restore();

    // Nose wheel hitch indicator ring when unhitched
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
    }
  }

  function drawTug() {
    ctx.save();
    ctx.translate(tug.x, tug.y);
    ctx.rotate(tug.angle);

    // Body
    ctx.fillStyle = "#f5b700";
    ctx.strokeStyle = "#1a2026";
    ctx.lineWidth = 2;
    ctx.fillRect(-tug.w / 2, -tug.h / 2, tug.w, tug.h);
    ctx.strokeRect(-tug.w / 2, -tug.h / 2, tug.w, tug.h);

    // Cab windshield
    ctx.fillStyle = "#1f2a35";
    ctx.fillRect(2, -tug.h / 2 + 4, 14, tug.h - 8);

    // Beacon light
    ctx.fillStyle = hitched ? "#2ed573" : "#ff6b35";
    ctx.beginPath();
    ctx.arc(-6, 0, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function render() {
    drawApron();
    if (!levelData) return;
    drawBay(levelData.bay);
    drawObstacles();
    drawTowBar();
    drawAircraft();
    drawTug();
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

  document.getElementById("btn-play").addEventListener("click", () => startLevel(0));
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
  loadLevel(0);
  buildLevelGrid();
  requestAnimationFrame(loop);
})();
