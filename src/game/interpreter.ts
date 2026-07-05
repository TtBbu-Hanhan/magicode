/**
 * MagiCode V0.9.5 — Spell Interpreter (Pre-Flight Parser + Static Checker)
 *
 * Stage 1 of the two-stage error pipeline. Parses the player program into an
 * AST BEFORE the async runtime starts, and validates every construct against
 * the current phase's capabilities. The first violation aborts with a
 * teaching-oriented static error.
 *
 * Grammar (Python-ish, 4-space indentation):
 *   program    := definition* statement*
 *   definition := 'defineSpell("NAME"):' NEWLINE INDENT action+ DEDENT
 *   statement  := action | call | ifstmt
 *   ifstmt     := 'if' cond ':' block ('elif' cond ':' block)* ('else:' block)?
 *   cond       := 'mage.detect("DIR")' ('=='|'!=') '"VALUE"'
 *   action     := 'mage.move()' | 'mage.collect()' | 'mage.turnLeft()'
 *               | 'mage.turnRight()' | 'mage.cast("fire")'
 *   call       := 'mage.NAME()'   (NAME must be a defineSpell'd macro)
 *
 * HARD RED LINES (Phase5 handoff §2.3): custom spells are inline macro
 * expansions — no params, no return, no recursion, no calling another custom
 * spell, no nested `if` inside a definition. Definitions must all be at the
 * very top. Enforced here at parse time.
 */
import type {
  ActionKind,
  ActionStatement,
  Capabilities,
  Condition,
  CustomCallStatement,
  DetectDir,
  IfStatement,
  ParsedProgram,
  Phase,
  PreflightResult,
  RuntimeError,
  SpellDefinition,
  Statement,
} from '@/types/game';

// ─── Phase → capabilities (six-phase ladder, one new concept per level) ───
export function capabilitiesFor(phase: Phase): Capabilities {
  switch (phase) {
    // ① 原子初采：仅 collect
    case 'PHASE_1':
      return { actions: ['collect'], detectDirs: [], collectDirs: [], allowIf: false, allowElif: false, allowElse: false, allowDefineSpell: false, maxSpells: 0 };
    // ② 线性前进：+ move
    case 'PHASE_2':
      return { actions: ['collect', 'move'], detectDirs: [], collectDirs: [], allowIf: false, allowElif: false, allowElse: false, allowDefineSpell: false, maxSpells: 0 };
    // ③ 绕过高墙：单层 if/else + detect("front") + 转向（无 elif）
    case 'PHASE_3':
      return { actions: ['collect', 'move', 'turnLeft', 'turnRight'], detectDirs: ['front'], collectDirs: [], allowIf: true, allowElif: false, allowElse: true, allowDefineSpell: false, maxSpells: 0 };
    // ④ 扩大采集：+ elif + detect/collect 左右（纯采集，无 cast）
    case 'PHASE_4':
      return { actions: ['collect', 'move', 'turnLeft', 'turnRight'], detectDirs: ['front', 'left', 'right'], collectDirs: ['left', 'right'], allowIf: true, allowElif: true, allowElse: true, allowDefineSpell: false, maxSpells: 0 };
    // ⑤ 烈焰除障：+ cast("fire")
    case 'PHASE_5':
      return { actions: ['collect', 'move', 'turnLeft', 'turnRight', 'cast'], detectDirs: ['front', 'left', 'right'], collectDirs: ['left', 'right'], allowIf: true, allowElif: true, allowElse: true, allowDefineSpell: false, maxSpells: 0 };
    // ⑥ 编织咒语：+ defineSpell
    case 'PHASE_6':
      return { actions: ['collect', 'move', 'turnLeft', 'turnRight', 'cast'], detectDirs: ['front', 'left', 'right'], collectDirs: ['left', 'right'], allowIf: true, allowElif: true, allowElse: true, allowDefineSpell: true, maxSpells: 3 };
  }
}

