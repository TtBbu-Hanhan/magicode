/**
 * MagiCode V0.9.5 — Infinite Rightward Map Generator + Ecology Accumulation
 *
 * Data model: `map` is COLUMN-MAJOR — map[x] is a fixed-height column of
 * cells (map[x][y]). Extending east = pushing new column arrays.
 *
 * Boundaries (spec §2.2 — 三方無形邊界鎖): west (x<0) and top/bottom
 * (y<0 / y>=GRID_HEIGHT) are always blocked with no rendered tile; east is
 * open and grows lazily. Enforced by coordinate checks in the store.
 *
 * Ecology accumulation (Phase5 handoff §1):
 *   - Newcomer zone (x < NEWCOMER_COLS): permanently 100% MANA_HERB, no
 *     obstacles — the student's safe rear when they cancel & re-chant.
 *   - Wilderness zone (x >= NEWCOMER_COLS): herb density decreases and the
 *     unlocked-obstacle set grows as phases advance. A column is generated
 *     with the phase that is current AT GENERATION TIME, and that phase is
 *     baked into the column forever (already-generated columns never change
 *     retroactively). Because the mage only walks east and the map only
 *     appends east, "further east ⇒ newer phase" holds naturally.
 *   - Deterministic per-cell pseudo-random (cellRandom) keeps a column's
 *     contents stable across re-reads.
 *
 * The periodic ambient obstacle refresh (spec §1.3) is realised as a
 * deterministic ~1/7 per-column chance of hosting one obstacle at a
 * pseudo-random Y, drawn from the phase's unlocked-obstacle list. The
 * FORCED first-obstacle events (spec §1.4, on the Y=15 path) are injected
 * separately by the store — not here.
 */
import type { SandboxConfig, GridCell, Phase } from '@/types/game';

// ─── Fixed vertical bounds (top/bottom invisible walls) ───
export const GRID_HEIGHT = 30;
export const PATH_Y = Math.floor(GRID_HEIGHT / 2); // 15 — the mage's east path

// Mage travel lane kept clear of AMBIENT obstacles (forced ones still spawn
// here). The mage starts on PATH_Y and only ever dodges downward, so the
// protected band leans below the path.
const LANE_MIN = PATH_Y - 2; // 13
const LANE_MAX = PATH_Y + 6; // 21

// ─── Ecology tuning ───
export const NEWCOMER_COLS = 10;   // x = 0..9: permanent 100% herb safe zone

// ─── Lazy generation tuning ───
const LOOKAHEAD = 10;  // start generating more once mage is this close to the edge
const GEN_BATCH = 10;  // how many extra columns to generate per extension

// ─── Phase → ecology parameters (spec §1.2) ───
interface Ecology {
  herbDensity: number;         // wilderness herb chance (rest = EMPTY)
  obstacles: GridCell[];       // unlocked ambient obstacle types
}

function ecologyFor(phase: Phase): Ecology {
  switch (phase) {
    // 密度 100→80→60→50%（阶段五触底）；障碍解锁随关卡顺延（§3）。
    case 'PHASE_1':
    case 'PHASE_2': return { herbDensity: 1.0, obstacles: [] };
    case 'PHASE_3': return { herbDensity: 0.8, obstacles: ['STONE'] };
    // ④ 纯采集关：不新增障碍，沿用石头；密度降到 60%。
    case 'PHASE_4': return { herbDensity: 0.6, obstacles: ['STONE'] };
    // ⑤ 起加入杂草；密度触底 50%。
    case 'PHASE_5': return { herbDensity: 0.5, obstacles: ['STONE', 'WEED'] };
    // ⑥ 起加入高塔。
    case 'PHASE_6': return { herbDensity: 0.5, obstacles: ['STONE', 'WEED', 'TOWER'] };
  }
}

/** Deterministic pseudo-random in [0,1) for a given cell — stable across re-reads. */
function cellRandom(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + 0.618) * 43758.5453;
  return s - Math.floor(s);
}

