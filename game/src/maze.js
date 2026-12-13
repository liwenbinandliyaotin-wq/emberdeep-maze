// Emberdeep Maze — maze generation and pathfinding.
//
// A maze is a grid of cells. Each cell stores which of its four walls are
// still standing; generation carves passages with an iterative recursive
// backtracker, then "braids" the result by knocking down a few extra walls
// so the finished maze has loops and more than one way around a wisp.
// Everything is driven by a seeded generator, so ?seed=N always builds the
// same three floors and the screenshot staging can rely on them.

export const NORTH = 0;
export const EAST = 1;
export const SOUTH = 2;
export const WEST = 3;

export const DIRS = [
  { dx: 0, dy: -1, opposite: SOUTH },
  { dx: 1, dy: 0, opposite: WEST },
  { dx: 0, dy: 1, opposite: NORTH },
  { dx: -1, dy: 0, opposite: EAST },
];

/** Small fast seeded generator (mulberry32). Returns floats in [0, 1). */
export function createRandom(seed) {
  let state = seed >>> 0 || 1;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(list, random) {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/**
 * Build one floor.
 * options: { cols, rows, braid } where braid is the fraction of dead ends
 * that get an extra opening. Returns cells plus the interesting places:
 * start (top-left), exit (farthest reachable cell from start), the key
 * (a dead end far from both), gems and wisp patrol anchors.
 */
export function generateMaze(cols, rows, random, braid = 0.35) {
  const cells = [];
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      cells.push({ x, y, walls: [true, true, true, true], visited: false });
    }
  }
  const at = (x, y) => (x < 0 || y < 0 || x >= cols || y >= rows ? null : cells[y * cols + x]);

  // Iterative backtracker: walk, carve into unvisited neighbours, backtrack
  // when boxed in. Produces a perfect maze (exactly one route anywhere).
  const stack = [at(0, 0)];
  stack[0].visited = true;
  while (stack.length > 0) {
    const current = stack[stack.length - 1];
    const options = [];
    for (let dir = 0; dir < 4; dir += 1) {
      const next = at(current.x + DIRS[dir].dx, current.y + DIRS[dir].dy);
      if (next && !next.visited) options.push({ dir, next });
    }
    if (options.length === 0) {
      stack.pop();
      continue;
    }
    const { dir, next } = options[Math.floor(random() * options.length)];
    current.walls[dir] = false;
    next.walls[DIRS[dir].opposite] = false;
    next.visited = true;
    stack.push(next);
  }

  // Braid: open a second wall on some dead ends. Loops make chases fair —
  // a wisp coming down a corridor no longer guarantees a capture.
  for (const cell of cells) {
    const standing = [0, 1, 2, 3].filter((dir) => cell.walls[dir]);
    if (standing.length !== 3 || random() > braid) continue;
    const candidates = standing.filter((dir) => at(cell.x + DIRS[dir].dx, cell.y + DIRS[dir].dy));
    if (candidates.length === 0) continue;
    const dir = candidates[Math.floor(random() * candidates.length)];
    const neighbour = at(cell.x + DIRS[dir].dx, cell.y + DIRS[dir].dy);
    cell.walls[dir] = false;
    neighbour.walls[DIRS[dir].opposite] = false;
  }

  const start = { x: 0, y: 0 };
  const fromStart = distances(cells, cols, rows, start);

  // The exit is the cell that takes the longest walk to reach, so a floor
  // always asks for a real journey rather than a short hop.
  let exit = start;
  let exitDistance = -1;
  for (const cell of cells) {
    const d = fromStart[cell.y * cols + cell.x];
    if (d > exitDistance) {
      exitDistance = d;
      exit = { x: cell.x, y: cell.y };
    }
  }
  const fromExit = distances(cells, cols, rows, exit);

  // The brass key hides in a dead end that is far from the start and not
  // next to the exit, so the player must detour before the gate will open.
  const deadEnds = cells.filter((cell) => cell.walls.filter(Boolean).length === 3);
  let key = null;
  let keyScore = -1;
  for (const cell of deadEnds) {
    if ((cell.x === start.x && cell.y === start.y) || (cell.x === exit.x && cell.y === exit.y)) continue;
    const score = fromStart[cell.y * cols + cell.x] + Math.min(fromExit[cell.y * cols + cell.x], 12);
    if (score > keyScore) {
      keyScore = score;
      key = { x: cell.x, y: cell.y };
    }
  }
  if (!key) key = { x: cols - 1, y: 0 };

  // Gems reward exploring side passages: pick spread-out cells that are
  // neither start, exit nor key, preferring ones off the shortest route.
  const onRoute = new Set(shortestPath(cells, cols, rows, start, exit).map((p) => `${p.x},${p.y}`));
  const gemPool = shuffle(
    cells.filter(
      (cell) =>
        !(cell.x === start.x && cell.y === start.y) &&
        !(cell.x === exit.x && cell.y === exit.y) &&
        !(cell.x === key.x && cell.y === key.y),
    ),
    random,
  );
  gemPool.sort((a, b) => {
    const aOff = onRoute.has(`${a.x},${a.y}`) ? 0 : 1;
    const bOff = onRoute.has(`${b.x},${b.y}`) ? 0 : 1;
    return bOff - aOff;
  });
  const gems = [];
  for (const cell of gemPool) {
    if (gems.length >= 6) break;
    // Keep gems spread out and away from the entrance, so collecting them
    // means charting genuinely different corners of the floor.
    if (fromStart[cell.y * cols + cell.x] < 5) continue;
    if (gems.some((gem) => Math.abs(gem.x - cell.x) + Math.abs(gem.y - cell.y) < 4)) continue;
    gems.push({ x: cell.x, y: cell.y, taken: false });
  }

  return { cols, rows, cells, start, exit, key, gems, solutionLength: exitDistance };
}

