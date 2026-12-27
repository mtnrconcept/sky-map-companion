import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { parsePrefs, type ObservingLocation } from "@/lib/sky-prefs";

export const DEFAULT_LOCATION: ObservingLocation = {
  name: "Paris",
  latitude: 48.8566,
  longitude: 2.3522,
  timeZone: "Europe/Paris",
};

/** Voyage dans le temps permis par les curseurs, en minutes : de −12 heures à +3 jours. */
export const TIME_RANGE = { min: -720, max: 4320, step: 10 } as const;

export type GeoStatus = "idle" | "pending" | "ok" | "denied" | "unavailable";

interface SkyState {
  location: ObservingLocation;
  setLocation: (l: ObservingLocation) => void;
  geolocate: () => void;
  geoStatus: GeoStatus;
  date: Date;
  offsetMinutes: number;
  setOffsetMinutes: (m: number) => void;
  live: boolean;
  resetToNow: () => void;
  nightMode: boolean;
  toggleNightMode: () => void;
  selected: string | null;
  select: (id: string | null) => void;
  target: string | null;
  setTarget: (id: string | null) => void;
  showLines: boolean;
  toggleLines: () => void;
  showLabels: boolean;
  toggleLabels: () => void;
  /** Ciel éclairé par le Soleil ; désactivé, les étoiles restent visibles en plein jour. */
  showDaylight: boolean;
  toggleDaylight: () => void;
}

const SkyContext = createContext<SkyState | null>(null);

const STORAGE_KEY = "carte-du-ciel:prefs";

export function SkyProvider({
  renderedAt,
  children,
}: {
  /** Instant du premier rendu, le même côté serveur et navigateur. */
  renderedAt: number;
  children: ReactNode;
}) {
  const [location, setLocationState] = useState<ObservingLocation>(DEFAULT_LOCATION);
  const [nightMode, setNightMode] = useState(false);
  const [showLines, setShowLines] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [showDaylight, setShowDaylight] = useState(true);
  const [offsetMinutes, setOffsetMinutes] = useState(0);
  const [now, setNow] = useState(() => new Date(renderedAt));
  const [selected, setSelected] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [geoStatus, setGeoStatus] = useState<GeoStatus>("idle");
  const hydrated = useRef(false);

  useEffect(() => {
    const p = parsePrefs(window.localStorage.getItem(STORAGE_KEY));
    if (p.location) setLocationState(p.location);
    if (p.nightMode !== undefined) setNightMode(p.nightMode);
    if (p.showLines !== undefined) setShowLines(p.showLines);
    if (p.showLabels !== undefined) setShowLabels(p.showLabels);
    if (p.showDaylight !== undefined) setShowDaylight(p.showDaylight);
    hydrated.current = true;
  }, []);

  useEffect(() => {
    if (!hydrated.current) return;
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ location, nightMode, showLines, showLabels, showDaylight }),
    );
  }, [location, nightMode, showLines, showLabels, showDaylight]);

  useEffect(() => {
    setNow(new Date());
    const t = window.setInterval(() => setNow(new Date()), 15000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("night", nightMode);
  }, [nightMode]);

  const setLocation = useCallback((next: ObservingLocation) => {
    setLocationState(next);
    setGeoStatus("idle");
  }, []);

  const geolocate = useCallback(() => {
    if (!navigator.geolocation) {
      setGeoStatus("unavailable");
      return;
    }
    setGeoStatus("pending");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocationState({
          name: "Ma position",
          latitude: Number(p.coords.latitude.toFixed(4)),
          longitude: Number(p.coords.longitude.toFixed(4)),
        });
        setGeoStatus("ok");
      },
      (error) => setGeoStatus(error.code === error.PERMISSION_DENIED ? "denied" : "unavailable"),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 },
    );
  }, []);

  const date = useMemo(() => new Date(now.getTime() + offsetMinutes * 60000), [now, offsetMinutes]);

  const value: SkyState = {
    location,
    setLocation,
    geolocate,
    geoStatus,
    date,
    offsetMinutes,
    setOffsetMinutes,
    live: offsetMinutes === 0,
    resetToNow: () => setOffsetMinutes(0),
    nightMode,
    toggleNightMode: () => setNightMode((v) => !v),
    selected,
    select: setSelected,
    target,
    setTarget,
    showLines,
    toggleLines: () => setShowLines((v) => !v),
    showLabels,
    toggleLabels: () => setShowLabels((v) => !v),
    showDaylight,
    toggleDaylight: () => setShowDaylight((v) => !v),
  };

  return <SkyContext.Provider value={value}>{children}</SkyContext.Provider>;
}

export function useSky(): SkyState {
  const ctx = useContext(SkyContext);
  if (!ctx) throw new Error("useSky doit être utilisé dans SkyProvider");
  return ctx;
}
