import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Eye, Minus, Plus, SlidersHorizontal, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import type { PointingDirection } from "@/lib/device-orientation";
import { buildSkyScene, daylightAmount, locateObject, type SkyScene } from "@/lib/sky-scene";
import { useSky } from "@/lib/sky-store";
import {
  createProjector,
  directionOf,
  MAX_FOV,
  MIN_FOV,
  normalizeView,
  panView,
  zoomView,
  type Direction,
  type Point,
  type View,
} from "@/lib/sky-view";

interface Hit {
  key: string;
  x: number;
  y: number;
  r: number;
}

interface Size {
  w: number;
  h: number;
}

interface DrawOptions {
  view: View;
  size: Size;
  lines: boolean;
  labels: boolean;
  daylight: boolean;
  selected: { key: string; name: string; direction: Direction } | null;
}

const SELECTED_COLOR = "#ffc76b";
const TAP_TOLERANCE_PX = 6;
/** Sous cette intensité, une étoile noyée dans la lumière du jour n'est plus cliquable. */
const VISIBLE_ALPHA = 0.12;
const CARDINALS = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
const FAMILY_COLORS = {
  galaxie: "rgba(196,150,255,0.85)",
  amas: "rgba(255,236,168,0.85)",
  nebuleuse: "rgba(120,230,206,0.85)",
};

/** Place les étiquettes sans qu'elles se recouvrent : la première posée l'emporte. */
function createLabeler(ctx: CanvasRenderingContext2D) {
  const taken: [number, number, number, number][] = [];
  return (
    text: string,
    x: number,
    y: number,
    style: { font: string; color: string; align?: CanvasTextAlign; force?: boolean },
  ) => {
    ctx.font = style.font;
    ctx.textAlign = style.align ?? "center";
    const width = ctx.measureText(text).width;
    const left = ctx.textAlign === "center" ? x - width / 2 : x;
    const box: [number, number, number, number] = [left - 2, y - 11, left + width + 2, y + 3];
    const free = taken.every(
      ([l, t, r, b]) => box[2] < l || box[0] > r || box[3] < t || box[1] > b,
    );
    if (!free && !style.force) return;
    taken.push(box);
    ctx.fillStyle = style.color;
    ctx.fillText(text, x, y);
  };
}

function paintBackground(ctx: CanvasRenderingContext2D, { w, h }: Size, day: number) {
  const gradient = ctx.createLinearGradient(0, 0, 0, h);
  const [top, bottom] =
    day > 0.6
      ? ["#2f6ea8", "#9dc6e3"]
      : day > 0.05
        ? ["#0b1734", "#6b4a63"]
        : ["#03060f", "#0a1226"];
  gradient.addColorStop(0, top);
  gradient.addColorStop(1, bottom);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);
}

