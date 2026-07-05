/**
 * MagiCode V0.9.3 — Floating Code Book (魔法书)
 *
 * - Ancient spell book look: dark-gold border, parchment-tinted glass.
 * - Draggable by the title bar; resizable from the bottom-right handle.
 * - Only the two unlocked spells autocomplete (collect always; move once
 *   Phase 2 is reached).
 * - While RUNNING: opacity → 0.4 and pointer-events:none so the cursor
 *   passes through to watch the mage.
 * - The error line gets a red glowing background bar (CodeMirror line
 *   decoration); editing the code clears it (handled in the store).
 */
import { useEffect, useRef } from 'react';
import { EditorView, basicSetup } from 'codemirror';
import { EditorState, StateField, StateEffect, RangeSet } from '@codemirror/state';
import { Decoration, type DecorationSet } from '@codemirror/view';
import { autocompletion, type CompletionContext } from '@codemirror/autocomplete';
import { useGameStore } from '@/store/useGameStore';
import { capabilitiesFor } from '@/game/interpreter';
import { useDragAndResize } from '@/hooks/useDragAndResize';
import type { Capabilities, Phase } from '@/types/game';

// ─── Red error-line decoration ───
const setErrorLine = StateEffect.define<number | null>();

const errorLineDeco = Decoration.line({ attributes: { class: 'cm-errorLine' } });

const errorLineField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setErrorLine)) {
        if (e.value === null) {
          deco = Decoration.none;
        } else {
          const lineNo = Math.min(Math.max(e.value, 1), tr.state.doc.lines);
          const line = tr.state.doc.line(lineNo);
          deco = RangeSet.of([errorLineDeco.range(line.from)]);
        }
      }
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ─── Phase-gated completions ───
interface Opt { label: string; detail: string; apply: string; }

const ACTION_OPTS: Record<string, Opt> = {
  collect: { label: 'mage.collect()', detail: '采集脚下的草药', apply: 'mage.collect()' },
  move: { label: 'mage.move()', detail: '向前走一格', apply: 'mage.move()' },
  turnLeft: { label: 'mage.turnLeft()', detail: '向左转 90°', apply: 'mage.turnLeft()' },
  turnRight: { label: 'mage.turnRight()', detail: '向右转 90°', apply: 'mage.turnRight()' },
  cast: { label: 'mage.cast("fire")', detail: '火球术 — 烧掉前方杂草', apply: 'mage.cast("fire")' },
};

function optionsFor(caps: Capabilities): Opt[] {
  const opts: Opt[] = [];
  for (const a of caps.actions) if (ACTION_OPTS[a]) opts.push(ACTION_OPTS[a]);
  // Directional collect (方案B — adjacent-cell harvest, no turning).
  for (const d of caps.collectDirs) {
    opts.push({ label: `mage.collect("${d}")`, detail: `采${d === 'left' ? '左' : '右'}侧邻格（不转身）`, apply: `mage.collect("${d}")` });
  }
  for (const d of caps.detectDirs) {
    opts.push({ label: `mage.detect("${d}")`, detail: `感知${d === 'front' ? '前方' : d === 'left' ? '左侧' : '右侧'}的格子`, apply: `mage.detect("${d}")` });
  }
  if (caps.allowIf) {
    opts.push({ label: 'if mage.detect(...)', detail: '条件判断（if 感知）', apply: 'if mage.detect("front") == "STONE":\n    ' });
  }
  if (caps.allowElif) {
    opts.push({ label: 'elif mage.detect(...)', detail: '追加条件分支', apply: 'elif mage.detect("left") == "MANA_HERB":\n    ' });
    opts.push({ label: 'else', detail: '其他情况', apply: 'else:\n    ' });
  }
  if (caps.allowDefineSpell) {
    opts.push({ label: 'defineSpell("...")', detail: '编织咒语（把动作打包命名）', apply: 'defineSpell("dodgeTall"):\n    ' });
  }
  return opts;
}

