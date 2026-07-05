/**
 * MagiCode V0.9.5 — Top Floating Task Bar (双重文字提示)
 *
 * Two stacked hint blocks per the Phase5-handoff §3 table:
 *   💥 困难提示 (the struggle the mage faces)
 *   📜 代码引导 (what to write next)
 * On error the bar surfaces the interpreter/runtime message directly (🚨).
 *
 * Displayed hint is derived from (phase, inventory, eastwardSteps, error,
 * bumped). Phase 1 has two sub-states per the doc: initial (未采集) and
 * running (脚下已采空 — move not yet used).
 */
import { useGameStore } from '@/store/useGameStore';
import type { Phase, RuntimeError } from '@/types/game';

interface Hint {
  stageLabel: string;
  struggleIcon: string;
  struggle: string;
  guideIcon: string;
  guide: string;
  tone: 'normal' | 'error' | 'boundary';
}

// Phase-aware guidance shown on the guide line while in ERROR (the struggle
// line surfaces the interpreter/runtime message verbatim).
function errorGuideFor(phase: Phase): string {
  if (phase === 'PHASE_5') {
    return '点击【取消吟唱】，解锁火球术！在代码最前面加 if mage.detect("front") == "WEED":，前方是杂草就先念 mage.cast("fire") 烧掉它，再让法师安全通过。';
  }
  return '点击代码书修改，红光会自动淡去；改好后再点【吟唱咒语】，法师就会从当前位置重新出发！';
}

function buildHint(
  phase: Phase,
  inventory: number,
  eastwardSteps: number,
  error: RuntimeError | null,
  bumped: boolean,
): Hint {
  // ─── Error: surface the (already teaching-oriented) message directly ───
  if (error) {
    return {
      stageLabel: phase === 'PHASE_5' ? '阶段五 · 烈焰除障' : '咒语出错了',
      tone: 'error',
      struggleIcon: '🚨',
      struggle: error.message,
      guideIcon: '📜',
      guide: errorGuideFor(phase),
    };
  }

  // ─── Phase 1 · initial (nothing collected yet) ───
  if (phase === 'PHASE_1' && inventory === 0) {
    return {
      stageLabel: '阶段一 · 原子初采',
      tone: 'normal',
      struggleIcon: '💥',
      struggle: '小法师在魔法森林的西境结界旁悠悠苏醒，静静伫立等待你的魔咒召唤。他的脚下长满了发光的草药，快写下第一条指令，开启他的采集之旅吧！',
      guideIcon: '📜',
      guide: '请在代码书中输入收割魔咒 mage.collect()，点击【吟唱】。代码会自动无限循环，快帮法师完成第一次采集吧！',
    };
  }

  // ─── Phase 1 · running (collected, but move not used yet → spinning) ───
  if (phase === 'PHASE_1' || (phase === 'PHASE_2' && eastwardSteps === 0)) {
    return {
      stageLabel: '阶段一 · 原地空转',
      tone: 'normal',
      struggleIcon: '💥',
      struggle: '小法师把脚下的第一株草药采空了，可他只会待在原地一遍遍空收，两手空空、满脸茫然……他好像被困住了，不知道下一步该怎么办。',
      guideIcon: '📜',
      guide: '试试点击【取消吟唱】，回到代码书里教法师一个新本领——让他学会迈开脚步！',
    };
  }

  // ─── Phase 2 · linear march ───
  if (phase === 'PHASE_2') {
    return {
      stageLabel: '阶段二 · 线性前进',
      tone: 'normal',
      struggleIcon: '💥',
      struggle: '法师学会采集了，可他只会死守脚下这一格，一株采完就再也没有了。你看，东边明明铺满了草药，他却怎么也够不着！',
      guideIcon: '📜',
      guide: '在代码书中组合你的咒语：先写 mage.move()，再写 mage.collect()。看着小法师一路向东、边走边割吧！',
    };
  }

  // ─── Phase 3 · dodge the wall (bumped = learn if+turn; running = add else) ───
  if (phase === 'PHASE_3') {
    if (bumped) {
      return {
        stageLabel: '阶段三 · 绕过高墙',
        tone: 'boundary',
        struggleIcon: '🧱',
        struggle: '前方突现远古结界高墙！死板的直线代码让法师一头撞在石墙上，卡在墙根动弹不得。他得学会感知前方，遇到墙壁就聪明地转个弯绕过去！',
        guideIcon: '📜',
        guide: '请点击【取消吟唱】，解锁 if 感知魔咒！用 if mage.detect("front") == "STONE": 判断前方，如果是高墙，就念 mage.turnRight() 转身，再往下绕过去。',
      };
    }
    return {
      stageLabel: '阶段三 · 绕过高墙',
      tone: 'normal',
      struggleIcon: '💥',
      struggle: '法师会绕墙了，可他好像只在「遇到石头」时才知道动，没遇到石头时反而愣在原地！想想看——没遇到石头的时候，他是不是也该继续往前走、顺手采草药呢？',
      guideIcon: '📜',
      guide: '别忘了给你的咒语加上 else: 分支！遇到石头就绕，其他所有时候都让法师 mage.move() 前进再 mage.collect() 采集——这样他就永远不会卡住啦。',
    };
  }

  // ─── Phase 4 · widen the harvest (pure collection, 方案B) ───
  if (phase === 'PHASE_4') {
    return {
      stageLabel: '阶段四 · 扩大采集',
      tone: 'normal',
      struggleIcon: '💥',
      struggle: '法师学会绕墙、也会一路向东采集了，可他只顾着闷头往前冲！瞧，他左右两侧明明堆满了发光的珍稀草药，他却看都不看一眼、白白错过了！',
      guideIcon: '📜',
      guide: '解锁两侧感知！法师不用转身，用 if mage.detect("left") == "MANA_HERB": 看看左边，有草药就念 mage.collect("left") 伸手采过来；再用一句判断右边 mage.collect("right")。让法师每走一步都顺手扫一扫两边，织出一张采集大网！',
    };
  }

  // ─── Phase 5 · flame clearing (running state; melt handled in error branch) ───
  if (phase === 'PHASE_5') {
    return {
      stageLabel: '阶段五 · 烈焰除障',
      tone: 'normal',
      struggleIcon: '💥',
      struggle: '法师的采集网越织越大，可前方必经之路上冒出了一株带刺的杂草 WEED！它挡住了去路，这种带刺的东西可采不得，得想办法清掉它！',
      guideIcon: '📜',
      guide: '在代码最前面加一句判断：if mage.detect("front") == "WEED":，如果前方是杂草，就先念 mage.cast("fire") 一把火烧掉它，再让法师安全通过。',
    };
  }

  // ─── Phase 6 · weave spells ───
  return {
    stageLabel: '阶段六 · 编织咒语',
    tone: 'normal',
    struggleIcon: '💥',
    struggle: '法师的魔法书越写越长了！绕石头要念一串，前方又冒出一座更高的高塔 TOWER、绕法还不一样，再加上判断左右、烧杂草……整本魔法书挤得密密麻麻，法师自己念咒都快念晕了。有没有办法，把这些反复念的长咒语打包成一个好记的名字呢？',
    guideIcon: '📜',
    guide: '解锁古老的『编织咒语』秘术！用 defineSpell("dodgeTall"): 把绕高塔的一长串动作打包起来，写在代码最上方。之后在主循环里，只要念一声 mage.dodgeTall()，法师就会自动完成整套绕行！给不同的障碍编织不同的咒语，让你的魔法书清爽又强大吧！',
  };
}