// ─── Action patterns (collect handled separately for its optional dir arg) ───
const ACTION_RE: { re: RegExp; action: ActionKind; arg?: string }[] = [
  { re: /^mage\.move\(\)$/, action: 'move' },
  { re: /^mage\.turnLeft\(\)$/, action: 'turnLeft' },
  { re: /^mage\.turnRight\(\)$/, action: 'turnRight' },
  { re: /^mage\.cast\(["']fire["']\)$/, action: 'cast', arg: 'fire' },
];

// collect() = underfoot; collect("left"/"right") = adjacent cell (方案B).
const COLLECT_RE = /^mage\.collect\(\s*(?:["'](left|right)["'])?\s*\)$/;
// A standalone detect call (not in an if/elif condition) — bug 1.2.
const STANDALONE_DETECT_RE = /^mage\.detect\(/;

const DEFINE_RE = /^defineSpell\(["']([a-zA-Z][a-zA-Z0-9]*)["']\)\s*:$/;
const CUSTOM_CALL_RE = /^mage\.([a-zA-Z][a-zA-Z0-9]*)\(\)$/;
const IF_RE = /^if\s+(.+?)\s*:$/;
const ELIF_RE = /^elif\s+(.+?)\s*:$/;
const ELSE_RE = /^else\s*:$/;
const COND_RE = /^mage\.detect\(["'](front|left|right|under|back)["']\)\s*(==|!=)\s*["']([A-Za-z_]+)["']$/;

const ACTION_VERBS: ActionKind[] = ['move', 'collect', 'turnLeft', 'turnRight', 'cast'];

// ─── Tokenized line ───
interface Line {
  n: number;      // 1-based line number
  indent: number; // leading spaces (tab = 4)
  text: string;   // trimmed
}

function tokenize(source: string): Line[] {
  const raw = source.split('\n');
  const out: Line[] = [];
  for (let i = 0; i < raw.length; i++) {
    const line = raw[i];
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    let indent = 0;
    for (const ch of line) {
      if (ch === ' ') indent++;
      else if (ch === '\t') indent += 4;
      else break;
    }
    out.push({ n: i + 1, indent, text: trimmed });
  }
  return out;
}

function err(line: number, message: string): RuntimeError {
  return { line, message, kind: 'static' };
}

// A thrown static error, caught by preflightCheck.
class ParseError {
  error: RuntimeError;
  constructor(error: RuntimeError) { this.error = error; }
}
function fail(line: number, message: string): never {
  throw new ParseError(err(line, message));
}

interface Cursor { lines: Line[]; pos: number; }

function peek(c: Cursor): Line | null {
  return c.pos < c.lines.length ? c.lines[c.pos] : null;
}

function parseAction(line: Line, caps: Capabilities): ActionStatement {
  // collect() / collect("left") / collect("right")
  const cm = line.text.match(COLLECT_RE);
  if (cm) {
    if (!caps.actions.includes('collect')) {
      fail(line.n, `咒语 ${line.text} 在当前阶段还没解锁哦～先跟着上方的提示一步步来吧！`);
    }
    const dir = cm[1] as DetectDir | undefined;
    if (dir && !caps.collectDirs.includes(dir)) {
      fail(line.n, `伸手采邻格 mage.collect("${dir}") 现在还没解锁哦～到阶段四才能张开双臂采集两侧。`);
    }
    return { kind: 'action', action: 'collect', arg: dir, line: line.n };
  }

  for (const m of ACTION_RE) {
    if (m.re.test(line.text)) {
      if (!caps.actions.includes(m.action)) {
        fail(line.n, `咒语 ${line.text} 在当前阶段还没解锁哦～先跟着上方的提示一步步来吧！`);
      }
      return { kind: 'action', action: m.action, arg: m.arg, line: line.n };
    }
  }

  // Bug 1.2: standalone detect is a legal word but not an action — teach, don't scold.
  if (STANDALONE_DETECT_RE.test(line.text)) {
    fail(line.n, 'detect() 只是让法师「看一看」，它自己不会做动作哦，要和 if 一起用～比如 if mage.detect("front") == "STONE":');
  }

  // Missing parens on a known verb?
  if (/^mage\.(move|collect|turnLeft|turnRight)\s*\(?\s*$/.test(line.text) ||
      /^mage\.cast\s*\(?$/.test(line.text)) {
    fail(line.n, `第 ${line.n} 行的魔法符文不完整。是不是漏掉了闭合的括号 “()” ？`);
  }
  return null as unknown as ActionStatement; // signal "not an action"
}

function parseCondition(raw: string, line: number, caps: Capabilities): Condition {
  const m = raw.match(COND_RE);
  if (!m) {
    fail(line, `第 ${line} 行的判断咒语看不懂哦。正确写法像这样： if mage.detect("front") == "STONE":`);
  }
  const dir = m[1] as DetectDir | 'under' | 'back';
  const op = m[2] as '==' | '!=';
  const value = m[3];
  if (dir === 'under' || dir === 'back' || !caps.detectDirs.includes(dir)) {
    fail(line, `感知方向 "${dir}" 现在还用不了哦～试试 ${caps.detectDirs.map((d) => `"${d}"`).join(' / ') || '（本阶段还不能感知）'}。`);
  }
  return { detectDir: dir, op, value };
}

/** Parse a block: all statements strictly more-indented than parentIndent,
 *  sharing one child-indent level. Used for if/elif/else and defineSpell bodies. */
function parseBlock(c: Cursor, parentIndent: number, caps: Capabilities, defined: Set<string>): Statement[] {
  const stmts: Statement[] = [];
  let childIndent = -1;
  while (true) {
    const line = peek(c);
    if (!line || line.indent <= parentIndent) break;
    if (childIndent === -1) childIndent = line.indent;
    if (line.indent !== childIndent) {
      if (line.indent > childIndent) fail(line.n, `第 ${line.n} 行缩进对不齐，检查一下前面的空格数量哦～`);
      break; // dedent to an ancestor sibling level
    }
    stmts.push(parseStatement(c, caps, defined));
  }
  if (childIndent === -1) {
    const at = peek(c);
    fail(at ? at.n : 1, '这里少了一段缩进的咒语哦～记得在冒号 “:” 的下一行往右缩进 4 个空格。');
  }
  return stmts;
}

/** Parse one statement at the cursor (action / custom call / if-chain). */
function parseStatement(c: Cursor, caps: Capabilities, defined: Set<string>): Statement {
  const line = peek(c)!;
  const ownIndent = line.indent;

  // if-chain
  const ifm = line.text.match(IF_RE);
  if (ifm) {
    if (!caps.allowIf) fail(line.n, '“if” 感知魔咒还没解锁哦～先完成前面的阶段吧！');
    c.pos++;
    const branches: IfStatement['branches'] = [];
    branches.push({ condition: parseCondition(ifm[1], line.n, caps), body: parseBlock(c, ownIndent, caps, defined) });

    // elif*
    while (true) {
      const nxt = peek(c);
      if (!nxt || nxt.indent !== ownIndent) break;
      const elm = nxt.text.match(ELIF_RE);
      if (!elm) break;
      if (!caps.allowElif) fail(nxt.n, '“elif” 还没解锁哦～这个阶段先用单个 if 试试。');
      c.pos++;
      branches.push({ condition: parseCondition(elm[1], nxt.n, caps), body: parseBlock(c, ownIndent, caps, defined) });
    }

    // else?
    let elseBody: Statement[] | null = null;
    const nxt = peek(c);
    if (nxt && nxt.indent === ownIndent && ELSE_RE.test(nxt.text)) {
      if (!caps.allowElse) fail(nxt.n, '“else” 还没解锁哦～这个阶段先用单个 if 试试。');
      c.pos++;
      elseBody = parseBlock(c, ownIndent, caps, defined);
    }
    return { kind: 'if', branches, elseBody, line: line.n };
  }

  if (ELIF_RE.test(line.text)) fail(line.n, `第 ${line.n} 行的 elif 前面找不到对应的 if 哦～`);
  if (ELSE_RE.test(line.text)) fail(line.n, `第 ${line.n} 行的 else 前面找不到对应的 if 哦～`);
  if (DEFINE_RE.test(line.text)) fail(line.n, '咒语定义（defineSpell）要全部写在最上方，主循环之前哦～');

  // action
  const action = parseAction(line, caps);
  if (action) { c.pos++; return action; }

  // custom call
  const cm = line.text.match(CUSTOM_CALL_RE);
  if (cm) {
    const name = cm[1];
    if (!defined.has(name)) {
      fail(line.n, `第 ${line.n} 行念了一个没定义过的咒语 “${name}”。先用 defineSpell("${name}"): 把它编织出来吧！`);
    }
    c.pos++;
    return { kind: 'call', spellName: name, line: line.n } as CustomCallStatement;
  }

  fail(line.n, `糟糕！小法师在第 ${line.n} 行念错了咒语！魔碼书里查不到这个单词，请检查字母有没有拼错或漏掉哦。`);
}

/** Parse a defineSpell block (top of file). Body: sequential actions only. */
function parseDefinition(c: Cursor, caps: Capabilities): SpellDefinition {
  const head = peek(c)!;
  const m = head.text.match(DEFINE_RE);
  const name = m![1];
  const ownIndent = head.indent;
  c.pos++;

  const body: ActionStatement[] = [];
  let childIndent = -1;
  while (true) {
    const line = peek(c);
    if (!line || line.indent <= ownIndent) break;
    if (childIndent === -1) childIndent = line.indent;
    if (line.indent !== childIndent) {
      if (line.indent > childIndent) fail(line.n, `第 ${line.n} 行缩进对不齐～`);
      break;
    }
    // Red lines: no if / no custom call / no nested defineSpell inside a definition.
    if (IF_RE.test(line.text) || ELIF_RE.test(line.text) || ELSE_RE.test(line.text)) {
      fail(line.n, '编织的咒语里只能放一连串动作（move/collect/turn/cast），不能放 if 判断哦～');
    }
    if (DEFINE_RE.test(line.text)) fail(line.n, '咒语里不能再定义另一个咒语哦～');
    if (CUSTOM_CALL_RE.test(line.text) && !ACTION_RE.some((a) => a.re.test(line.text))) {
      fail(line.n, '编织的咒语里不能调用另一个自定义咒语（防止咒语套娃）～只放基础动作就好。');
    }
    const action = parseAction(line, caps);
    if (!action) fail(line.n, `第 ${line.n} 行不是小法师认识的基础动作咒语哦～`);
    body.push(action);
    c.pos++;
  }
  if (body.length === 0) fail(head.n, `咒语 “${name}” 的身体是空的～在下一行缩进写上要打包的动作吧！`);
  return { name, body, line: head.n };
}

export function preflightCheck(source: string, phase: Phase): PreflightResult {
  const caps = capabilitiesFor(phase);
  const lines = tokenize(source);
  if (lines.length === 0) {
    return { ok: false, error: err(1, '魔法书里空空如也～先写一句咒语再吟唱吧！') };
  }

  const c: Cursor = { lines, pos: 0 };
  try {
    // ─── Definitions (must be at top, indent 0) ───
    const definitions: SpellDefinition[] = [];
    const defined = new Set<string>();
    while (true) {
      const line = peek(c);
      if (!line || line.indent !== 0 || !DEFINE_RE.test(line.text)) break;
      if (!caps.allowDefineSpell) fail(line.n, '古老的『编织咒语』（defineSpell）秘术还没解锁哦～到阶段五才能学习。');
      const def = parseDefinition(c, caps);
      if (defined.has(def.name)) fail(def.line, `咒语 “${def.name}” 定义了不止一次哦～`);
      definitions.push(def);
      defined.add(def.name);
    }
    if (definitions.length > caps.maxSpells) {
      fail(definitions[caps.maxSpells].line, `最多只能编织 ${caps.maxSpells} 个咒语哦～精简一下吧！`);
    }

    // ─── Main body (indent 0, plus nesting) ───
    const main: Statement[] = [];
    while (true) {
      const line = peek(c);
      if (!line) break;
      if (line.indent !== 0) fail(line.n, `第 ${line.n} 行缩进多了～主循环的咒语要顶格写哦。`);
      main.push(parseStatement(c, caps, defined));
    }

    if (main.length === 0) {
      const at = definitions.length ? definitions[0].line : 1;
      fail(at, '光编织了咒语还不够哦～在下方主循环里念出它们，法师才会行动！');
    }

    return { ok: true, program: { definitions, main } };
  } catch (e) {
    if (e instanceof ParseError) return { ok: false, error: e.error };
    throw e;
  }
}

/** Collect the set of detect directions used anywhere in a program's
 *  conditions (used by the store for the phase-4→5 unlock: "code judges
 *  both left AND right"). */
export function detectDirsUsed(program: ParsedProgram): Set<DetectDir> {
  const dirs = new Set<DetectDir>();
  const walk = (stmts: Statement[]) => {
    for (const s of stmts) {
      if (s.kind === 'if') {
        for (const b of s.branches) { dirs.add(b.condition.detectDir); walk(b.body); }
        if (s.elseBody) walk(s.elseBody);
      }
    }
  };
  walk(program.main);
  return dirs;
}

// Expose verb list for tests/tools if needed.
export { ACTION_VERBS };

