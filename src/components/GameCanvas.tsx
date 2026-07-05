/**
 * MagiCode V0.9.3 — Full-Screen Canvas Engine with Camera Lerp Follow
 *
 * - Canvas physically fills the entire viewport.
 * - A virtual camera center (camX, camY) smoothly lerps toward the mage's
 *   real-time render pixel position each frame; all tiles are drawn with
 *   `screen = grid*CELL - cam + viewport/2`, keeping the mage centered
 *   while the background scrolls.
 * - Move animation: the store sets moveTarget + awaits; this loop advances
 *   `progress` 0→1 and calls signalMoveArrived() exactly once on arrival.
 * - 30×30 herb field with a breathing glow; a vertical blocking wall;
 *   wall-bump frustration shake.
 */
import { useEffect, useRef } from 'react';
import { useGameStore } from '@/store/useGameStore';
import { GRID_HEIGHT } from '@/game/sandbox';
import type { Direction, MageState } from '@/types/game';

const CELL = 48;
const MOVE_DURATION = 0.45;     // seconds for one-cell lerp
const CAM_LERP = 0.12;          // camera easing per frame

// ─── Colors (per spec) ───
const C = {
  bgDeep: '#070B1A',        // grid base
  gridLine: '#120A1F',      // grid lines (semi-transparent dark purple)
  herb: '#4caf50', herbDark: '#2e7d32', herbLight: '#81c784',
  herbGlow: 'rgba(76,175,80,0.35)',
  wall: '#8A6A32', wallLight: '#b8924a', wallDark: '#5c4520',
  stone: '#6b7280', stoneLight: '#9aa3b0', stoneDark: '#3f4550',
  weed: '#7cb342', weedDark: '#33691e', weedThorn: '#c0ca33', weedGlow: 'rgba(124,179,66,0.3)',
  tower: '#5c4a6e', towerLight: '#8a6fb0', towerDark: '#2e2440', towerRoof: '#b388ff', towerFlag: '#ffd700',
  robe: '#7b68ee', robeDark: '#512da8', robeLight: '#b388ff',
  hat: '#ffd700', skin: '#ffcc99', eye: '#fff', pupil: '#1a1a2e',
};

function pseudoRand(s: number): number {
  const x = Math.sin(s * 9301 + 49297) * 233280;
  return x - Math.floor(x);
}

function dirDelta(facing: Direction): [number, number] {
  switch (facing) {
    case 'E': return [1, 0];
    case 'W': return [-1, 0];
    case 'S': return [0, 1];
    case 'N': return [0, -1];
  }
}

// ═══════════════════════════════════════════
// Tile drawers (px = screen pixel coords)
// ═══════════════════════════════════════════

function drawGround(ctx: CanvasRenderingContext2D, px: number, py: number) {
  ctx.fillStyle = C.bgDeep;
  ctx.fillRect(px, py, CELL, CELL);
}