/** Deterministic pseudo-random in [0,1) for a whole column (obstacle roll). */
function colRandom(x: number, salt: number): number {
  const s = Math.sin(x * 57.31 + salt * 91.7 + 2.17) * 24634.6345;
  return s - Math.floor(s);
}

/**
 * Generate a single column at logical x, using the ecology of the phase that
 * is current at generation time. Newcomer columns ignore phase (always pure).
 */
export function generateColumn(x: number, phase: Phase): GridCell[] {
  const col: GridCell[] = new Array(GRID_HEIGHT);

  // Newcomer safe zone: pure herbs, no obstacles, never mind the phase.
  if (x < NEWCOMER_COLS) {
    for (let y = 0; y < GRID_HEIGHT; y++) col[y] = 'MANA_HERB';
    return col;
  }

  const eco = ecologyFor(phase);

  // Ambient obstacle roll: ~1/7 columns host one obstacle at a pseudo-random
  // Y, drawn from the unlocked list. We keep ambient obstacles OUT of the
  // mage's travel lane (LANE_MIN..LANE_MAX): the mage spawns on PATH_Y and its
  // fixed dodge maneuvers only ever step downward, so protecting that band
  // keeps the FORCED obstacles (injected by the store) the deterministic
  // teaching collisions, and prevents an ambient weed from unfairly melting
  // the mage mid-dodge. Ambient obstacles above/below the lane are scenery.
  let obstacleY = -1;
  let obstacleType: GridCell | null = null;
  if (eco.obstacles.length > 0 && colRandom(x, 1) < 1 / 7) {
    const y = Math.floor(colRandom(x, 2) * GRID_HEIGHT);
    if (y < LANE_MIN || y > LANE_MAX) {
      obstacleY = y;
      const pick = Math.floor(colRandom(x, 3) * eco.obstacles.length) % eco.obstacles.length;
      obstacleType = eco.obstacles[pick];
    }
  }

  for (let y = 0; y < GRID_HEIGHT; y++) {
    if (y === obstacleY && obstacleType) {
      col[y] = obstacleType;
    } else {
      col[y] = cellRandom(x, y) < eco.herbDensity ? 'MANA_HERB' : 'EMPTY';
    }
  }
  return col;
}

/** Initial load: newcomer zone + one lookahead batch (phase 1 ecology). */
export function createInitialColumns(): GridCell[][] {
  const total = NEWCOMER_COLS + GEN_BATCH;
  const cols: GridCell[][] = new Array(total);
  for (let x = 0; x < total; x++) cols[x] = generateColumn(x, 'PHASE_1');
  return cols;
}

/**
 * Ensure the map has columns loaded up to `mageX + LOOKAHEAD`, generating any
 * new ones with the CURRENT phase (so newly-revealed wilderness reflects the
 * accumulated ecology). Returns the same reference if no extension is needed.
 */
export function ensureColumnsUpTo(map: GridCell[][], mageX: number, phase: Phase): GridCell[][] {
  if (map.length - mageX > LOOKAHEAD) return map;
  const target = mageX + LOOKAHEAD + GEN_BATCH;
  if (target <= map.length) return map;
  const next = map.slice();
  for (let x = next.length; x < target; x++) next.push(generateColumn(x, phase));
  return next;
}

// ─── Mage spawn: near the west wall, inside the newcomer zone ───
export const SANDBOX: SandboxConfig = {
  map: {
    rows: GRID_HEIGHT,
    cols: NEWCOMER_COLS + GEN_BATCH,
    gridData: createInitialColumns(),
  },
  initialMageState: { x: 2, y: PATH_Y, facing: 'E' },
  defaultCode: '',
};

/** Fresh initial map (called on load / reset). */
export function cloneSandboxMap(): GridCell[][] {
  return createInitialColumns();
}