const TONE_STYLE: Record<Hint['tone'], { border: string; glow: string; bg: string }> = {
  normal: {
    border: 'rgba(255, 215, 0, 0.4)',
    glow: '0 4px 24px rgba(123, 104, 238, 0.25)',
    bg: 'linear-gradient(135deg, rgba(45,27,78,0.96) 0%, rgba(18,10,31,0.96) 100%)',
  },
  error: {
    border: 'rgba(255, 82, 82, 0.6)',
    glow: '0 4px 24px rgba(255, 82, 82, 0.3)',
    bg: 'linear-gradient(135deg, rgba(60,20,20,0.96) 0%, rgba(30,10,15,0.96) 100%)',
  },
  boundary: {
    border: 'rgba(138, 106, 50, 0.7)',
    glow: '0 4px 24px rgba(138, 106, 50, 0.3)',
    bg: 'linear-gradient(135deg, rgba(50,40,20,0.96) 0%, rgba(25,18,10,0.96) 100%)',
  },
};

export default function TaskBar() {
  const phase = useGameStore((s) => s.phase);
  const inventory = useGameStore((s) => s.inventory);
  const eastwardSteps = useGameStore((s) => s.eastwardSteps);
  const runtimeError = useGameStore((s) => s.runtimeError);
  const bumped = useGameStore((s) => s.bumped);

  const hint = buildHint(phase, inventory, eastwardSteps, runtimeError, bumped);
  const style = TONE_STYLE[hint.tone];

  return (
    <div className="absolute top-4 left-1/2 -translate-x-1/2 z-30 w-[min(92vw,660px)] px-2 pointer-events-none">
      <div
        className="rounded-2xl border-2 p-4 pointer-events-auto backdrop-blur-md"
        style={{ background: style.bg, borderColor: style.border, boxShadow: style.glow }}
      >
        <div className="flex items-center gap-2 mb-2">
          <span className="text-base">🧙</span>
          <span className="text-sm font-bold tracking-wide" style={{ color: '#ffd700' }}>
            {hint.stageLabel}
          </span>
          <span
            className="ml-auto text-xs font-mono px-2 py-0.5 rounded-full"
            style={{ background: 'rgba(76,175,80,0.18)', color: '#81c784', border: '1px solid rgba(76,175,80,0.3)' }}
          >
            🌿 {inventory}
          </span>
        </div>

        <p className="text-sm leading-relaxed mb-2" style={{ color: hint.tone === 'error' ? '#ff8a8a' : '#e8c9a0' }}>
          <span className="mr-1">{hint.struggleIcon}</span>
          {hint.struggle}
        </p>

        <p className="text-sm leading-relaxed" style={{ color: '#c9d1d9' }}>
          <span className="mr-1">{hint.guideIcon}</span>
          {hint.guide}
        </p>
      </div>
    </div>
  );
}