function drawHerb(ctx: CanvasRenderingContext2D, px: number, py: number, t: number, seed: number) {
  const cx = px + CELL / 2;
  const cy = py + CELL / 2;
  // Breathing glow
  const pulse = Math.sin(t * 2 + seed) * 0.5 + 0.5;
  ctx.globalAlpha = 0.25 + pulse * 0.25;
  ctx.fillStyle = C.herbGlow;
  ctx.beginPath();
  ctx.arc(cx, cy, CELL * 0.34, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
  // Stem
  ctx.fillStyle = C.herbDark;
  ctx.fillRect(cx - 1, cy, 3, CELL * 0.28);
  // Leaves
  ctx.fillStyle = C.herb;
  ctx.fillRect(cx - 7, cy - 5, 14, 10);
  ctx.fillStyle = C.herbLight;
  ctx.globalAlpha = 0.6 + pulse * 0.4;
  ctx.fillRect(cx - 3, cy - 3, 6, 6);
  ctx.globalAlpha = 1;
}

function drawWall(ctx: CanvasRenderingContext2D, px: number, py: number, seed: number) {
  ctx.fillStyle = pseudoRand(seed) > 0.5 ? C.wallLight : C.wall;
  ctx.fillRect(px, py, CELL, CELL);
  ctx.fillStyle = C.wallDark;
  ctx.fillRect(px, py + CELL / 2 - 1, CELL, 2);
  ctx.fillRect(px + CELL / 2 - 1, py, 2, CELL / 2);
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fillRect(px, py, CELL, 2);
}

function drawStone(ctx: CanvasRenderingContext2D, px: number, py: number, seed: number) {
  const cx = px + CELL / 2;
  const cy = py + CELL / 2;
  // Rounded boulder
  ctx.fillStyle = C.stoneDark;
  ctx.beginPath();
  ctx.ellipse(cx, cy + 4, CELL * 0.36, CELL * 0.30, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = C.stone;
  ctx.beginPath();
  ctx.ellipse(cx, cy, CELL * 0.34, CELL * 0.30, 0, 0, Math.PI * 2);
  ctx.fill();
  // Highlight
  ctx.fillStyle = C.stoneLight;
  ctx.beginPath();
  ctx.ellipse(cx - 6, cy - 6, CELL * 0.12, CELL * 0.08, -0.5, 0, Math.PI * 2);
  ctx.fill();
  // Cracks
  ctx.strokeStyle = C.stoneDark;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - 4, cy - 8 + (seed % 3));
  ctx.lineTo(cx + 2, cy + 4);
  ctx.lineTo(cx - 2, cy + 10);
  ctx.stroke();
}

function drawWeed(ctx: CanvasRenderingContext2D, px: number, py: number, t: number) {
  const cx = px + CELL / 2;
  const cy = py + CELL / 2;
  const sway = Math.sin(t * 3) * 2;
  // Glow
  ctx.fillStyle = C.weedGlow;
  ctx.beginPath();
  ctx.arc(cx, cy, CELL * 0.3, 0, Math.PI * 2);
  ctx.fill();
  // Thorny stalks
  ctx.strokeStyle = C.weedDark;
  ctx.lineWidth = 3;
  for (let i = -1; i <= 1; i++) {
    ctx.beginPath();
    ctx.moveTo(cx + i * 8, py + CELL - 6);
    ctx.lineTo(cx + i * 8 + sway, cy - 8);
    ctx.stroke();
  }
  // Thorns
  ctx.fillStyle = C.weedThorn;
  for (let i = 0; i < 6; i++) {
    const tx = cx + (i % 3 - 1) * 8 + sway * 0.5;
    const ty = cy - 8 + (i * 5) % 22;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(tx + 5, ty + 2);
    ctx.lineTo(tx, ty + 4);
    ctx.fill();
  }
  // Leaves
  ctx.fillStyle = C.weed;
  ctx.beginPath();
  ctx.ellipse(cx + sway, cy - 6, 7, 4, 0.6, 0, Math.PI * 2);
  ctx.fill();
}

function drawTower(ctx: CanvasRenderingContext2D, px: number, py: number, t: number) {
  const cx = px + CELL / 2;
  // Tall body — drawn upward beyond the cell to read as "high"
  const bodyW = CELL * 0.5;
  const bodyH = CELL * 1.25;
  const bx = cx - bodyW / 2;
  const by = py + CELL - bodyH;
  ctx.fillStyle = C.towerDark;
  ctx.fillRect(bx, by, bodyW, bodyH);
  ctx.fillStyle = C.tower;
  ctx.fillRect(bx + 2, by, bodyW - 4, bodyH);
  ctx.fillStyle = C.towerLight;
  ctx.fillRect(bx + 2, by, 3, bodyH);
  // Brick lines
  ctx.strokeStyle = C.towerDark;
  ctx.lineWidth = 1;
  for (let i = 1; i < 5; i++) {
    const yy = by + (bodyH / 5) * i;
    ctx.beginPath();
    ctx.moveTo(bx + 2, yy);
    ctx.lineTo(bx + bodyW - 2, yy);
    ctx.stroke();
  }
  // Battlement roof
  ctx.fillStyle = C.towerRoof;
  for (let i = 0; i < 3; i++) {
    ctx.fillRect(bx + i * (bodyW / 3), by - 6, bodyW / 3 - 2, 6);
  }
  // Waving flag
  const flag = Math.sin(t * 4) * 3;
  ctx.fillStyle = C.towerFlag;
  ctx.fillRect(cx - 1, by - 18, 2, 12);
  ctx.beginPath();
  ctx.moveTo(cx + 1, by - 18);
  ctx.lineTo(cx + 12 + flag, by - 15);
  ctx.lineTo(cx + 1, by - 12);
  ctx.fill();
}

function drawMage(
  ctx: CanvasRenderingContext2D,
  px: number, py: number,
  facing: Direction, anim: MageState['animState'], t: number,
) {
  const cx = px + CELL / 2;
  const cy = py + CELL / 2;

  // Casting / collecting aura
  if (anim === 'collecting') {
    const a = 16 + Math.sin(t * 8) * 4;
    const g = ctx.createRadialGradient(cx, cy - 6, 0, cx, cy - 6, a);
    g.addColorStop(0, 'rgba(129,199,132,0.5)');
    g.addColorStop(1, 'rgba(129,199,132,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy - 6, a, 0, Math.PI * 2);
    ctx.fill();
  }

  // Shadow
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(cx, py + CELL - 5, 13, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  // Robe
  ctx.fillStyle = C.robe;
  ctx.fillRect(cx - 10, cy - 2, 20, 20);
  ctx.fillStyle = C.robeDark;
  ctx.fillRect(cx - 1, cy - 2, 2, 20);
  ctx.fillStyle = C.hat;
  ctx.fillRect(cx - 10, cy + 14, 20, 3);

  // Face
  ctx.fillStyle = C.skin;
  ctx.fillRect(cx - 8, cy - 15, 16, 13);

  // Hat
  ctx.fillStyle = C.hat;
  ctx.fillRect(cx - 13, cy - 17, 26, 5);
  ctx.fillRect(cx - 6, cy - 28, 12, 13);
  ctx.fillRect(cx - 3, cy - 32, 6, 5);
  ctx.fillStyle = '#fff';
  ctx.fillRect(cx - 1, cy - 34, 3, 3);

  // Eyes (look toward facing)
  ctx.fillStyle = C.eye;
  const offX = facing === 'E' ? 2 : facing === 'W' ? -8 : -3;
  ctx.fillRect(cx + offX, cy - 11, 5, 5);
  ctx.fillRect(cx + offX + 7, cy - 11, 5, 5);
  ctx.fillStyle = C.pupil;
  ctx.fillRect(cx + offX + 2, cy - 10, 2, 3);
  ctx.fillRect(cx + offX + 9, cy - 10, 2, 3);

  // ─── Facing pointer (a glowing wand tip) — distinguishes all 4 dirs ───
  const [pdx, pdy] = dirDelta(facing);
  const tipR = 15;
  const tipX = cx + pdx * tipR;
  const tipY = cy + pdy * tipR;
  const tipGlow = ctx.createRadialGradient(tipX, tipY, 0, tipX, tipY, 7);
  tipGlow.addColorStop(0, 'rgba(255,215,0,0.9)');
  tipGlow.addColorStop(1, 'rgba(255,215,0,0)');
  ctx.fillStyle = tipGlow;
  ctx.beginPath();
  ctx.arc(tipX, tipY, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = C.hat;
  ctx.fillRect(tipX - 2, tipY - 2, 4, 4);

  // Turning: spin sparkles around the hat
  if (anim === 'turning') {
    ctx.fillStyle = C.robeLight;
    for (let i = 0; i < 4; i++) {
      const a = t * 12 + (i / 4) * Math.PI * 2;
      ctx.globalAlpha = 0.5 + Math.sin(t * 10 + i) * 0.4;
      ctx.fillRect(cx + Math.cos(a) * 16 - 1.5, cy + Math.sin(a) * 16 - 1.5, 3, 3);
    }
    ctx.globalAlpha = 1;
  }

  // Casting: fire glow at the wand tip
  if (anim === 'casting') {
    const fg = ctx.createRadialGradient(tipX, tipY, 0, tipX, tipY, 12);
    fg.addColorStop(0, `rgba(255,120,0,${0.6 + Math.sin(t * 12) * 0.3})`);
    fg.addColorStop(1, 'rgba(255,120,0,0)');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.arc(tipX, tipY, 12, 0, Math.PI * 2);
    ctx.fill();
  }

  // Bump: dizzy stars
  if (anim === 'bump') {
    ctx.fillStyle = C.hat;
    for (let i = 0; i < 3; i++) {
      const a = t * 6 + (i / 3) * Math.PI * 2;
      ctx.globalAlpha = 0.6 + Math.sin(t * 8 + i) * 0.4;
      ctx.fillText('✦', cx + Math.cos(a) * 14 - 4, cy - 34 + Math.sin(a) * 6);
    }
    ctx.globalAlpha = 1;
  }
}

export default function GameCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef(0);
  const timeRef = useRef(0);
  const camRef = useRef<{ x: number; y: number } | null>(null);
  const arrivedRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    let last = performance.now();

    const loop = (now: number) => {
      try {
        renderFrame(now);
      } catch (err) {
        // DIAGNOSTIC: an uncaught exception here would otherwise kill the
        // rAF loop silently (no game-level error banner, since this is a
        // separate try/catch from the store's runAsync). Log it loudly so
        // we can see it in DevTools, and keep the loop alive.
        console.error('[GameCanvas] render loop threw — animation would have frozen here:', err);
      }
      rafRef.current = requestAnimationFrame(loop);
    };

    const renderFrame = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      timeRef.current += dt;
      const t = timeRef.current;

      const st = useGameStore.getState();
      const { mageState, map, moveTarget, progress, gameState } = st;

      // ─── Advance move progress (animation bridge) ───
      if (gameState === 'RUNNING' && moveTarget && progress < 1) {
        const np = Math.min(progress + dt / MOVE_DURATION, 1);
        st.setProgress(np);
        if (np >= 1 && !arrivedRef.current) {
          arrivedRef.current = true;
          st.signalMoveArrived();
        }
      }
      if (!moveTarget || progress < 1) {
        arrivedRef.current = false;
      }

      // ─── Mage real-time render position (grid units) ───
      let rgx = mageState.x;
      let rgy = mageState.y;
      if (moveTarget && gameState === 'RUNNING') {
        const p = Math.min(progress, 1);
        rgx = mageState.x + (moveTarget.x - mageState.x) * p;
        rgy = mageState.y + (moveTarget.y - mageState.y) * p;
      }
      // Bump shake offset
      let bumpDx = 0, bumpDy = 0;
      if (mageState.animState === 'bump') {
        const [dx, dy] = dirDelta(mageState.facing);
        const shake = Math.sin(t * 28) * 3;
        bumpDx = dx * shake;
        bumpDy = dy * shake;
      }

      const magefPx = rgx * CELL + CELL / 2;
      const magefPy = rgy * CELL + CELL / 2;

      // ─── Camera lerp toward mage ───
      if (!camRef.current) camRef.current = { x: magefPx, y: magefPy };
      camRef.current.x += (magefPx - camRef.current.x) * CAM_LERP;
      camRef.current.y += (magefPy - camRef.current.y) * CAM_LERP;

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const offX = -camRef.current.x + vw / 2;
      const offY = -camRef.current.y + vh / 2;

      // ─── Clear ───
      ctx.fillStyle = C.bgDeep;
      ctx.fillRect(0, 0, vw, vh);

      // ─── Visible cell range (cull off-screen) ───
      // Map is column-major (map[x][y]) and grows lazily to the east, so
      // the right cull bound is map.length, not a fixed size. West/top/
      // bottom stay clamped to the invisible boundary (x>=0, 0<=y<GRID_HEIGHT).
      const minGX = Math.max(0, Math.floor((-offX) / CELL) - 1);
      const maxGX = Math.min(map.length - 1, Math.ceil((vw - offX) / CELL) + 1);
      const minGY = Math.max(0, Math.floor((-offY) / CELL) - 1);
      const maxGY = Math.min(GRID_HEIGHT - 1, Math.ceil((vh - offY) / CELL) + 1);

      // ─── Tiles ───
      for (let y = minGY; y <= maxGY; y++) {
        for (let x = minGX; x <= maxGX; x++) {
          const px = x * CELL + offX;
          const py = y * CELL + offY;
          const cell = map[x]?.[y];
          drawGround(ctx, px, py);
          const seed = x * 100 + y * 7 + 1;
          if (cell === 'MANA_HERB') drawHerb(ctx, px, py, t, seed % 10);
          else if (cell === 'WALL') drawWall(ctx, px, py, seed);
          else if (cell === 'STONE') drawStone(ctx, px, py, seed);
          else if (cell === 'WEED') drawWeed(ctx, px, py, t);
          else if (cell === 'TOWER') drawTower(ctx, px, py, t);
          // Grid line
          ctx.strokeStyle = C.gridLine;
          ctx.lineWidth = 1;
          ctx.strokeRect(px + 0.5, py + 0.5, CELL, CELL);
        }
      }

      // ─── Invisible boundary hint (west / top / bottom only — east is
      // open, the map keeps growing that direction so no line is drawn) ───
      ctx.strokeStyle = 'rgba(123,104,238,0.25)';
      ctx.lineWidth = 2;
      const worldLeftPx = offX;
      const worldTopPx = offY;
      const worldBottomPx = GRID_HEIGHT * CELL + offY;
      ctx.beginPath();
      ctx.moveTo(worldLeftPx, worldTopPx);
      ctx.lineTo(worldLeftPx, worldBottomPx);
      ctx.moveTo(worldLeftPx, worldTopPx);
      ctx.lineTo(vw, worldTopPx);
      ctx.moveTo(worldLeftPx, worldBottomPx);
      ctx.lineTo(vw, worldBottomPx);
      ctx.stroke();

      // ─── Mage ───
      const mpx = rgx * CELL + offX + bumpDx;
      const mpy = rgy * CELL + offY + bumpDy;
      drawMage(ctx, mpx, mpy, mageState.facing, mageState.animState, t);
    };

    rafRef.current = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafRef.current);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return <canvas ref={canvasRef} className="block" style={{ position: 'absolute', inset: 0 }} />;
}
