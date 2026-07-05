/**
 * MagiCode V0.9.3 — Main Application
 *
 * HERO (landing) → click「开始游戏」→ CSS fade-out → full-screen sandbox.
 * The sandbox layers: full-viewport Canvas (camera-follow) + top TaskBar
 * (dual hints) + floating code book (魔法书) + bottom ControlBar.
 */
import { useEffect, useRef, useState } from 'react';
import { useGameStore } from '@/store/useGameStore';
import GameCanvas from '@/components/GameCanvas';
import FloatingEditor from '@/components/FloatingEditor';
import ControlBar from '@/components/ControlBar';
import TaskBar from '@/components/TaskBar';

// ═══════════════════════════════════════════
// Hero Background — pixel wizard hat, floating cards, astrolabe, particles
// ═══════════════════════════════════════════

function HeroBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    let raf = 0;
    const draw = (time: number) => {
      const w = window.innerWidth;
      const h = window.innerHeight;

      // Deep purple radial backdrop
      const bg = ctx.createRadialGradient(w / 2, h * 0.4, 0, w / 2, h * 0.4, Math.max(w, h) * 0.7);
      bg.addColorStop(0, '#2d1b69');
      bg.addColorStop(0.5, '#150a30');
      bg.addColorStop(1, '#070418');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Slow drifting particles
      for (let i = 0; i < 90; i++) {
        const x = (i * 137.5 + time * 12) % w;
        const y = (i * 89.3 + Math.sin(time * 0.5 + i) * 30) % h;
        const tw = Math.sin(time * 2 + i * 0.5) * 0.5 + 0.5;
        ctx.globalAlpha = tw * 0.7;
        ctx.fillStyle = ['#fff', '#ffd700', '#b388ff', '#81d4fa'][i % 4];
        const s = 1 + (i % 3);
        ctx.fillRect(x, y, s, s);
      }
      ctx.globalAlpha = 1;

      const cx = w / 2, cy = h * 0.4;

      // Astrolabe rings
      for (let ring = 0; ring < 3; ring++) {
        const radius = 90 + ring * 60;
        const alpha = 0.18 - ring * 0.04;
        ctx.strokeStyle = `rgba(123,104,238,${alpha})`;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 10]);
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        const symbols = ['✦', '⚝', '✧', '⟡', '⊹', '✵', '◇', '✶'];
        for (let s = 0; s < 8; s++) {
          const ang = (s / 8) * Math.PI * 2 + time * (0.2 + ring * 0.06) * (ring % 2 ? -1 : 1);
          ctx.fillStyle = `rgba(255,215,0,${alpha + 0.18})`;
          ctx.font = `${11 + ring}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(symbols[s % 8], cx + Math.cos(ang) * radius, cy + Math.sin(ang) * radius + 3);
        }
      }

      // Floating pixel cards
      for (let i = 0; i < 3; i++) {
        const fx = cx + Math.cos(time * 0.6 + i * 2.1) * (140 + i * 30);
        const fy = cy + Math.sin(time * 0.8 + i * 2.1) * 60 - 20;
        ctx.save();
        ctx.translate(fx, fy);
        ctx.rotate(Math.sin(time * 0.7 + i) * 0.25);
        ctx.fillStyle = '#1a1035';
        ctx.fillRect(-14, -20, 28, 40);
        ctx.strokeStyle = '#ffd700';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(-14, -20, 28, 40);
        ctx.fillStyle = ['#b388ff', '#81d4fa', '#ff6b9d'][i % 3];
        ctx.font = '14px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(['☾', '★', '✷'][i % 3], 0, 5);
        ctx.restore();
      }

      // Wizard hat (pixel)
      const hatGlow = ctx.createRadialGradient(cx, cy, 0, cx, cy, 90);
      hatGlow.addColorStop(0, 'rgba(255,215,0,0.22)');
      hatGlow.addColorStop(1, 'rgba(123,104,238,0)');
      ctx.fillStyle = hatGlow;
      ctx.beginPath();
      ctx.arc(cx, cy, 90, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#512da8';
      ctx.beginPath();
      ctx.moveTo(cx - 42, cy + 30);
      ctx.lineTo(cx, cy - 70);
      ctx.lineTo(cx + 42, cy + 30);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#7b68ee';
      ctx.fillRect(cx - 58, cy + 28, 116, 12);
      ctx.fillStyle = '#ffd700';
      ctx.fillRect(cx - 20, cy - 8, 40, 8);
      ctx.font = '18px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('✦', cx, cy - 28);

      raf = requestAnimationFrame((t) => draw(t / 1000));
    };
    raf = requestAnimationFrame((t) => draw(t / 1000));

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />;
}

// ═══════════════════════════════════════════
// Hero Page (with fade-out transition into the sandbox)
// ═══════════════════════════════════════════

function HeroPage() {
  const beginHeroFade = useGameStore((s) => s.beginHeroFade);
  const startSandbox = useGameStore((s) => s.startSandbox);
  const heroFading = useGameStore((s) => s.heroFading);

  const handleStart = () => {
    if (heroFading) return;
    beginHeroFade();
    // After the CSS fade-out completes, activate the sandbox.
    window.setTimeout(() => startSandbox(), 700);
  };

  return (
    <div
      className="absolute inset-0 flex flex-col items-center justify-center overflow-hidden transition-opacity duration-700 ease-in-out"
      style={{ background: '#070418', opacity: heroFading ? 0 : 1 }}
    >
      <HeroBackground />
      <div className="relative z-10 flex flex-col items-center gap-8 px-4">
        <div className="text-center">
          <h1 className="text-5xl sm:text-6xl font-bold tracking-wider mb-3"
            style={{ color: '#ffd700', textShadow: '0 0 30px rgba(255,215,0,0.5)' }}>
            MagiCode
          </h1>
          <p className="text-xl tracking-[0.4em]" style={{ color: '#b388ff', textShadow: '0 0 10px rgba(179,136,255,0.4)' }}>
            魔 碼 法 師
          </p>
        </div>
        <p className="text-sm tracking-wide max-w-md text-center" style={{ color: '#8a82a0' }}>
          ✨ 像素风魔法沙盒 · 用咒语驱动小法师 · 自动采集满地草药 ✨
        </p>
        <button
          onClick={handleStart}
          className="group relative px-12 py-4 rounded-xl font-bold text-lg tracking-wider transition-all duration-300 hover:scale-110 active:scale-95 cursor-pointer"
          style={{
            background: 'linear-gradient(135deg,#7b68ee 0%,#512da8 100%)',
            color: '#fff',
            boxShadow: '0 8px 32px rgba(123,104,238,0.5)',
            border: '2px solid rgba(255,215,0,0.3)',
          }}
        >
          <span className="flex items-center gap-3">
            <span className="text-2xl">🧙</span> 开始游戏 <span className="text-2xl">✨</span>
          </span>
        </button>
        <p className="text-xs mt-2" style={{ color: '#5a5580' }}>适合 7-12 岁小朋友的编程启蒙游戏</p>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════
// Sandbox Screen
// ═══════════════════════════════════════════

function SandboxScreen() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    // Trigger the "code book rises" entrance after mount.
    const id = window.requestAnimationFrame(() => setMounted(true));
    return () => window.cancelAnimationFrame(id);
  }, []);

  return (
    <div className="absolute inset-0 overflow-hidden" style={{ background: '#070B1A' }}>
      {/* Full-viewport canvas */}
      <GameCanvas />

      {/* Top dual-hint task bar */}
      <TaskBar />

      {/* Floating code book — rises in on entrance */}
      <div
        className="transition-all duration-700 ease-out"
        style={{ opacity: mounted ? 1 : 0, transform: mounted ? 'translateY(0)' : 'translateY(40px)' }}
      >
        <FloatingEditor />
      </div>

      {/* Bottom control bar */}
      <ControlBar />
    </div>
  );
}

// ═══════════════════════════════════════════
// Main App
// ═══════════════════════════════════════════

export default function App() {
  const gameState = useGameStore((s) => s.gameState);
  const heroFading = useGameStore((s) => s.heroFading);

  const showSandbox = gameState !== 'HERO';

  return (
    <div className="w-full h-full overflow-hidden relative">
      {/* Hero stays mounted during fade so the transition is visible */}
      {(gameState === 'HERO' || heroFading) && <HeroPage />}
      {showSandbox && <SandboxScreen />}
    </div>
  );
}
