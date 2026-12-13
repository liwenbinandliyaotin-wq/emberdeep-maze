// Emberdeep Maze — a cartographer, three sunken floors, one brass key per
// floor, and wisps that object to being mapped.
//
// You walk a procedurally carved maze that is dark until you have been
// there: the main view lights the passages around your lantern, the map on
// the right fills in cell by cell as you explore, and the exit gate is
// marked on that map from the start — but it only opens with the floor's
// brass key, hidden in a dead end. Every run is timed and every step is
// counted; gems reward detours, wisps cost you ten seconds and a walk back
// to the entrance. Clear all three floors for a final time, step count and
// cartographer's rank.
//
// Controls: WASD / arrow keys to walk, click a passage to pathfind there,
// P or Esc pauses, M mutes, R restarts the floor, Enter starts.
// ?seed=N fixes the three floors. ?shot=start|play|end stages a scene for
// screenshots and sets window.__shotReady once it has painted.

import { collides, createRandom, generateMaze, shortestPath } from './maze.js';
import { createAudio } from './audio.js';

const WIDTH = 1280;
const HEIGHT = 800;
const BEST_KEY = 'emberdeep-maze-best-v1';
const FLOORS = [
  { name: 'The Reading Room', cols: 15, rows: 11, wisps: 1, braid: 0.4 },
  { name: 'The Flooded Stacks', cols: 19, rows: 13, wisps: 2, braid: 0.32 },
  { name: 'The Emberdeep Vault', cols: 23, rows: 15, wisps: 3, braid: 0.26 },
];

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const seed = Number.isInteger(seedParam) ? seedParam : Math.floor(Math.random() * 4294967296);

const canvas = document.getElementById('game');
const status = document.getElementById('status');
const ctx = canvas.getContext('2d');
const audio = createAudio();

const state = {
  screen: 'title', // title | play | paused | floorclear | victory
  floorIndex: 0,
  maze: null,
  cell: 40,
  originX: 40,
  originY: 110,
  player: { x: 0, y: 0, cellX: 0, cellY: 0, facing: 1, moving: false, invulnerable: 0 },
  wisps: [],
  seen: new Set(),
  trail: [],
  hasKey: false,
  keyTaken: false,
  gemsTaken: 0,
  gemsTotal: 0,
  time: 0,
  floorTime: 0,
  steps: 0,
  floorSteps: 0,
  catches: 0,
  message: '',
  messageUntil: 0,
  clickPath: [],
  keys: new Set(),
  best: readBest(),
  finishedAt: null,
};

