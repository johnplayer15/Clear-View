import { useEffect, useRef } from 'react';

interface DotSolarSystemProps {
  theme: 'dark' | 'light';
}

interface PlanetSpec {
  name: string;
  orbitRatio: number; // fraction of base max radius
  radiusDots: number; // visual dot-cluster radius in px
  speed: number; // radians per second
  initialAngle: number;
  isRedAccent?: boolean;
  hasRing?: boolean;
  hasMoon?: boolean;
}

const PLANETS: PlanetSpec[] = [
  { name: 'Mercury', orbitRatio: 0.22, radiusDots: 4.5, speed: 0.42, initialAngle: 0.6 },
  { name: 'Venus', orbitRatio: 0.30, radiusDots: 6.5, speed: 0.30, initialAngle: 2.3 },
  { name: 'Earth', orbitRatio: 0.40, radiusDots: 7.5, speed: 0.22, initialAngle: 4.1, hasMoon: true },
  { name: 'Mars', orbitRatio: 0.50, radiusDots: 6.0, speed: 0.17, initialAngle: 1.4, isRedAccent: true },
  { name: 'Jupiter', orbitRatio: 0.68, radiusDots: 14.5, speed: 0.095, initialAngle: 5.2 },
  { name: 'Saturn', orbitRatio: 0.82, radiusDots: 12.0, speed: 0.068, initialAngle: 2.9, hasRing: true },
  { name: 'Uranus', orbitRatio: 0.93, radiusDots: 8.5, speed: 0.048, initialAngle: 0.2 },
  { name: 'Neptune', orbitRatio: 1.03, radiusDots: 8.0, speed: 0.036, initialAngle: 3.8 },
];

