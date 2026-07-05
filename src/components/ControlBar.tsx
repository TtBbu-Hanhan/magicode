/**
 * MagiCode V0.9.3 — Bottom Control Bar
 * 【吟唱咒语】/【取消吟唱】toggle, 【重置沙盒】, 【返回首页】.
 */
import { useGameStore } from '@/store/useGameStore';
import type { Phase } from '@/types/game';

const PHASE_BADGE: Record<Phase, string> = {
  PHASE_1: '① 原子初采',
  PHASE_2: '② 线性前进',
  PHASE_3: '③ 绕过高墙',
  PHASE_4: '④ 扩大采集',
  PHASE_5: '⑤ 烈焰除障',
  PHASE_6: '⑥ 编织咒语',
};

export default function ControlBar() {
  const gameState = useGameStore((s) => s.gameState);
  const phase = useGameStore((s) => s.phase);
  const inventory = useGameStore((s) => s.inventory);
  const startChant = useGameStore((s) => s.startChant);
  const cancelChant = useGameStore((s) => s.cancelChant);
  const resetSandbox = useGameStore((s) => s.resetSandbox);
  const goToHero = useGameStore((s) => s.goToHero);

  const isRunning = gameState === 'RUNNING';

  return (
    <div
      className="absolute bottom-0 left-0 right-0 flex items-center gap-3 px-4 py-3 border-t z-30 flex-wrap"
      style={{ background: 'rgba(7, 11, 26, 0.92)', borderColor: '#3a3560', backdropFilter: 'blur(8px)' }}
    >
      {/* Primary: chant / cancel toggle */}
      {isRunning ? (
        <button
          onClick={cancelChant}
          className="px-5 py-2 rounded-lg font-semibold text-sm flex items-center gap-2 transition-all hover:scale-105 active:scale-95 cursor-pointer"
          style={{ background: 'linear-gradient(135deg,#ffd700 0%,#f57f17 100%)', color: '#1a0a2e', boxShadow: '0 4px 12px rgba(255,215,0,0.4)' }}
        >
          <span>⏸</span> 取消吟唱
        </button>
      ) : (
        <button
          onClick={startChant}
          className="px-5 py-2 rounded-lg font-semibold text-sm flex items-center gap-2 transition-all hover:scale-105 active:scale-95 cursor-pointer"
          style={{ background: 'linear-gradient(135deg,#7b68ee 0%,#512da8 100%)', color: '#fff', boxShadow: '0 4px 12px rgba(123,104,238,0.4)' }}
        >
          <span>✨</span> 吟唱咒语
        </button>
      )}

      {/* Reset */}
      <button
        onClick={resetSandbox}
        className="px-4 py-2 rounded-lg font-medium text-sm transition-all cursor-pointer hover:bg-purple-500/20"
        style={{ background: 'rgba(123,104,238,0.1)', color: '#e8e0f0', border: '1px solid #3a3560' }}
      >
        🔄 重置沙盒
      </button>

      {/* Back to hero */}
      <button
        onClick={goToHero}
        className="px-4 py-2 rounded-lg font-medium text-sm transition-all cursor-pointer hover:bg-purple-500/20"
        style={{ background: 'rgba(123,104,238,0.1)', color: '#e8e0f0', border: '1px solid #3a3560' }}
      >
        🏠 返回首页
      </button>

      <div className="flex-1" />

      {/* Status */}
      <div className="flex items-center gap-3">
        <div
          className="text-xs font-mono px-3 py-1.5 rounded-md"
          style={{ background: 'rgba(255,215,0,0.1)', color: '#ffd700', border: '1px solid rgba(255,215,0,0.2)' }}
        >
          {PHASE_BADGE[phase]}
        </div>
        <div
          className="text-xs font-mono px-3 py-1.5 rounded-md"
          style={{ background: 'rgba(76,175,80,0.15)', color: '#81c784', border: '1px solid rgba(76,175,80,0.3)' }}
        >
          🌿 已采集 {inventory}
        </div>
      </div>
    </div>
  );
}