function readBest() {
  try {
    const raw = window.localStorage.getItem(BEST_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveBest(record) {
  try {
    window.localStorage.setItem(BEST_KEY, JSON.stringify(record));
  } catch {
    // Storage may be unavailable; the record then lasts this visit only.
  }
}

function announce(text) {
  status.textContent = text;
}

function say(text, seconds = 2.6) {
  state.message = text;
  state.messageUntil = performance.now() / 1000 + seconds;
}

function cellCenter(cx, cy) {
  return {
    x: state.originX + (cx + 0.5) * state.cell,
    y: state.originY + (cy + 0.5) * state.cell,
  };
}

function loadFloor(index) {
  const spec = FLOORS[index];
  const random = createRandom(seed + index * 7919);
  state.floorIndex = index;
  state.maze = generateMaze(spec.cols, spec.rows, random, spec.braid);
  state.cell = Math.floor(Math.min(840 / spec.cols, 640 / spec.rows));
  state.originX = Math.round(40 + (840 - state.cell * spec.cols) / 2);
  state.originY = Math.round(118 + (640 - state.cell * spec.rows) / 2);
  const start = cellCenter(state.maze.start.x, state.maze.start.y);
  state.player.x = start.x;
  state.player.y = start.y;
  state.player.cellX = state.maze.start.x;
  state.player.cellY = state.maze.start.y;
  state.player.invulnerable = 0;
  state.seen = new Set();
  state.trail = [{ x: state.maze.start.x, y: state.maze.start.y }];
  state.hasKey = false;
  state.keyTaken = false;
  state.gemsTotal = state.maze.gems.length;
  state.floorTime = 0;
  state.floorSteps = 0;
  state.clickPath = [];
  state.wisps = [];
  for (let i = 0; i < spec.wisps; i += 1) {
    // Wisps start far from the entrance, spread across the floor.
    let anchor = state.maze.exit;
    for (let tries = 0; tries < 40; tries += 1) {
      const cx = Math.floor(random() * spec.cols);
      const cy = Math.floor(random() * spec.rows);
      if (Math.abs(cx - state.maze.start.x) + Math.abs(cy - state.maze.start.y) > spec.cols * 0.7) {
        anchor = { x: cx, y: cy };
        break;
      }
    }
    const pos = cellCenter(anchor.x, anchor.y);
    state.wisps.push({
      x: pos.x,
      y: pos.y,
      cellX: anchor.x,
      cellY: anchor.y,
      path: [],
      repathIn: random() * 0.5,
      phase: random() * Math.PI * 2,
      random,
    });
  }
  revealAround(state.player.cellX, state.player.cellY);
}

function revealAround(cx, cy) {
  const radius = 2.3;
  for (let y = Math.max(0, cy - 3); y <= Math.min(state.maze.rows - 1, cy + 3); y += 1) {
    for (let x = Math.max(0, cx - 3); x <= Math.min(state.maze.cols - 1, cx + 3); x += 1) {
      if (Math.hypot(x - cx, y - cy) <= radius) state.seen.add(`${x},${y}`);
    }
  }
}

function startRun() {
  state.time = 0;
  state.steps = 0;
  state.gemsTaken = 0;
  state.catches = 0;
  state.finishedAt = null;
  loadFloor(0);
  state.screen = 'play';
  say('Floor 1 — find the brass key, then the marked gate.', 3.4);
  announce('Playing. Floor 1, The Reading Room. Find the brass key, then reach the exit gate.');
}

function restartFloor() {
  const gemsBefore = state.maze.gems.filter((gem) => gem.taken).length;
  state.gemsTaken -= gemsBefore;
  loadFloor(state.floorIndex);
  state.screen = 'play';
  say('Floor restarted. The map is blank again.', 2.2);
}

function clearFloor() {
  audio.floorClear();
  if (state.floorIndex >= FLOORS.length - 1) {
    state.screen = 'victory';
    state.finishedAt = state.time;
    audio.victory();
    const record = { time: Math.round(state.time), steps: state.steps, gems: state.gemsTaken };
    if (!state.best || record.time < state.best.time) {
      state.best = record;
      saveBest(record);
    }
    announce(`Victory. Total time ${formatTime(state.time)}, ${state.steps} steps, ${state.gemsTaken} gems.`);
  } else {
    state.screen = 'floorclear';
    announce(`Floor ${state.floorIndex + 1} clear in ${formatTime(state.floorTime)}. Press Enter for the next floor.`);
  }
}

function nextFloor() {
  loadFloor(state.floorIndex + 1);
  state.screen = 'play';
  say(`Floor ${state.floorIndex + 1} — ${FLOORS[state.floorIndex].name}.`, 3);
  announce(`Floor ${state.floorIndex + 1}, ${FLOORS[state.floorIndex].name}.`);
}

function formatTime(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

function rankFor(time, steps, gems) {
  const par = 240;
  if (time <= par && gems >= 12) return 'Master Cartographer';
  if (time <= par * 1.5) return 'Senior Cartographer';
  if (time <= par * 2.2) return 'Journeyman Mapper';
  if (steps > 0) return 'Apprentice of the Stacks';
  return 'Lost, but home';
}

// ---------------------------------------------------------------- movement

function tryMove(dx, dy, dt) {
  const speed = state.cell * 3.6;
  const radius = state.cell * 0.3;
  const localX = state.player.x - state.originX;
  const localY = state.player.y - state.originY;
  let moved = false;
  if (dx !== 0) {
    const nx = localX + dx * speed * dt;
    if (!collides(state.maze, nx, localY, radius, state.cell)) {
      state.player.x = state.originX + nx;
      moved = true;
    }
  }
  if (dy !== 0) {
    const ny = state.player.y - state.originY + dy * speed * dt;
    if (!collides(state.maze, state.player.x - state.originX, ny, radius, state.cell)) {
      state.player.y = state.originY + ny;
      moved = true;
    }
  }
  if (dx !== 0) state.player.facing = dx > 0 ? 1 : -1;
  return moved;
}

function updatePlayer(dt) {
  let dx = 0;
  let dy = 0;
  if (state.keys.has('left')) dx -= 1;
  if (state.keys.has('right')) dx += 1;
  if (state.keys.has('up')) dy -= 1;
  if (state.keys.has('down')) dy += 1;

  if (dx !== 0 || dy !== 0) {
    state.clickPath = [];
    const length = Math.hypot(dx, dy);
    state.player.moving = tryMove(dx / length, dy / length, dt);
  } else if (state.clickPath.length > 0) {
    const targetCell = state.clickPath[0];
    const target = cellCenter(targetCell.x, targetCell.y);
    const vx = target.x - state.player.x;
    const vy = target.y - state.player.y;
    const distance = Math.hypot(vx, vy);
    if (distance < state.cell * 0.12) {
      state.clickPath.shift();
      state.player.moving = false;
    } else {
      state.player.moving = tryMove(vx / distance, vy / distance, dt);
      if (!state.player.moving) state.clickPath = [];
    }
  } else {
    state.player.moving = false;
  }

  const cellX = Math.floor((state.player.x - state.originX) / state.cell);
  const cellY = Math.floor((state.player.y - state.originY) / state.cell);
  if (cellX !== state.player.cellX || cellY !== state.player.cellY) {
    state.player.cellX = cellX;
    state.player.cellY = cellY;
    state.steps += 1;
    state.floorSteps += 1;
    state.trail.push({ x: cellX, y: cellY });
    if (state.trail.length > 400) state.trail.shift();
    revealAround(cellX, cellY);
    audio.step();
    onEnterCell(cellX, cellY);
  }
  if (state.player.invulnerable > 0) state.player.invulnerable -= dt;
}

function onEnterCell(cx, cy) {
  const maze = state.maze;
  for (const gem of maze.gems) {
    if (!gem.taken && gem.x === cx && gem.y === cy) {
      gem.taken = true;
      state.gemsTaken += 1;
      audio.gem();
      say(`Ink gem collected (${state.gemsTaken} total).`, 1.8);
    }
  }
  if (!state.keyTaken && maze.key.x === cx && maze.key.y === cy) {
    state.keyTaken = true;
    state.hasKey = true;
    audio.key();
    say('Brass key in hand — the marked gate will open now.', 3);
    announce('Brass key collected. Reach the exit gate.');
  }
  if (maze.exit.x === cx && maze.exit.y === cy) {
    if (state.hasKey) {
      clearFloor();
    } else {
      audio.locked();
      say('The gate is locked. It wants the brass key.', 2.6);
      // Nudge back out of the gate cell so the message can trigger again.
      const back = state.trail[state.trail.length - 2] ?? maze.start;
      const pos = cellCenter(back.x, back.y);
      state.player.x = pos.x;
      state.player.y = pos.y;
      state.player.cellX = back.x;
      state.player.cellY = back.y;
      state.clickPath = [];
    }
  }
}

// ------------------------------------------------------------------- wisps

function updateWisps(dt) {
  for (const wisp of state.wisps) {
    wisp.phase += dt * 3;
    wisp.repathIn -= dt;
    const playerDistance =
      Math.abs(wisp.cellX - state.player.cellX) + Math.abs(wisp.cellY - state.player.cellY);
    if (wisp.repathIn <= 0) {
      wisp.repathIn = 0.45;
      let goal;
      if (playerDistance <= 5 && state.player.invulnerable <= 0) {
        goal = { x: state.player.cellX, y: state.player.cellY };
      } else if (wisp.path.length === 0) {
        goal = {
          x: Math.floor(wisp.random() * state.maze.cols),
          y: Math.floor(wisp.random() * state.maze.rows),
        };
      }
      if (goal) {
        wisp.path = shortestPath(state.maze.cells, state.maze.cols, state.maze.rows, wisp, goal).slice(1);
      }
    }
    if (wisp.path.length > 0) {
      const target = cellCenter(wisp.path[0].x, wisp.path[0].y);
      const vx = target.x - wisp.x;
      const vy = target.y - wisp.y;
      const distance = Math.hypot(vx, vy);
      const speed = state.cell * (playerDistance <= 5 ? 2.05 : 1.45);
      if (distance < 3) {
        wisp.cellX = wisp.path[0].x;
        wisp.cellY = wisp.path[0].y;
        wisp.path.shift();
      } else {
        wisp.x += (vx / distance) * speed * dt;
        wisp.y += (vy / distance) * speed * dt;
        wisp.cellX = Math.floor((wisp.x - state.originX) / state.cell);
        wisp.cellY = Math.floor((wisp.y - state.originY) / state.cell);
      }
    }
    const caught =
      state.player.invulnerable <= 0 &&
      Math.hypot(wisp.x - state.player.x, wisp.y - state.player.y) < state.cell * 0.42;
    if (caught) {
      state.catches += 1;
      state.time += 10;
      state.floorTime += 10;
      audio.caught();
      const start = cellCenter(state.maze.start.x, state.maze.start.y);
      state.player.x = start.x;
      state.player.y = start.y;
      state.player.cellX = state.maze.start.x;
      state.player.cellY = state.maze.start.y;
      state.player.invulnerable = 2.5;
      state.clickPath = [];
      revealAround(state.player.cellX, state.player.cellY);
      say('A wisp caught you! +10 seconds, back to the entrance.', 3);
      announce('Caught by a wisp. Ten seconds added, back at the entrance.');
    }
  }
}

// ------------------------------------------------------------------ render

function fitCanvas() {
  const scale = Math.min(window.innerWidth / WIDTH, window.innerHeight / HEIGHT);
  canvas.width = Math.round(WIDTH * scale * (window.devicePixelRatio || 1));
  canvas.height = Math.round(HEIGHT * scale * (window.devicePixelRatio || 1));
  canvas.style.width = `${Math.round(WIDTH * scale)}px`;
  canvas.style.height = `${Math.round(HEIGHT * scale)}px`;
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawBackground() {
  const gradient = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  gradient.addColorStop(0, '#171126');
  gradient.addColorStop(0.55, '#100c1e');
  gradient.addColorStop(1, '#0a0714');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  // Faint ember dust drifting over the whole scene.
  ctx.fillStyle = 'rgba(255, 176, 92, 0.16)';
  for (let i = 0; i < 46; i += 1) {
    const x = ((i * 173) % WIDTH) + Math.sin(performance.now() / 2400 + i) * 6;
    const y = ((i * 97) % HEIGHT) + Math.cos(performance.now() / 3000 + i * 1.7) * 5;
    ctx.beginPath();
    ctx.arc(x, y, i % 5 === 0 ? 2 : 1.2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawMaze() {
  const { maze, cell } = state;
  const now = performance.now() / 1000;

  // Floor tiles: bright where the lantern has been, dim where remembered,
  // near-black where the map is still blank.
  for (let y = 0; y < maze.rows; y += 1) {
    for (let x = 0; x < maze.cols; x += 1) {
      const seen = state.seen.has(`${x},${y}`);
      const near = Math.hypot(x - state.player.cellX, y - state.player.cellY) <= 2.3;
      const px = state.originX + x * cell;
      const py = state.originY + y * cell;
      if (near) ctx.fillStyle = (x + y) % 2 === 0 ? '#3a2c50' : '#342847';
      else if (seen) ctx.fillStyle = (x + y) % 2 === 0 ? '#241b38' : '#201831';
      else ctx.fillStyle = '#120d20';
      ctx.fillRect(px, py, cell, cell);
    }
  }

  // Breadcrumb trail of visited cells.
  ctx.fillStyle = 'rgba(255, 205, 120, 0.35)';
  for (const point of state.trail) {
    const c = cellCenter(point.x, point.y);
    ctx.beginPath();
    ctx.arc(c.x, c.y, Math.max(2, cell * 0.07), 0, Math.PI * 2);
    ctx.fill();
  }

  // Gems and key, only once their cell has been seen.
  for (const gem of maze.gems) {
    if (gem.taken || !state.seen.has(`${gem.x},${gem.y}`)) continue;
    const c = cellCenter(gem.x, gem.y);
    const bob = Math.sin(now * 3 + gem.x + gem.y) * cell * 0.06;
    ctx.save();
    ctx.translate(c.x, c.y + bob);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#57e6c9';
    ctx.shadowColor = '#57e6c9';
    ctx.shadowBlur = 12;
    const s = cell * 0.17;
    ctx.fillRect(-s, -s, s * 2, s * 2);
    ctx.restore();
  }
  if (!state.keyTaken && state.seen.has(`${maze.key.x},${maze.key.y}`)) {
    drawKey(cellCenter(maze.key.x, maze.key.y), cell * 0.34, now);
  }

  // Exit gate: an arch with bars while locked, open light with the key.
  if (state.seen.has(`${maze.exit.x},${maze.exit.y}`)) {
    const c = cellCenter(maze.exit.x, maze.exit.y);
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.fillStyle = state.hasKey ? '#ffe9a8' : '#8a6a2f';
    ctx.shadowColor = state.hasKey ? '#ffd166' : 'transparent';
    ctx.shadowBlur = state.hasKey ? 22 : 0;
    roundRect(-cell * 0.32, -cell * 0.38, cell * 0.64, cell * 0.76, cell * 0.3);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = state.hasKey ? '#fff7dd' : '#2a1e10';
    roundRect(-cell * 0.22, -cell * 0.28, cell * 0.44, cell * 0.66, cell * 0.22);
    ctx.fill();
    if (!state.hasKey) {
      ctx.strokeStyle = '#c9a24d';
      ctx.lineWidth = Math.max(2, cell * 0.06);
      for (const offset of [-0.13, 0, 0.13]) {
        ctx.beginPath();
        ctx.moveTo(cell * offset, -cell * 0.26);
        ctx.lineTo(cell * offset, cell * 0.36);
        ctx.stroke();
      }
      drawKey({ x: 0, y: cell * 0.02 }, cell * 0.2, 0);
    }
    ctx.restore();
  }

  // Walls on top, so passages read clearly.
  ctx.lineCap = 'round';
  for (let y = 0; y < maze.rows; y += 1) {
    for (let x = 0; x < maze.cols; x += 1) {
      const cellData = maze.cells[y * maze.cols + x];
      const seen = state.seen.has(`${x},${y}`);
      const near = Math.hypot(x - state.player.cellX, y - state.player.cellY) <= 2.3;
      ctx.strokeStyle = near ? '#b78bff' : seen ? '#5d478a' : '#241a3d';
      ctx.lineWidth = Math.max(3, cell * 0.13);
      const px = state.originX + x * cell;
      const py = state.originY + y * cell;
      ctx.beginPath();
      if (cellData.walls[0]) { ctx.moveTo(px, py); ctx.lineTo(px + cell, py); }
      if (cellData.walls[3]) { ctx.moveTo(px, py); ctx.lineTo(px, py + cell); }
      if (y === maze.rows - 1 && cellData.walls[2]) { ctx.moveTo(px, py + cell); ctx.lineTo(px + cell, py + cell); }
      if (x === maze.cols - 1 && cellData.walls[1]) { ctx.moveTo(px + cell, py); ctx.lineTo(px + cell, py + cell); }
      ctx.stroke();
    }
  }

  // Click-to-move path preview.
  if (state.clickPath.length > 0) {
    ctx.strokeStyle = 'rgba(87, 230, 201, 0.75)';
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 7]);
    ctx.beginPath();
    ctx.moveTo(state.player.x, state.player.y);
    for (const point of state.clickPath) {
      const c = cellCenter(point.x, point.y);
      ctx.lineTo(c.x, c.y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  for (const wisp of state.wisps) drawWisp(wisp, now);
  drawPlayer(now);

  // Lantern glow over the maze.
  const glow = ctx.createRadialGradient(
    state.player.x, state.player.y, cell * 0.4,
    state.player.x, state.player.y, cell * 3.4,
  );
  glow.addColorStop(0, 'rgba(255, 196, 96, 0.20)');
  glow.addColorStop(1, 'rgba(255, 196, 96, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(state.originX - cell, state.originY - cell, maze.cols * cell + cell * 2, maze.rows * cell + cell * 2);
}

function drawKey(center, size, now) {
  ctx.save();
  ctx.translate(center.x, center.y + Math.sin(now * 2.4) * 3);
  ctx.rotate(-0.5);
  ctx.strokeStyle = '#ffd166';
  ctx.fillStyle = '#ffd166';
  ctx.shadowColor = '#ffd166';
  ctx.shadowBlur = 14;
  ctx.lineWidth = Math.max(2.5, size * 0.22);
  ctx.beginPath();
  ctx.arc(-size * 0.55, 0, size * 0.42, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-size * 0.15, 0);
  ctx.lineTo(size * 0.85, 0);
  ctx.stroke();
  ctx.fillRect(size * 0.45, 0, size * 0.16, size * 0.42);
  ctx.fillRect(size * 0.75, 0, size * 0.16, size * 0.55);
  ctx.restore();
}

function drawPlayer(now) {
  const { player, cell } = state;
  const bob = player.moving ? Math.sin(now * 14) * cell * 0.045 : Math.sin(now * 2.2) * cell * 0.02;
  ctx.save();
  ctx.translate(player.x, player.y + bob);
  if (player.invulnerable > 0 && Math.floor(now * 8) % 2 === 0) ctx.globalAlpha = 0.45;
  // Cloak
  ctx.fillStyle = '#2ec4b6';
  ctx.beginPath();
  ctx.moveTo(0, -cell * 0.34);
  ctx.quadraticCurveTo(cell * 0.34, -cell * 0.1, cell * 0.3, cell * 0.36);
  ctx.quadraticCurveTo(0, cell * 0.46, -cell * 0.3, cell * 0.36);
  ctx.quadraticCurveTo(-cell * 0.34, -cell * 0.1, 0, -cell * 0.34);
  ctx.fill();
  // Hood and face
  ctx.fillStyle = '#1d8f83';
  ctx.beginPath();
  ctx.arc(0, -cell * 0.2, cell * 0.21, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffd9b3';
  ctx.beginPath();
  ctx.arc(player.facing * cell * 0.04, -cell * 0.17, cell * 0.13, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#26202e';
  ctx.beginPath();
  ctx.arc(player.facing * cell * 0.09, -cell * 0.19, cell * 0.025, 0, Math.PI * 2);
  ctx.fill();
  // Lantern in the leading hand
  const lx = player.facing * cell * 0.36;
  const ly = cell * 0.08 + Math.sin(now * 3.1) * 2;
  ctx.strokeStyle = '#8a6a2f';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(player.facing * cell * 0.2, 0);
  ctx.lineTo(lx, ly - cell * 0.14);
  ctx.stroke();
  ctx.fillStyle = '#ffcf6e';
  ctx.shadowColor = '#ffb347';
  ctx.shadowBlur = 18;
  roundRect(lx - cell * 0.1, ly - cell * 0.13, cell * 0.2, cell * 0.26, 4);
  ctx.fill();
  ctx.restore();
}

function drawWisp(wisp, now) {
  if (!state.seen.has(`${wisp.cellX},${wisp.cellY}`)) return;
  const { cell } = state;
  const bob = Math.sin(wisp.phase) * cell * 0.08;
  ctx.save();
  ctx.translate(wisp.x, wisp.y + bob);
  ctx.fillStyle = 'rgba(255, 107, 107, 0.92)';
  ctx.shadowColor = '#ff6b6b';
  ctx.shadowBlur = 20;
  ctx.beginPath();
  ctx.arc(0, -cell * 0.08, cell * 0.24, Math.PI, 0);
  ctx.quadraticCurveTo(cell * 0.26, cell * 0.22, cell * 0.12, cell * 0.3);
  ctx.quadraticCurveTo(0, cell * 0.14, -cell * 0.12, cell * 0.3);
  ctx.quadraticCurveTo(-cell * 0.26, cell * 0.22, -cell * 0.24, -cell * 0.08);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#2b0f14';
  for (const offset of [-0.09, 0.09]) {
    ctx.beginPath();
    ctx.arc(cell * offset, -cell * 0.1, cell * 0.04, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(0, cell * 0.04, cell * 0.055, 0, Math.PI);
  ctx.fill();
  ctx.restore();
  void now;
}

function drawHud() {
  ctx.fillStyle = 'rgba(24, 17, 42, 0.92)';
  roundRect(28, 22, 852, 76, 16);
  ctx.fill();
  ctx.strokeStyle = 'rgba(183, 139, 255, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffd166';
  ctx.font = '700 30px Georgia, serif';
  ctx.fillText('EMBERDEEP MAZE', 52, 58);
  ctx.fillStyle = '#cbb8f2';
  ctx.font = '16px Georgia, serif';
  ctx.fillText(`Floor ${state.floorIndex + 1} of 3 · ${FLOORS[state.floorIndex].name}`, 52, 84);

  const stats = [
    ['TIME', formatTime(state.time)],
    ['STEPS', String(state.steps)],
    ['GEMS', `${state.gemsTaken}`],
    ['KEY', state.hasKey ? 'YES' : '—'],
  ];
  stats.forEach(([label, value], i) => {
    const x = 500 + i * 94;
    ctx.fillStyle = '#9d8bc7';
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.fillText(label, x, 48);
    ctx.fillStyle = label === 'KEY' && state.hasKey ? '#ffd166' : '#f4efff';
    ctx.font = '700 27px system-ui, sans-serif';
    ctx.fillText(value, x, 82);
  });

  if (state.message && performance.now() / 1000 < state.messageUntil) {
    ctx.fillStyle = 'rgba(16, 10, 30, 0.88)';
    const width = Math.min(820, 40 + state.message.length * 9.2);
    roundRect(454 - width / 2, 716, width, 44, 12);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 209, 102, 0.5)';
    ctx.stroke();
    ctx.fillStyle = '#ffe9a8';
    ctx.font = '600 19px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(state.message, 454, 745);
    ctx.textAlign = 'left';
  }
}

function drawSidePanel() {
  const x = 908;
  ctx.fillStyle = 'rgba(24, 17, 42, 0.92)';
  roundRect(x, 22, 344, 736, 18);
  ctx.fill();
  ctx.strokeStyle = 'rgba(183, 139, 255, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#ffd166';
  ctx.font = '700 21px Georgia, serif';
  ctx.fillText('THE MAP SO FAR', x + 24, 62);
  ctx.fillStyle = '#cbb8f2';
  ctx.font = '15px system-ui, sans-serif';
  const explored = Math.round((state.seen.size / (state.maze.cols * state.maze.rows)) * 100);
  ctx.fillText(`${explored}% of this floor charted`, x + 24, 88);

  // Minimap: only charted cells are inked; the gate is marked from the
  // start, the key appears once its cell has been seen.
  const mapW = 296;
  const mapH = 300;
  const mini = Math.min(mapW / state.maze.cols, mapH / state.maze.rows);
  const mapX = x + 24 + (mapW - mini * state.maze.cols) / 2;
  const mapY = 108 + (mapH - mini * state.maze.rows) / 2;
  ctx.fillStyle = '#120d20';
  roundRect(x + 16, 100, 312, 316, 12);
  ctx.fill();
  for (let cy = 0; cy < state.maze.rows; cy += 1) {
    for (let cx = 0; cx < state.maze.cols; cx += 1) {
      if (!state.seen.has(`${cx},${cy}`)) continue;
      ctx.fillStyle = (cx + cy) % 2 === 0 ? '#4a3573' : '#423065';
      ctx.fillRect(mapX + cx * mini, mapY + cy * mini, mini, mini);
      const cellData = state.maze.cells[cy * state.maze.cols + cx];
      ctx.strokeStyle = '#c9a8ff';
      ctx.lineWidth = Math.max(1, mini * 0.16);
      ctx.beginPath();
      if (cellData.walls[0]) { ctx.moveTo(mapX + cx * mini, mapY + cy * mini); ctx.lineTo(mapX + (cx + 1) * mini, mapY + cy * mini); }
      if (cellData.walls[3]) { ctx.moveTo(mapX + cx * mini, mapY + cy * mini); ctx.lineTo(mapX + cx * mini, mapY + (cy + 1) * mini); }
      // South and east walls belong to the neighbour's north/west edge,
      // except on the last row and column where they close the map.
      if (cy === state.maze.rows - 1 && cellData.walls[2]) { ctx.moveTo(mapX + cx * mini, mapY + (cy + 1) * mini); ctx.lineTo(mapX + (cx + 1) * mini, mapY + (cy + 1) * mini); }
      if (cx === state.maze.cols - 1 && cellData.walls[1]) { ctx.moveTo(mapX + (cx + 1) * mini, mapY + cy * mini); ctx.lineTo(mapX + (cx + 1) * mini, mapY + (cy + 1) * mini); }
      ctx.stroke();
    }
  }
  const mark = (cx, cy, color, radius) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(mapX + (cx + 0.5) * mini, mapY + (cy + 0.5) * mini, radius, 0, Math.PI * 2);
    ctx.fill();
  };
  mark(state.maze.exit.x, state.maze.exit.y, '#ffd166', Math.max(4, mini * 0.34));
  if (!state.keyTaken && state.seen.has(`${state.maze.key.x},${state.maze.key.y}`)) {
    mark(state.maze.key.x, state.maze.key.y, '#ffb347', Math.max(3, mini * 0.26));
  }
  for (const gem of state.maze.gems) {
    if (!gem.taken && state.seen.has(`${gem.x},${gem.y}`)) mark(gem.x, gem.y, '#57e6c9', Math.max(2.5, mini * 0.2));
  }
  mark(state.player.cellX, state.player.cellY, '#ffffff', Math.max(3.5, mini * 0.3));

  const legend = [
    ['#ffffff', 'You'],
    ['#ffd166', state.hasKey ? 'Gate — open, go!' : 'Gate — needs the brass key'],
    ['#ffb347', state.keyTaken ? 'Key — in your pocket' : 'Brass key (once seen)'],
    ['#57e6c9', 'Ink gems — worth the detour'],
    ['#ff6b6b', 'Wisps — a catch costs 10s'],
  ];
  legend.forEach(([color, text], i) => {
    const y = 452 + i * 30;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x + 34, y - 5, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e8ddff';
    ctx.font = '16px system-ui, sans-serif';
    ctx.fillText(text, x + 52, y);
  });

  ctx.fillStyle = '#9d8bc7';
  ctx.font = '15px system-ui, sans-serif';
  const lines = [
    'WASD / arrows — walk',
    'Click a passage — pathfind',
    'P pause · R restart floor · M mute',
    state.best ? `Best run: ${formatTime(state.best.time)} · ${state.best.steps} steps` : 'No finished run yet — chart one.',
  ];
  lines.forEach((line, i) => ctx.fillText(line, x + 24, 622 + i * 28));
}

function drawOverlayPanel(title, lines, footer) {
  ctx.fillStyle = 'rgba(8, 5, 18, 0.66)';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = 'rgba(28, 19, 50, 0.97)';
  roundRect(290, 150, 700, 470, 24);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 209, 102, 0.65)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd166';
  ctx.font = '700 52px Georgia, serif';
  ctx.fillText(title, WIDTH / 2, 242);
  ctx.fillStyle = '#e8ddff';
  ctx.font = '21px Georgia, serif';
  lines.forEach((line, i) => ctx.fillText(line, WIDTH / 2, 308 + i * 36));
  ctx.fillStyle = '#57e6c9';
  ctx.font = '700 23px system-ui, sans-serif';
  ctx.fillText(footer, WIDTH / 2, 566);
  ctx.textAlign = 'left';
}

function draw() {
  ctx.setTransform(canvas.width / WIDTH, 0, 0, canvas.height / HEIGHT, 0, 0);
  drawBackground();
  drawMaze();
  drawHud();
  drawSidePanel();
  if (state.screen === 'title') {
    drawOverlayPanel(
      'EMBERDEEP MAZE',
      [
        'Three sunken floors. One brass key on each.',
        'Your lantern lights the passages; the map fills as you go.',
        'The gate is marked — but it opens only with the key.',
        'Gems reward detours. Wisps cost ten seconds a catch.',
        'Every run is timed. Every step is counted.',
      ],
      'Press Enter or click to begin mapping',
    );
  } else if (state.screen === 'paused') {
    drawOverlayPanel('PAUSED', ['The lantern waits. The wisps, politely, also wait.'], 'P or Enter to resume');
  } else if (state.screen === 'floorclear') {
    drawOverlayPanel(
      `FLOOR ${state.floorIndex + 1} CLEAR`,
      [
        `${FLOORS[state.floorIndex].name} is charted.`,
        `Floor time ${formatTime(state.floorTime)} · ${state.floorSteps} steps`,
        `Running total ${formatTime(state.time)} · ${state.steps} steps · ${state.gemsTaken} gems`,
        `Next: ${FLOORS[state.floorIndex + 1].name} — bigger, darker, more wisps.`,
      ],
      'Press Enter to descend',
    );
  } else if (state.screen === 'victory') {
    drawOverlayPanel(
      'THE ATLAS IS COMPLETE',
      [
        'All three floors charted, every gate opened.',
        `Total time ${formatTime(state.time)} · ${state.steps} steps`,
        `Ink gems ${state.gemsTaken} · Wisp catches ${state.catches}`,
        `Rank: ${rankFor(state.time, state.steps, state.gemsTaken)}`,
        state.best ? `Best run on this machine: ${formatTime(state.best.time)}` : '',
      ],
      'Press Enter to map a new maze',
    );
  }
}

// -------------------------------------------------------------------- loop

let lastFrame = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - lastFrame) / 1000, 0.05);
  lastFrame = now;
  if (state.screen === 'play') {
    state.time += dt;
    state.floorTime += dt;
    updatePlayer(dt);
    if (state.screen === 'play') updateWisps(dt);
  }
  draw();
}

// ------------------------------------------------------------------- input

const KEYMAP = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
};

window.addEventListener('keydown', (event) => {
  audio.unlock();
  if (KEYMAP[event.code]) {
    state.keys.add(KEYMAP[event.code]);
    event.preventDefault();
    return;
  }
  if (event.code === 'Enter' || event.code === 'Space') {
    if (state.screen === 'title' || state.screen === 'victory') startRun();
    else if (state.screen === 'floorclear') nextFloor();
    else if (state.screen === 'paused') state.screen = 'play';
    event.preventDefault();
  } else if (event.code === 'KeyP' || event.code === 'Escape') {
    if (state.screen === 'play') state.screen = 'paused';
    else if (state.screen === 'paused') state.screen = 'play';
  } else if (event.code === 'KeyR' && (state.screen === 'play' || state.screen === 'paused')) {
    restartFloor();
  } else if (event.code === 'KeyM') {
    say(audio.toggleMute() ? 'Sound off.' : 'Sound on.', 1.4);
  }
});
window.addEventListener('keyup', (event) => {
  if (KEYMAP[event.code]) state.keys.delete(KEYMAP[event.code]);
});
window.addEventListener('resize', fitCanvas);

canvas.addEventListener('pointerdown', (event) => {
  audio.unlock();
  if (state.screen === 'title' || state.screen === 'victory') {
    startRun();
    return;
  }
  if (state.screen === 'floorclear') {
    nextFloor();
    return;
  }
  if (state.screen !== 'play') return;
  const rect = canvas.getBoundingClientRect();
  const px = ((event.clientX - rect.left) / rect.width) * WIDTH;
  const py = ((event.clientY - rect.top) / rect.height) * HEIGHT;
  const cx = Math.floor((px - state.originX) / state.cell);
  const cy = Math.floor((py - state.originY) / state.cell);
  if (cx < 0 || cy < 0 || cx >= state.maze.cols || cy >= state.maze.rows) return;
  const path = shortestPath(
    state.maze.cells, state.maze.cols, state.maze.rows,
    { x: state.player.cellX, y: state.player.cellY }, { x: cx, y: cy },
  );
  if (path.length > 1) {
    state.clickPath = path.slice(1);
    audio.click();
  }
});

// ------------------------------------------------------- screenshot staging

function stageShot(name) {
  if (name === 'start') {
    loadFloor(0);
    // Chart a welcoming corner so the title sits over a living maze.
    const route = shortestPath(
      state.maze.cells, state.maze.cols, state.maze.rows, state.maze.start, state.maze.key,
    );
    for (const point of route.slice(0, 9)) revealAround(point.x, point.y);
    state.screen = 'title';
  } else if (name === 'play') {
    state.time = 83;
    state.steps = 141;
    state.gemsTaken = 3;
    loadFloor(1);
    state.floorTime = 47;
    state.floorSteps = 68;
    // Walk the player part-way to the key, charting the map as they go.
    const route = shortestPath(
      state.maze.cells, state.maze.cols, state.maze.rows, state.maze.start, state.maze.key,
    );
    const stop = route[Math.floor(route.length * 0.55)];
    for (const point of route.slice(0, Math.floor(route.length * 0.55) + 1)) {
      revealAround(point.x, point.y);
      state.trail.push(point);
    }
    const pos = cellCenter(stop.x, stop.y);
    state.player.x = pos.x;
    state.player.y = pos.y;
    state.player.cellX = stop.x;
    state.player.cellY = stop.y;
    // Park a wisp in charted territory so the threat reads in the shot.
    if (state.wisps[0]) {
      const wispCell = route[Math.min(route.length - 1, Math.floor(route.length * 0.55) + 4)];
      const wispPos = cellCenter(wispCell.x, wispCell.y);
      state.wisps[0].x = wispPos.x;
      state.wisps[0].y = wispPos.y;
      state.wisps[0].cellX = wispCell.x;
      state.wisps[0].cellY = wispCell.y;
      revealAround(wispCell.x, wispCell.y);
    }
    say('The key is close — mind the wisp.', 60);
    state.screen = 'play';
  } else if (name === 'end') {
    state.time = 214;
    state.steps = 386;
    state.gemsTaken = 13;
    state.catches = 1;
    loadFloor(2);
    state.floorTime = 96;
    state.floorSteps = 158;
    state.hasKey = true;
    state.keyTaken = true;
    const route = shortestPath(
      state.maze.cells, state.maze.cols, state.maze.rows, state.maze.start, state.maze.exit,
    );
    for (const point of route) {
      revealAround(point.x, point.y);
      state.trail.push(point);
    }
    const pos = cellCenter(state.maze.exit.x, state.maze.exit.y);
    state.player.x = pos.x;
    state.player.y = pos.y;
    state.player.cellX = state.maze.exit.x;
    state.player.cellY = state.maze.exit.y;
    state.best = { time: 214, steps: 386, gems: 13 };
    state.screen = 'victory';
  }
  let painted = 0;
  const paint = () => {
    draw();
    painted += 1;
    if (painted < 2) requestAnimationFrame(paint);
    else window.__shotReady = true;
  };
  requestAnimationFrame(paint);
}

fitCanvas();
loadFloor(0);
if (shot) {
  stageShot(shot);
} else {
  announce('Emberdeep Maze. Press Enter to begin mapping three floors.');
  requestAnimationFrame(frame);
}