/** Breadth-first distances from one cell, following open passages. */
export function distances(cells, cols, rows, from) {
  const dist = new Array(cols * rows).fill(-1);
  const queue = [from];
  dist[from.y * cols + from.x] = 0;
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    const cell = cells[current.y * cols + current.x];
    for (let dir = 0; dir < 4; dir += 1) {
      if (cell.walls[dir]) continue;
      const nx = current.x + DIRS[dir].dx;
      const ny = current.y + DIRS[dir].dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      if (dist[ny * cols + nx] !== -1) continue;
      dist[ny * cols + nx] = dist[current.y * cols + current.x] + 1;
      queue.push({ x: nx, y: ny });
    }
  }
  return dist;
}

/** Shortest cell path between two cells, inclusive of both ends. */
export function shortestPath(cells, cols, rows, from, to) {
  if (from.x === to.x && from.y === to.y) return [{ x: from.x, y: from.y }];
  const parent = new Map();
  const seen = new Set([`${from.x},${from.y}`]);
  const queue = [from];
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    const cell = cells[current.y * cols + current.x];
    for (let dir = 0; dir < 4; dir += 1) {
      if (cell.walls[dir]) continue;
      const nx = current.x + DIRS[dir].dx;
      const ny = current.y + DIRS[dir].dy;
      const id = `${nx},${ny}`;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || seen.has(id)) continue;
      seen.add(id);
      parent.set(id, current);
      if (nx === to.x && ny === to.y) {
        const path = [{ x: nx, y: ny }];
        let cursor = current;
        while (cursor) {
          path.unshift({ x: cursor.x, y: cursor.y });
          cursor = parent.get(`${cursor.x},${cursor.y}`);
        }
        return path;
      }
      queue.push({ x: nx, y: ny });
    }
  }
  return [];
}

/** Can a body at pixel position (px, py) with radius r stand here? */
export function collides(maze, px, py, radius, cellSize) {
  const minCellX = Math.floor((px - radius) / cellSize);
  const maxCellX = Math.floor((px + radius) / cellSize);
  const minCellY = Math.floor((py - radius) / cellSize);
  const maxCellY = Math.floor((py + radius) / cellSize);
  for (let cy = minCellY; cy <= maxCellY; cy += 1) {
    for (let cx = minCellX; cx <= maxCellX; cx += 1) {
      if (cx < 0 || cy < 0 || cx >= maze.cols || cy >= maze.rows) return true;
      const cell = maze.cells[cy * maze.cols + cx];
      const left = cx * cellSize;
      const top = cy * cellSize;
      const right = left + cellSize;
      const bottom = top + cellSize;
      // A wall is a segment along the cell edge; the body collides when it
      // comes within radius of that segment.
      if (cell.walls[NORTH] && segmentDistance(px, py, left, top, right, top) < radius) return true;
      if (cell.walls[SOUTH] && segmentDistance(px, py, left, bottom, right, bottom) < radius) return true;
      if (cell.walls[WEST] && segmentDistance(px, py, left, top, left, bottom) < radius) return true;
      if (cell.walls[EAST] && segmentDistance(px, py, right, top, right, bottom) < radius) return true;
    }
  }
  return false;
}

function segmentDistance(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSq = dx * dx + dy * dy;
  let t = lengthSq === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / lengthSq;
  t = Math.max(0, Math.min(1, t));
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  return Math.hypot(px - cx, py - cy);
}