function makeCompletions(getCaps: () => Capabilities) {
  return (context: CompletionContext) => {
    const line = context.state.doc.lineAt(context.pos);
    const textBefore = line.text.slice(0, context.pos - line.from);
    const match = textBefore.match(/(?:^|\n)\s*([a-zA-Z.("]*)$/);
    if (!match) return null;
    const prefix = match[1].toLowerCase();

    const options = optionsFor(getCaps())
      .filter((s) => !prefix || s.label.toLowerCase().includes(prefix))
      .map((s) => ({ label: s.label, detail: s.detail, apply: s.apply }));

    if (options.length === 0) return null;
    return { from: context.pos - prefix.length, options };
  };
}

function ResizeIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path d="M14 2L14 14L2 14" stroke="#b8924a" strokeWidth="2" strokeLinecap="round" />
      <path d="M14 6L14 14L6 14" stroke="#b8924a" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function DragIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <circle cx="4" cy="4" r="1.5" fill="#b8924a" />
      <circle cx="8" cy="4" r="1.5" fill="#b8924a" />
      <circle cx="12" cy="4" r="1.5" fill="#b8924a" />
      <circle cx="4" cy="9" r="1.5" fill="#b8924a" />
      <circle cx="8" cy="9" r="1.5" fill="#b8924a" />
      <circle cx="12" cy="9" r="1.5" fill="#b8924a" />
    </svg>
  );
}

export default function FloatingEditor() {
  const editorRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);

  const gameState = useGameStore((s) => s.gameState);
  const sourceCode = useGameStore((s) => s.sourceCode);
  const phase = useGameStore((s) => s.phase);
  const currentLine = useGameStore((s) => s.currentLine);
  const runtimeError = useGameStore((s) => s.runtimeError);
  const setSourceCode = useGameStore((s) => s.setSourceCode);

  const { x, y, width, height, onDragStart, onResizeStart } = useDragAndResize({
    initialX: typeof window !== 'undefined' ? window.innerWidth - 460 : 600,
    initialY: 96,
    initialWidth: 420, initialHeight: 300,
    minWidth: 300, minHeight: 220,
  });

  const isRunning = gameState === 'RUNNING';

  // Capabilities depend on the current phase (read by the completion source
  // via a ref so phase changes don't re-mount CodeMirror).
  const capsRef = useRef<Capabilities>(capabilitiesFor('PHASE_1'));
  useEffect(() => {
    capsRef.current = capabilitiesFor(phase as Phase);
  }, [phase]);

  // ─── Mount CodeMirror once ───
  useEffect(() => {
    if (!editorRef.current) return;
    const state = EditorState.create({
      doc: useGameStore.getState().sourceCode,
      extensions: [
        basicSetup,
        EditorView.lineWrapping,
        errorLineField,
        // Use a ref so phase changes are picked up without re-mounting.
        autocompletion({ override: [makeCompletions(() => capsRef.current)] }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) setSourceCode(update.state.doc.toString());
        }),
        EditorView.theme({
          '&': { fontSize: '14px', fontFamily: "'JetBrains Mono','Fira Code','Consolas',monospace", background: 'transparent', height: '100%' },
          '.cm-scroller': { overflow: 'auto' },
          '.cm-content': { padding: '12px', color: '#e8dcc0', caretColor: '#ffd700' },
          '.cm-gutters': { background: 'transparent', border: 'none', color: '#8a7a4a' },
          '.cm-activeLineGutter': { background: 'rgba(138,106,50,0.18)', color: '#d4af5a' },
          '.cm-activeLine': { background: 'rgba(138,106,50,0.10)' },
          '.cm-errorLine': { background: 'rgba(255,82,82,0.28)', boxShadow: 'inset 3px 0 0 #ff5252, 0 0 12px rgba(255,82,82,0.4)' },
          '.cm-completionLabel': { color: '#e8dcc0' },
          '.cm-tooltip': { background: '#1a1035', border: '1px solid #8A6A32' },
        }),
        EditorView.contentAttributes.of({ spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
      ],
    });
    const view = new EditorView({ state, parent: editorRef.current });
    viewRef.current = view;
    return () => view.destroy();
  }, [setSourceCode]);

  // ─── Sync external sourceCode changes (reset) into the editor ───
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (view.state.doc.toString() !== sourceCode) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: sourceCode } });
    }
  }, [sourceCode]);

  // ─── Push error line decoration ───
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const line = gameState === 'ERROR' && runtimeError ? runtimeError.line : null;
    view.dispatch({ effects: setErrorLine.of(line) });
  }, [gameState, runtimeError]);

  // ─── Scroll the executing line into view ───
  useEffect(() => {
    const view = viewRef.current;
    if (!view || currentLine === null) return;
    try {
      const info = view.state.doc.line(Math.min(currentLine, view.state.doc.lines));
      view.dispatch({ selection: { anchor: info.from }, scrollIntoView: true });
    } catch { /* ignore */ }
  }, [currentLine]);

  const statusText =
    gameState === 'RUNNING' ? '✨ 吟唱中…' :
    gameState === 'ERROR' ? '⚠️ 咒语出错' :
    '✏️ 编写咒语';

  return (
    <div
      className="absolute rounded-xl overflow-hidden transition-opacity duration-500 ease-in-out"
      style={{
        left: x, top: y, width, height, zIndex: 20,
        opacity: isRunning ? 0.4 : 1,
        pointerEvents: isRunning ? 'none' : 'auto',
        border: '3px solid #8A6A32',
        background: 'rgba(18, 10, 31, 0.9)',
        backdropFilter: 'blur(6px)',
        WebkitBackdropFilter: 'blur(6px)',
        boxShadow: '0 8px 40px rgba(0,0,0,0.55), 0 0 24px rgba(138,106,50,0.25), inset 0 0 60px rgba(138,106,50,0.06)',
      }}
    >
      {/* Title / drag handle */}
      <div
        className="flex items-center gap-2 px-3 py-2 cursor-grab active:cursor-grabbing select-none"
        style={{ background: 'linear-gradient(135deg, #2a2010 0%, #1a1208 100%)', borderBottom: '2px solid #8A6A32' }}
        onPointerDown={onDragStart}
      >
        <DragIcon />
        <span className="text-sm font-semibold tracking-wide" style={{ color: '#d4af5a' }}>📜 魔法书</span>
        <span className="text-xs ml-auto" style={{ color: '#8a7a4a' }}>{statusText}</span>
      </div>

      {/* Editor surface */}
      <div ref={editorRef} className="w-full overflow-hidden" style={{ height: 'calc(100% - 40px)' }} />

      {/* Resize handle */}
      <div
        className="absolute bottom-0 right-0 flex items-center justify-center cursor-nwse-resize"
        style={{ width: 26, height: 26, zIndex: 30 }}
        onPointerDown={onResizeStart}
      >
        <ResizeIcon />
      </div>
    </div>
  );
}
