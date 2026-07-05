/**
 * MagiCode V0.9.5 — Zustand Store + Async Tree-Walking Runtime
 *
 * The player program (AST from interpreter.ts) runs inside an implicit
 * infinite loop. Statements are walked recursively and each built-in action
 * is `await`ed:
 *   - move    → lerp to next cell (Canvas drives progress → signalMoveArrived),
 *               then forced 1000ms hold. Blocked by STONE/TOWER/boundary = bump.
 *               Stepping onto WEED = runtime meltdown.
 *   - collect → pick herb underfoot, hold 1000ms.
 *   - turnLeft/turnRight → rotate facing, short hold (visual feedback).
 *   - cast("fire") → burn a WEED directly ahead, short hold.
 *   - custom spell call → inline-expand its action sequence.
 *   - if/elif/else → evaluate mage.detect(dir) conditions, walk the branch.
 *
 * Cancelling ("取消吟唱") flips `cancelled`, clears the timeout, flushes the
 * pending resolver so the awaiting loop returns; the mage stays put.
 *
 * Five-phase progression + forced first-obstacle injections are driven by
 * onMoved() after each successful step.
 */
import { create } from 'zustand';
import { SANDBOX, cloneSandboxMap, ensureColumnsUpTo, GRID_HEIGHT } from '@/game/sandbox';
import { preflightCheck, capabilitiesFor, detectDirsUsed } from '@/game/interpreter';
import type {
  GameStateEnum,
  MageState,
  GridCell,
  Phase,
  RuntimeError,
  ActionKind,
  DetectDir,
  Direction,
  Statement,
  ActionStatement,
  ParsedProgram,
  Capabilities,
} from '@/types/game';

// ─── Timing ───
const HOLD_MS = 1000; // forced 1-second pause per grid cell
const TURN_MS = 350;  // brief turn feedback
const CAST_MS = 500;  // brief cast feedback

// ─── Progression tuning ───
const EAST_STEPS_FOR_STONE = 15; // §3: 向东割草满 15 格 → 强制首石 (P2→P3)
const HERBS_FOR_WEED = 50;       // §4 阶段四解锁条件: 采集量 ≥ 50 (P4→P5)
const FORCE_GAP = 2;             // inject the forced obstacle this many cells ahead

// ─── Module-level runtime control (outside React state) ───
let program: ParsedProgram | null = null;
let macros: Map<string, ActionStatement[]> = new Map();
let cancelled = false;
let activeTimeout: ReturnType<typeof setTimeout> | null = null;
let pendingResolve: (() => void) | null = null;
let moveArrivedResolve: (() => void) | null = null;
let awaitedThisRound = false;      // bug 1.1: did this loop iteration run an awaiting action?
let usesLeftAndRight = false;      // phase 4→5 unlock gate (code judges both sides)

function clearRuntimeRefs() {
  if (activeTimeout) { clearTimeout(activeTimeout); activeTimeout = null; }
  moveArrivedResolve = null;
  pendingResolve = null;
}

/** A cancellable timed hold. */
function hold(ms: number): Promise<void> {
  awaitedThisRound = true;
  return new Promise<void>((resolve) => {
    pendingResolve = resolve;
    activeTimeout = setTimeout(() => {
      activeTimeout = null;
      pendingResolve = null;
      resolve();
    }, ms);
  });
}

/** Wait until the Canvas reports the move animation reached the cell. */
function waitForArrival(): Promise<void> {
  awaitedThisRound = true;
  return new Promise<void>((resolve) => {
    pendingResolve = resolve;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      moveArrivedResolve = null;
      pendingResolve = null;
      resolve();
    };
    moveArrivedResolve = finish;
    // Self-heal: if the Canvas loop stalls and never signals arrival, force
    // the move through after a grace period so the mage never hangs forever.
    setTimeout(() => {
      if (settled || cancelled) return;
      console.error('[useGameStore] waitForArrival timed out (3s) — forcing move to complete.');
      finish();
    }, 3000);
  });
}

