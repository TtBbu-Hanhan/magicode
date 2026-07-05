/**
 * MagiCode V0.9.5 — Core Type Definitions
 *
 * Full-screen infinite sandbox, camera-following, async-runtime, FIVE-phase
 * progression (atomic-collect → linear-move → if/detect dodge → elif/cast
 * wide-collect → defineSpell weaving).
 *
 * The player program is parsed into a small AST (defineSpell macro table +
 * a main statement list). Custom spells are inline macro expansions — NOT
 * real function calls (no call stack / scope / params / recursion). See
 * interpreter.ts for the hard constraints.
 */

// ─── Grid Cell Types ───
export type GridCell =
  | 'EMPTY'        // 已采集的空地
  | 'MANA_HERB'    // 魔力草药（可采集）
  | 'WALL'         // 结界墙（当前未使用真实瓦片，边界用坐标判定）
  | 'STONE'        // 石头障碍（阶段三，需 if+detect 绕行，3 步 dodge）
  | 'WEED'         // 带刺杂草（阶段四，踩中熔断，需 cast("fire") 烧除）
  | 'TOWER';       // 高塔障碍（阶段五，4 步 dodgeTall 绕行）

// ─── Direction ───
export type Direction = 'N' | 'S' | 'E' | 'W';

// ─── Mage State ───
export interface MageState {
  x: number;
  y: number;
  facing: Direction;
  animState: 'idle' | 'moving' | 'collecting' | 'casting' | 'turning' | 'bump';
}

// ─── Game State ───
// HERO    → 开头界面（点击开始游戏后 fade-out）
// EDITING → 全屏沙盒，编写咒语（魔法书可拖拽缩放）
// RUNNING → 异步运行时执行中（代码窗半透明穿透）
// ERROR   → 静态/运行时异常熔断（错误行红光）
export type GameStateEnum = 'HERO' | 'EDITING' | 'RUNNING' | 'ERROR';

// ─── Six-Phase Progression ───
// ① 原子初采 ② 线性前进 ③ 绕过高墙(if/else) ④ 扩大采集(elif+邻格)
// ⑤ 烈焰除障(cast/WEED) ⑥ 编织咒语(defineSpell/TOWER)
export type Phase = 'PHASE_1' | 'PHASE_2' | 'PHASE_3' | 'PHASE_4' | 'PHASE_5' | 'PHASE_6';

// ─── Built-in action verbs (mage.xxx()) ───
export type ActionKind = 'move' | 'collect' | 'turnLeft' | 'turnRight' | 'cast';

// ─── Detect directions (relative to mage facing) ───
export type DetectDir = 'front' | 'left' | 'right';

// ─── Runtime / Static Error ───
export interface RuntimeError {
  line: number;       // 1-based 出错行号
  message: string;    // 顶部任务栏错误引导文案
  kind: 'static' | 'runtime';
}

// ═══════════════════════════════════════════
// AST
// ═══════════════════════════════════════════

/** A single built-in action, e.g. mage.move() / mage.cast("fire") /
 *  mage.collect("left"). `arg` carries "fire" for cast and "left"/"right"
 *  for a directional collect (undefined collect = underfoot). */
export interface ActionStatement {
  kind: 'action';
  action: ActionKind;
  arg?: string;
  line: number;
}

/** A call to a player-defined spell, e.g. mage.dodge(). Inline-expanded. */
export interface CustomCallStatement {
  kind: 'call';
  spellName: string;  // "dodge" / "dodgeTall"
  line: number;
}

/** A detect comparison: mage.detect("front") == "STONE". */
export interface Condition {
  detectDir: DetectDir;
  op: '==' | '!=';
  value: string;      // "STONE" / "TOWER" / "EMPTY" / "MANA_HERB" / "WALL" ...
}

/** if / elif* / else? — a chain of guarded blocks plus an optional else. */
export interface IfStatement {
  kind: 'if';
  branches: { condition: Condition; body: Statement[] }[];
  elseBody: Statement[] | null;
  line: number;
}

export type Statement = ActionStatement | CustomCallStatement | IfStatement;

/** A defineSpell macro. Body may ONLY hold built-in sequential actions. */
export interface SpellDefinition {
  name: string;
  body: ActionStatement[];
  line: number;
}

/** Full parsed program: macro table + main loop body. */
export interface ParsedProgram {
  definitions: SpellDefinition[];
  main: Statement[];
}

// ─── Phase Capabilities (feature gating for the parser) ───
export interface Capabilities {
  actions: ActionKind[];      // allowed built-in verbs
  detectDirs: DetectDir[];    // allowed detect directions (empty = no detect)
  collectDirs: DetectDir[];   // allowed directional collect args ([] = underfoot only)
  allowIf: boolean;
  allowElif: boolean;
  allowElse: boolean;
  allowDefineSpell: boolean;
  maxSpells: number;          // custom-spell count cap
}

// ─── Pre-Flight Static Check Result ───
export type PreflightResult =
  | { ok: true; program: ParsedProgram }
  | { ok: false; error: RuntimeError };

// ─── Map Structure ───
export interface MapConfig {
  rows: number;
  cols: number;
  gridData: GridCell[][];
}

// ─── Sandbox Configuration ───
export interface SandboxConfig {
  map: MapConfig;
  initialMageState: Omit<MageState, 'animState'>;
  defaultCode: string;
}