export function DotSolarSystem({ theme }: DotSolarSystemProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    // Deterministic background star dots
    const stars = Array.from({ length: 140 }, (_, i) => {
      const s1 = Math.sin(i * 12.9898) * 43758.5453;
      const s2 = Math.sin(i * 78.233) * 43758.5453;
      const s3 = Math.sin(i * 45.164) * 43758.5453;
      return {
        nx: s1 - Math.floor(s1),
        ny: s2 - Math.floor(s2),
        phase: (s3 - Math.floor(s3)) * Math.PI * 2,
        size: i % 5 === 0 ? 1.5 : 1.0,
      };
    });

    // Deterministic asteroid belt dots between Mars (0.50) and Jupiter (0.68)
    const asteroids = Array.from({ length: 110 }, (_, i) => {
      const rHash = Math.sin(i * 91.345) * 43758.5453;
      const rFrac = rHash - Math.floor(rHash);
      return {
        angle: (i / 110) * Math.PI * 2 + rFrac * 0.08,
        orbitOffset: 0.565 + rFrac * 0.055,
        size: i % 3 === 0 ? 1.3 : 0.9,
      };
    });

    const handleResize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };

    handleResize();
    window.addEventListener('resize', handleResize);

    const drawDot = (x: number, y: number, r: number, color: string) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    };

    // Renders a sphere filled with crisp dot-matrix grid points
    const drawDottedBody = (
      cx: number,
      cy: number,
      radius: number,
      spacing: number,
      dotSize: number,
      primaryColor: string,
      secondaryColor: string
    ) => {
      for (let dy = -radius; dy <= radius; dy += spacing) {
        for (let dx = -radius; dx <= radius; dx += spacing) {
          const dist = Math.hypot(dx, dy);
          if (dist <= radius) {
            const edgeFactor = dist / radius;
            drawDot(
              cx + dx,
              cy + dy,
              dotSize * (1 - edgeFactor * 0.25),
              edgeFactor > 0.72 ? secondaryColor : primaryColor
            );
          }
        }
      }
    };

    let rafId = 0;
    const startTime = performance.now();

    const renderFrame = (now: number) => {
      const elapsedSec = prefersReducedMotion ? 0 : (now - startTime) / 1000;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const isDark = theme === 'dark';
      const bg = isDark ? '#050505' : '#f4f4f5';
      const dotMain = isDark ? 'rgba(255, 255, 255, 0.92)' : 'rgba(9, 9, 11, 0.90)';
      const dotMuted = isDark ? 'rgba(255, 255, 255, 0.24)' : 'rgba(9, 9, 11, 0.22)';
      const dotOrbit = isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(9, 9, 11, 0.15)';
      const dotStarBase = isDark ? 255 : 24;
      const redAccent = '#D71921';

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      // 1. Subtle twinkling dot starfield
      for (const s of stars) {
        const alpha = 0.08 + 0.14 * (0.5 + 0.5 * Math.sin(elapsedSec * 1.1 + s.phase));
        drawDot(s.nx * width, s.ny * height, s.size, `rgba(${dotStarBase},${dotStarBase},${dotStarBase},${alpha})`);
      }

      // 2. Solar System origin: unobstructed left-center on desktop, upper-center on mobile
      const isDesktop = width >= 1024;
      const originX = isDesktop ? width * 0.34 : width * 0.5;
      const originY = isDesktop ? height * 0.5 : height * 0.27;
      const maxOrbitR = isDesktop
        ? Math.min(width * 0.56, height * 0.48)
        : Math.min(width * 0.46, height * 0.30);

      // 3. Dotted Sun at center (phyllotaxis spiral + pulsing outer corona dots)
      const sunRadius = Math.max(22, maxOrbitR * 0.105);
      const sunDotCount = 95;
      const goldenAngle = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < sunDotCount; i++) {
        const r = sunRadius * Math.sqrt(i / sunDotCount);
        const theta = i * goldenAngle + elapsedSec * 0.18;
        const sx = originX + Math.cos(theta) * r;
        const sy = originY + Math.sin(theta) * r;
        const isCore = r < sunRadius * 0.38;
        drawDot(sx, sy, isCore ? 2.1 : 1.55, isCore ? redAccent : dotMain);
      }

      // Sun outer corona ring of dots
      const coronaR = sunRadius * (1.28 + 0.04 * Math.sin(elapsedSec * 1.8));
      const coronaDots = 28;
      for (let i = 0; i < coronaDots; i++) {
        const a = (i / coronaDots) * Math.PI * 2 - elapsedSec * 0.12;
        drawDot(
          originX + Math.cos(a) * coronaR,
          originY + Math.sin(a) * coronaR,
          1.15,
          i % 4 === 0 ? redAccent : dotMuted
        );
      }

      // 4. Dotted orbital paths
      for (const planet of PLANETS) {
        const orbitR = maxOrbitR * planet.orbitRatio;
        const circumference = 2 * Math.PI * orbitR;
        const dotCount = Math.max(24, Math.floor(circumference / 9));
        for (let i = 0; i < dotCount; i++) {
          const a = (i / dotCount) * Math.PI * 2;
          drawDot(
            originX + Math.cos(a) * orbitR,
            originY + Math.sin(a) * orbitR,
            0.95,
            dotOrbit
          );
        }
      }

      // 5. Dotted asteroid belt between Mars & Jupiter
      for (const ast of asteroids) {
        const r = maxOrbitR * ast.orbitOffset;
        const a = ast.angle + elapsedSec * 0.032;
        drawDot(originX + Math.cos(a) * r, originY + Math.sin(a) * r, ast.size, dotMuted);
      }

      // 6. Dotted planets orbiting smoothly
      for (const planet of PLANETS) {
        const orbitR = maxOrbitR * planet.orbitRatio;
        const angle = planet.initialAngle + elapsedSec * planet.speed;
        const px = originX + Math.cos(angle) * orbitR;
        const py = originY + Math.sin(angle) * orbitR;

        // Subtle dotted planet disc
        drawDottedBody(
          px,
          py,
          planet.radiusDots,
          3.1,
          1.35,
          planet.isRedAccent ? redAccent : dotMain,
          planet.isRedAccent ? redAccent : dotMuted
        );

        // Earth's orbiting dotted Moon
        if (planet.hasMoon) {
          const moonR = planet.radiusDots + 7;
          const moonA = elapsedSec * 1.5;
          drawDot(
            px + Math.cos(moonA) * moonR,
            py + Math.sin(moonA) * moonR,
            1.4,
            dotMain
          );
        }

        // Saturn's tilted dotted ring
        if (planet.hasRing) {
          const ringPoints = 22;
          const rx = planet.radiusDots * 1.95;
          const ry = planet.radiusDots * 0.58;
          const tilt = -0.38;
          const cosT = Math.cos(tilt);
          const sinT = Math.sin(tilt);
          for (let i = 0; i < ringPoints; i++) {
            const ra = (i / ringPoints) * Math.PI * 2;
            const lx = Math.cos(ra) * rx;
            const ly = Math.sin(ra) * ry;
            const wx = px + lx * cosT - ly * sinT;
            const wy = py + lx * sinT + ly * cosT;
            drawDot(wx, wy, 1.15, i % 5 === 0 ? redAccent : dotMain);
          }
        }
      }

      if (!prefersReducedMotion) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
    };
  }, [theme]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 h-full w-full"
    />
  );
}