// ─── Directions ───
function dirDelta(facing: Direction): [number, number] {
  switch (facing) {
    case 'E': return [1, 0];
    case 'W': return [-1, 0];
    case 'S': return [0, 1];
    case 'N': return [0, -1];
  }
}
const LEFT_OF: Record<Direction, Direction> = { E: 'N', N: 'W', W: 'S', S: 'E' };
const RIGHT_OF: Record<Direction, Direction> = { E: 'S', S: 'W', W: 'N', N: 'E' };

/** Absolute direction for a relative detect ("front"/"left"/"right"). */
function resolveDetectDir(facing: Direction, dir: DetectDir): Direction {
  if (dir === 'front') return facing;
  if (dir === 'left') return LEFT_OF[facing];
  return RIGHT_OF[facing];
}

// ─── Three-sided invisible boundary + solid obstacles ───
function isBlocked(x: number, y: number, map: GridCell[][]): boolean {
  if (x < 0 || y < 0 || y >= GRID_HEIGHT) return true;
  const cell = map[x]?.[y];
  return cell === 'WALL' || cell === 'STONE' || cell === 'TOWER';
}

interface GameState {
  gameState: GameStateEnum;
  phase: Phase;
  mageState: MageState;
  map: GridCell[][];
  inventory: number;
  sourceCode: string;
  runtimeError: RuntimeError | null;
  currentLine: number | null;
  bumped: boolean;

  // Progression bookkeeping
  eastwardSteps: number;
  forcedStoneX: number;   // -1 until injected
  forcedWeedX: number;
  forcedTowerX: number;

  // Animation bridge
  progress: number;
  moveTarget: { x: number; y: number } | null;

  heroFading: boolean;

  // Actions
  startSandbox: () => void;
  beginHeroFade: () => void;
  goToHero: () => void;
  resetSandbox: () => void;
  setSourceCode: (code: string) => void;
  startChant: () => void;
  cancelChant: () => void;
  setProgress: (v: number) => void;
  signalMoveArrived: () => void;
  getCapabilities: () => Capabilities;
}

function freshMage(): MageState {
  return {
    x: SANDBOX.initialMageState.x,
    y: SANDBOX.initialMageState.y,
    facing: SANDBOX.initialMageState.facing,
    animState: 'idle',
  };
}

// A meltdown thrown from within an action → caught by runAsync → ERROR state.
class Meltdown {
  message: string;
  constructor(message: string) { this.message = message; }
}