/** Dessine le ciel et renvoie les zones cliquables. */
function drawSky(ctx: CanvasRenderingContext2D, scene: SkyScene, options: DrawOptions): Hit[] {
  const { view, size, selected } = options;
  const { w, h } = size;
  const { project, horizon } = createProjector(view, w, h);
  const day = options.daylight ? daylightAmount(scene.sunAltitude) : 0;
  const night = 1 - day;
  const showStars = night > VISIBLE_ALPHA;
  const hits: Hit[] = [];
  const label = createLabeler(ctx);
  // L'objet choisi porte déjà son nom au-dessus du repère.
  const labels = (key: string) => options.labels && key !== selected?.key;
  const onScreen = (point: Point | null, margin: number): point is Point =>
    point !== null &&
    point[0] > -margin &&
    point[0] < w + margin &&
    point[1] > -margin &&
    point[1] < h + margin;
  const trace = (path: readonly Direction[]) => {
    let started = false;
    for (const direction of path) {
      const point = project(direction);
      if (!point) started = false;
      else if (started) ctx.lineTo(point[0], point[1]);
      else {
        ctx.moveTo(point[0], point[1]);
        started = true;
      }
    }
  };

  paintBackground(ctx, size, day);

  ctx.strokeStyle = "rgba(255,196,120,0.25)";
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 6]);
  ctx.beginPath();
  trace(scene.ecliptic);
  ctx.stroke();
  ctx.setLineDash([]);

  if (options.lines && showStars) {
    ctx.strokeStyle = `rgba(122,164,255,${0.34 * night})`;
    ctx.beginPath();
    for (const { lines } of scene.constellations) lines.forEach(trace);
    ctx.stroke();
  }

  // Les noms du système solaire passent d'abord : ce sont les plus recherchés.
  const solar = scene.solarSystem.flatMap((object) => {
    const point = object.altitude > -3 ? project(object.direction) : null;
    if (!onScreen(point, 60)) return [];
    const radius =
      object.kind === "sun"
        ? Math.max(10, (0.8 / view.fov) * h)
        : object.kind === "moon"
          ? Math.max(8, (0.47 / view.fov) * h)
          : Math.max(3.5, Math.min(9, 6 - object.magnitude));
    return [{ object, point, radius }];
  });
  for (const { object, point, radius } of solar) {
    if (labels(object.key)) {
      label(object.name, point[0], point[1] + radius + 14, {
        font: "600 11px 'IBM Plex Sans', sans-serif",
        color: "rgba(255,236,200,0.95)",
      });
    }
  }

  if (showStars) {
    const limit = view.fov > 80 ? 5 : view.fov > 40 ? 5.4 : 5.8;
    const zoom = Math.max(0.8, Math.min(2.6, 70 / view.fov));
    for (const star of scene.stars) {
      if (star.magnitude > limit || star.altitude < -2) continue;
      const point = project(star.direction);
      if (!onScreen(point, 20)) continue;
      const [x, y] = point;
      const radius = Math.max(0.5, (6.2 - star.magnitude) * 0.42 * zoom);
      ctx.fillStyle = star.color;
      ctx.globalAlpha = night * Math.min(1, (6.4 - star.magnitude) / 2.2);
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
      if (radius > 2.4) {
        ctx.globalAlpha = night * 0.25;
        ctx.beginPath();
        ctx.arc(x, y, radius * 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
      if (radius > 1.6) hits.push({ key: star.key, x, y, r: 12 });
      if (labels(star.key) && star.name && star.magnitude < 2.2 && star.altitude > 0) {
        ctx.globalAlpha = night * 0.85;
        label(star.name, x + radius + 4, y + 3, {
          font: "500 11px 'IBM Plex Sans', sans-serif",
          color: "rgb(226,235,255)",
          align: "left",
        });
      }
    }

    for (const object of scene.deepSky) {
      // Vue large : seuls les objets faciles, sinon la Voie lactée disparaît sous les symboles.
      if (object.altitude < -2 || (view.fov > 75 && object.magnitude > 7)) continue;
      const point = project(object.direction);
      if (!onScreen(point, 30)) continue;
      const [x, y] = point;
      const r = Math.max(4, Math.min(26, (object.sizeArcmin / 60) * (h / view.fov) * 0.9));
      ctx.globalAlpha = night * 0.95;
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = FAMILY_COLORS[object.family];
      ctx.beginPath();
      if (object.family === "galaxie") ctx.ellipse(x, y, r, r * 0.55, 0.5, 0, Math.PI * 2);
      else if (object.family === "nebuleuse") ctx.rect(x - r, y - r * 0.8, r * 2, r * 1.6);
      else {
        ctx.setLineDash([3, 3]);
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      if (labels(object.key) && object.altitude > 0 && (view.fov < 60 || object.magnitude < 6)) {
        label(object.label, x, y - r - 5, {
          font: "500 10px 'IBM Plex Mono', monospace",
          color: "rgba(210,224,255,0.8)",
        });
      }
      hits.push({ key: object.key, x, y, r: Math.max(14, r) });
    }

    if (options.lines && options.labels) {
      ctx.globalAlpha = night * 0.55;
      for (const { name, altitude, direction } of scene.constellations) {
        const point = altitude > 0 ? project(direction) : null;
        if (!onScreen(point, 0)) continue;
        label(name, point[0], point[1], {
          font: "500 11px 'IBM Plex Mono', monospace",
          color: "rgb(150,180,240)",
        });
      }
    }
    ctx.globalAlpha = 1;
  }

  for (const { object, point, radius } of solar) {
    const color =
      object.kind === "sun" ? "#ffd873" : object.kind === "moon" ? "#e8ecf5" : "#ffd0a0";
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = object.kind === "sun" ? 40 : 12;
    ctx.beginPath();
    ctx.arc(point[0], point[1], radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    hits.push({ key: object.key, x: point[0], y: point[1], r: Math.max(16, radius + 6) });
  }

  // Le sol masque ce qui n'est pas levé.
  ctx.beginPath();
  if (horizon.skyInside) ctx.rect(0, 0, w, h);
  ctx.arc(horizon.x, horizon.y, horizon.radius, 0, Math.PI * 2);
  ctx.fillStyle = day > 0.6 ? "rgba(24,34,40,0.94)" : "rgba(6,11,17,0.94)";
  ctx.fill("evenodd");
  ctx.beginPath();
  ctx.arc(horizon.x, horizon.y, horizon.radius, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(140,170,220,0.55)";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  CARDINALS.forEach((name, i) => {
    const point = project(directionOf(-2.5 * (view.fov / 100), i * 45));
    if (!onScreen(point, 0)) return;
    const main = i % 2 === 0;
    ctx.fillStyle = main ? "rgba(190,212,245,0.95)" : "rgba(160,190,235,0.6)";
    ctx.font = `600 ${main ? 14 : 11}px 'IBM Plex Mono', monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(name, point[0], point[1]);
    ctx.textBaseline = "alphabetic";
  });

  const zenith = project([0, 0, 1]);
  if (zenith) {
    ctx.strokeStyle = "rgba(140,170,220,0.4)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(zenith[0] - 7, zenith[1]);
    ctx.lineTo(zenith[0] + 7, zenith[1]);
    ctx.moveTo(zenith[0], zenith[1] - 7);
    ctx.lineTo(zenith[0], zenith[1] + 7);
    ctx.stroke();
  }

  // Le repère de la sélection reste visible de jour comme sous l'horizon.
  const marked = selected && project(selected.direction);
  if (selected && marked) {
    const [x, y] = marked;
    ctx.strokeStyle = SELECTED_COLOR;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 16, 0, Math.PI * 2);
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      ctx.moveTo(x + dx * 16, y + dy * 16);
      ctx.lineTo(x + dx * 24, y + dy * 24);
    }
    ctx.stroke();
    label(selected.name, x, y - 30, {
      font: "600 12px 'IBM Plex Sans', sans-serif",
      color: SELECTED_COLOR,
      force: true,
    });
  }
  return hits;
}

export function SkyCanvas({ pointing }: { pointing: PointingDirection | null }) {
  const sky = useSky();
  const { date, location, selected, select, target, setTarget } = sky;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [view, setView] = useState<View>({ az: 180, alt: 35, fov: 100 });
  const [size, setSize] = useState<Size>({ w: 0, h: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const hitsRef = useRef<Hit[]>([]);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const tapRef = useRef<{ x: number; y: number } | null>(null);
  const followsPhone = pointing?.azimuth != null;

  const scene = useMemo(() => buildSkyScene(date, location), [date, location]);
  const selection = useMemo(() => {
    const found = selected ? locateObject(selected, date, location) : null;
    return (
      found && {
        key: found.object.key,
        name: found.object.name,
        direction: directionOf(found.alt, found.az),
      }
    );
  }, [selected, date, location]);
  const isDay = daylightAmount(scene.sunAltitude) > 1 - VISIBLE_ALPHA;

  // Cible demandée depuis une autre page : on centre la vue dessus.
  useEffect(() => {
    if (!target) return;
    const found = locateObject(target, date, location);
    if (found) {
      // Sur téléphone, la fiche occupe le bas de l'écran : on centre dans la partie libre.
      const height = canvasRef.current?.clientHeight || 1;
      const narrow = window.matchMedia("(max-width: 639px)").matches;
      setView((v) =>
        panView(
          normalizeView({ az: found.az, alt: found.alt, fov: Math.min(v.fov, 50) }),
          0,
          narrow ? -height * 0.2 : 0,
          height,
        ),
      );
      select(target);
    }
    setTarget(null);
  }, [target, date, location, select, setTarget]);

  useEffect(() => {
    if (!pointing) return;
    setView((v) => normalizeView({ ...v, az: pointing.azimuth ?? v.az, alt: pointing.altitude }));
  }, [pointing]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const measure = () => setSize({ w: canvas.clientWidth, h: canvas.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    measure();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !size.w || !size.h) return;
    const frame = requestAnimationFrame(() => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const [width, height] = [Math.round(size.w * ratio), Math.round(size.h * ratio)];
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      hitsRef.current = drawSky(ctx, scene, {
        view,
        size,
        selected: selection,
        lines: sky.showLines,
        labels: sky.showLabels,
        daylight: sky.showDaylight,
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [scene, view, size, selection, sky.showLines, sky.showLabels, sky.showDaylight]);

  const zoomAt = useCallback((factor: number, at?: { x: number; y: number }) => {
    const { w, h } = sizeRef.current;
    if (!w || !h) return;
    setView((v) => zoomView(v, factor, at ?? { x: w / 2, y: h / 2 }, w, h));
  }, []);

  // React n'attache la molette qu'en mode passif, qui ne peut pas bloquer le défilement.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1;
      const rect = canvas.getBoundingClientRect();
      zoomAt(Math.exp(event.deltaY * unit * 0.0015), {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  const localPoint = (event: React.PointerEvent) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  /** Milieu et écartement des doigts posés. */
  const gesture = () => {
    const [a, b] = [...pointersRef.current.values()];
    if (!a) return null;
    if (!b) return { x: a.x, y: a.y, spread: 0 };
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, spread: Math.hypot(a.x - b.x, a.y - b.y) };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = localPoint(event);
    pointersRef.current.set(event.pointerId, point);
    tapRef.current = pointersRef.current.size === 1 ? point : null;
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pointersRef.current.has(event.pointerId)) return;
    const before = gesture();
    const point = localPoint(event);
    pointersRef.current.set(event.pointerId, point);
    const after = gesture();
    if (!before || !after) return;
    const tap = tapRef.current;
    if (tap) {
      if (Math.hypot(point.x - tap.x, point.y - tap.y) <= TAP_TOLERANCE_PX) return;
      tapRef.current = null;
    }
    if (before.spread > 0 && after.spread > 0) zoomAt(before.spread / after.spread, after);
    if (!followsPhone) {
      setView((v) => panView(v, after.x - before.x, after.y - before.y, sizeRef.current.h));
    }
  };

  const onPointerEnd = (event: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(event.pointerId);
    const tap = tapRef.current;
    tapRef.current = null;
    if (!tap || event.type === "pointercancel") return;
    const nearest = hitsRef.current
      .map((hit) => ({ hit, distance: Math.hypot(hit.x - tap.x, hit.y - tap.y) }))
      .filter(({ hit, distance }) => distance < hit.r)
      .sort((a, b) => a.distance - b.distance)[0];
    select(nearest?.hit.key ?? null);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const step = size.h / 10;
    const moves: Record<string, () => void> = {
      ArrowLeft: () => setView((v) => panView(v, step, 0, size.h)),
      ArrowRight: () => setView((v) => panView(v, -step, 0, size.h)),
      ArrowUp: () => setView((v) => panView(v, 0, step, size.h)),
      ArrowDown: () => setView((v) => panView(v, 0, -step, size.h)),
      "+": () => zoomAt(0.8),
      "=": () => zoomAt(0.8),
      "-": () => zoomAt(1.25),
      Escape: () => select(null),
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    move();
  };

  return (
    <div className="absolute inset-0 overflow-hidden">
      <canvas
        ref={canvasRef}
        tabIndex={0}
        role="application"
        aria-label="Carte du ciel interactive. Flèches pour se déplacer, plus et moins pour zoomer. La page Explorer liste les mêmes objets."
        className="h-full w-full cursor-grab touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onKeyDown={onKeyDown}
      />

      <p className="pointer-events-none absolute bottom-[6.5rem] left-4 font-mono text-[11px] uppercase tracking-widest text-white/70 [text-shadow:0_1px_3px_rgb(0_0_0/0.8)] sm:bottom-4 sm:left-[404px]">
        {Math.round(view.az) % 360}° az · {Math.round(view.alt)}° h
        <span className="hidden sm:inline"> · champ {Math.round(view.fov)}°</span>
      </p>

      {isDay && sky.showDaylight && (
        <div className="glass absolute left-1/2 top-28 z-10 flex w-max max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-2 rounded-full py-1 pl-3 pr-1 text-xs sm:top-20">
          <Sun className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
          Il fait jour, les étoiles sont noyées dans la lumière.
          <Button size="sm" variant="secondary" className="h-7" onClick={sky.toggleDaylight}>
            <Eye className="size-3.5" aria-hidden="true" /> Les voir
          </Button>
        </div>
      )}

      <div className="glass absolute bottom-[6.5rem] right-3 z-10 flex flex-col rounded-xl p-1 sm:bottom-3">
        <Popover>
          <PopoverTrigger asChild>
            <Button size="icon" variant="ghost" aria-label="Réglages d'affichage">
              <SlidersHorizontal className="size-4" aria-hidden="true" />
            </Button>
          </PopoverTrigger>
          <PopoverContent side="left" align="end" className="w-64 space-y-3">
            <p className="text-sm font-medium">Affichage</p>
            {(
              [
                ["lines", "Lignes des constellations", sky.showLines, sky.toggleLines],
                ["labels", "Noms des objets", sky.showLabels, sky.toggleLabels],
                ["daylight", "Lumière du jour", sky.showDaylight, sky.toggleDaylight],
              ] as const
            ).map(([id, text, checked, toggle]) => (
              <div key={id} className="flex items-center justify-between gap-3">
                <Label htmlFor={`sky-${id}`} className="text-sm font-normal">
                  {text}
                </Label>
                <Switch id={`sky-${id}`} checked={checked} onCheckedChange={toggle} />
              </div>
            ))}
          </PopoverContent>
        </Popover>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Zoom avant"
          disabled={view.fov <= MIN_FOV}
          onClick={() => zoomAt(0.7)}
        >
          <Plus className="size-4" aria-hidden="true" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Zoom arrière"
          disabled={view.fov >= MAX_FOV}
          onClick={() => zoomAt(1 / 0.7)}
        >
          <Minus className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