export const useGameStore = create<GameState>((set, get) => {
  // ─── Tree-walking async executor ───
  async function runAsync() {
    try {
      while (!cancelled) {
        awaitedThisRound = false;
        for (const stmt of program!.main) {
          if (cancelled) return;
          await execStatement(stmt);
          if (cancelled) return;
        }
        // ─── Bug 1.1 safety valve ───
        // If a whole loop iteration ran zero awaiting actions (no move/
        // collect/turn/cast — e.g. an `if front==STONE` with no matching
        // branch and no else), the round would complete synchronously and
        // re-loop instantly → 100% CPU spin → the tab freezes and even
        // 【取消吟唱】can't be clicked. Force a minimal yield so the main
        // thread is always returned and cancel/melt stays responsive.
        if (!awaitedThisRound) {
          await new Promise<void>((r) => { pendingResolve = r; activeTimeout = setTimeout(() => { activeTimeout = null; pendingResolve = null; r(); }, 0); });
        }
        // End of main → implicit reset to top (infinite loop).
      }
    } catch (e) {
      if (cancelled) return;
      const message = e instanceof Meltdown ? e.message
        : (e instanceof Error ? e.message : '咒语在运行中出错了！');
      const line = get().currentLine ?? 1;
      clearRuntimeRefs();
      set({
        gameState: 'ERROR',
        runtimeError: { line, message, kind: 'runtime' },
        moveTarget: null,
        progress: 0,
        mageState: { ...get().mageState, animState: 'idle' },
      });
    }
  }

  async function execStatement(stmt: Statement): Promise<void> {
    if (cancelled) return;
    if (stmt.kind === 'action') {
      await execAction(stmt.action, stmt.arg, stmt.line);
      return;
    }
    if (stmt.kind === 'call') {
      const body = macros.get(stmt.spellName) ?? [];
      for (const a of body) {
        if (cancelled) return;
        await execAction(a.action, a.arg, stmt.line); // highlight the call line
        if (cancelled) return;
      }
      return;
    }
    // if-chain
    for (const branch of stmt.branches) {
      if (evalCondition(branch.condition)) {
        for (const s of branch.body) {
          if (cancelled) return;
          await execStatement(s);
          if (cancelled) return;
        }
        return;
      }
    }
    if (stmt.elseBody) {
      for (const s of stmt.elseBody) {
        if (cancelled) return;
        await execStatement(s);
        if (cancelled) return;
      }
    }
  }

  function evalCondition(cond: { detectDir: DetectDir; op: '==' | '!='; value: string }): boolean {
    const seen = detect(cond.detectDir);
    return cond.op === '==' ? seen === cond.value : seen !== cond.value;
  }

  /** Read the cell in a detect direction relative to facing. Boundary → 'WALL'. */
  function detect(dir: DetectDir): GridCell {
    const st = get();
    const ms = st.mageState;
    const d = resolveDetectDir(ms.facing, dir);
    const [dx, dy] = dirDelta(d);
    const tx = ms.x + dx;
    const ty = ms.y + dy;
    if (tx < 0 || ty < 0 || ty >= GRID_HEIGHT) return 'WALL';
    const extended = ensureColumnsUpTo(st.map, tx, st.phase);
    if (extended !== st.map) set({ map: extended });
    return (get().map[tx]?.[ty] ?? 'EMPTY') as GridCell;
  }

  async function execAction(action: ActionKind, arg: string | undefined, line: number): Promise<void> {
    set({ currentLine: line });
    switch (action) {
      case 'collect': return doCollect(arg as DetectDir | undefined);
      case 'move': return doMove();
      case 'turnLeft': return doTurn('L');
      case 'turnRight': return doTurn('R');
      case 'cast': return doCast(arg);
    }
  }

  /**
   * Collect a herb. dir undefined = underfoot; "left"/"right" = the adjacent
   * cell relative to facing (方案B — the mage does NOT move or turn, killing
   * the drift dead-loop of bug 1.4). Only the underfoot collect is quick to
   * avoid double-slowing the wide-net sweep; a directional collect also holds
   * so the harvest is visible.
   */
  async function doCollect(dir?: DetectDir): Promise<void> {
    const st = get();
    const ms = st.mageState;
    let tx = ms.x, ty = ms.y;
    if (dir) {
      const d = resolveDetectDir(ms.facing, dir);
      const [dx, dy] = dirDelta(d);
      tx = ms.x + dx; ty = ms.y + dy;
    }
    if (tx >= 0 && ty >= 0 && ty < GRID_HEIGHT && st.map[tx]?.[ty] === 'MANA_HERB') {
      const newMap = st.map.map((col) => [...col]);
      newMap[tx][ty] = 'EMPTY';
      const newInv = st.inventory + 1;
      const unlock = st.phase === 'PHASE_1' && newInv >= 1;
      set({
        map: newMap,
        inventory: newInv,
        phase: unlock ? 'PHASE_2' : st.phase,
        mageState: { ...st.mageState, animState: 'collecting' },
        bumped: false,
      });
    } else {
      set({ mageState: { ...st.mageState, animState: 'collecting' } });
    }
    await hold(HOLD_MS);
    if (cancelled) return;
    set({ mageState: { ...get().mageState, animState: 'idle' } });
  }

  async function doTurn(which: 'L' | 'R'): Promise<void> {
    const st = get();
    const facing = which === 'L' ? LEFT_OF[st.mageState.facing] : RIGHT_OF[st.mageState.facing];
    set({ mageState: { ...st.mageState, facing, animState: 'turning' }, bumped: false });
    await hold(TURN_MS);
    if (cancelled) return;
    set({ mageState: { ...get().mageState, animState: 'idle' } });
  }

  async function doCast(arg: string | undefined): Promise<void> {
    const st = get();
    const ms = st.mageState;
    set({ mageState: { ...ms, animState: 'casting' }, bumped: false });
    if (arg === 'fire') {
      const [dx, dy] = dirDelta(ms.facing);
      const tx = ms.x + dx;
      const ty = ms.y + dy;
      if (ty >= 0 && ty < GRID_HEIGHT && tx >= 0 && st.map[tx]?.[ty] === 'WEED') {
        const newMap = st.map.map((col) => [...col]);
        newMap[tx][ty] = 'EMPTY';
        set({ map: newMap });
      }
    }
    await hold(CAST_MS);
    if (cancelled) return;
    set({ mageState: { ...get().mageState, animState: 'idle' } });
  }

  async function doMove(): Promise<void> {
    const st = get();
    const ms = st.mageState;
    const [dx, dy] = dirDelta(ms.facing);
    const nx = ms.x + dx;
    const ny = ms.y + dy;

    let map = st.map;
    const extended = ensureColumnsUpTo(map, nx, st.phase);
    if (extended !== map) { map = extended; set({ map }); }

    // A WEED directly ahead melts the chant — but the mage stops BEFORE it
    // (does not step on), so after re-chanting with the burn spell the weed
    // is right in front and can be detected + cast("fire")'d away.
    if (map[nx]?.[ny] === 'WEED') {
      set({ mageState: { ...ms, animState: 'bump' }, progress: 0, moveTarget: null });
      throw new Meltdown('哎呀！前方长着带刺的杂草，硬闯会被扎得咒语熔断！先用 mage.cast("fire") 把它烧掉，再走过去吧～');
    }

    if (isBlocked(nx, ny, map)) {
      set({ mageState: { ...ms, animState: 'bump' }, bumped: true, progress: 0, moveTarget: null });
      await hold(HOLD_MS);
      if (cancelled) return;
      set({ mageState: { ...get().mageState, animState: 'idle' } });
      return;
    }

    set({ moveTarget: { x: nx, y: ny }, progress: 0, mageState: { ...ms, animState: 'moving' }, bumped: false });
    await waitForArrival();
    if (cancelled) return;

    set({
      mageState: { ...get().mageState, x: nx, y: ny, animState: 'idle' },
      moveTarget: null,
      progress: 0,
    });

    onMoved();
    await hold(HOLD_MS);
  }

  /** Drive phase transitions + forced obstacle injections after a step. */
  function onMoved() {
    const st = get();
    const { x, y } = st.mageState;

    if (st.phase === 'PHASE_2') {
      const steps = st.eastwardSteps + 1;
      if (steps >= EAST_STEPS_FOR_STONE) {
        const tx = x + FORCE_GAP;
        const map2 = ensureColumnsUpTo(st.map, tx, 'PHASE_3').map((col) => [...col]);
        map2[tx][y] = 'STONE';
        set({ phase: 'PHASE_3', map: map2, eastwardSteps: steps, forcedStoneX: tx });
      } else {
        set({ eastwardSteps: steps });
      }
      return;
    }

    // ③ → ④ 扩大采集：绕过首块石头即解锁（纯采集关，不注入障碍）。
    if (st.phase === 'PHASE_3' && st.forcedStoneX >= 0 && x > st.forcedStoneX) {
      set({ phase: 'PHASE_4' });
      return;
    }

    // ④ → ⑤ 烈焰除障：采集量达标 + 代码已判断左右两侧 → 前方注入首株杂草。
    if (st.phase === 'PHASE_4' && st.inventory >= HERBS_FOR_WEED && usesLeftAndRight) {
      const tx = x + FORCE_GAP;
      const map2 = ensureColumnsUpTo(st.map, tx, 'PHASE_5').map((col) => [...col]);
      map2[tx][y] = 'WEED';
      set({ phase: 'PHASE_5', map: map2, forcedWeedX: tx });
      return;
    }

    // ⑤ → ⑥ 编织咒语：烧掉并越过首株杂草 → 前方注入首座高塔。
    if (st.phase === 'PHASE_5' && st.forcedWeedX >= 0 && x > st.forcedWeedX) {
      const tx = x + FORCE_GAP;
      const map2 = ensureColumnsUpTo(st.map, tx, 'PHASE_6').map((col) => [...col]);
      map2[tx][y] = 'TOWER';
      set({ phase: 'PHASE_6', map: map2, forcedTowerX: tx });
      return;
    }
  }

  function baseState() {
    return {
      phase: 'PHASE_1' as Phase,
      mageState: freshMage(),
      map: cloneSandboxMap(),
      inventory: 0,
      runtimeError: null,
      currentLine: null,
      bumped: false,
      eastwardSteps: 0,
      forcedStoneX: -1,
      forcedWeedX: -1,
      forcedTowerX: -1,
      progress: 0,
      moveTarget: null,
    };
  }

  return {
    gameState: 'HERO',
    sourceCode: SANDBOX.defaultCode,
    heroFading: false,
    ...baseState(),

    beginHeroFade: () => set({ heroFading: true }),

    startSandbox: () => {
      cancelled = true; clearRuntimeRefs(); cancelled = false;
      set({ gameState: 'EDITING', sourceCode: SANDBOX.defaultCode, heroFading: false, ...baseState() });
    },

    goToHero: () => {
      cancelled = true; clearRuntimeRefs();
      set({ gameState: 'HERO', heroFading: false, runtimeError: null });
    },

    resetSandbox: () => {
      cancelled = true; clearRuntimeRefs(); cancelled = false;
      set({ gameState: 'EDITING', ...baseState() });
    },

    setSourceCode: (code: string) => {
      const st = get();
      if (st.gameState === 'ERROR') {
        set({ sourceCode: code, gameState: 'EDITING', runtimeError: null, currentLine: null });
      } else {
        set({ sourceCode: code });
      }
    },

    startChant: () => {
      const st = get();
      if (st.gameState === 'RUNNING') return;

      const result = preflightCheck(st.sourceCode, st.phase);
      if (!result.ok) {
        set({ gameState: 'ERROR', runtimeError: result.error, currentLine: result.error.line });
        return;
      }

      program = result.program;
      macros = new Map(program.definitions.map((d) => [d.name, d.body]));
      const dirs = detectDirsUsed(program);
      usesLeftAndRight = dirs.has('left') && dirs.has('right');
      cancelled = false;
      clearRuntimeRefs();
      set({ gameState: 'RUNNING', runtimeError: null, currentLine: null, bumped: false, progress: 0, moveTarget: null });
      void runAsync();
    },

    cancelChant: () => {
      const st = get();
      if (st.gameState !== 'RUNNING') return;
      cancelled = true;
      if (activeTimeout) { clearTimeout(activeTimeout); activeTimeout = null; }
      moveArrivedResolve = null;
      const flush = pendingResolve;
      pendingResolve = null;
      if (flush) flush();
      set({
        gameState: 'EDITING',
        currentLine: null,
        progress: 0,
        moveTarget: null,
        mageState: { ...get().mageState, animState: 'idle' },
      });
    },

    setProgress: (v: number) => set({ progress: v }),
    signalMoveArrived: () => { if (moveArrivedResolve) moveArrivedResolve(); },
    getCapabilities: () => capabilitiesFor(get().phase),
  };
});

