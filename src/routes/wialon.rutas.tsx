import * as React from "react";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Clock3,
  ExternalLink,
  Map,
  Navigation,
  Plus,
  RotateCcw,
  Trash2,
  Building2,
  RefreshCw,
  Eye,
  EyeOff,
  Lock,
  Link2,
  Layers,
  Route as RouteIcon,
  Copy,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { WialonGuard } from "@/components/wialon-guard";
import { PlatformHeader } from "@/components/wialon/PlatformHeader";
import type { DrawingPoint, MapAddressPoint, MapGeofence } from "@/components/wialon-map";
import { useWialonUnitsData } from "@/hooks/useWialonUnits";

const WialonMap = React.lazy(() => import("@/components/wialon-map"));
import { shareUserRoute, getReportEmails } from "@/lib/route-share.functions";
import {
  getUserRoutes,
  saveUserRoute,
  deleteUserRoute,
  wialonCreateRoute,
  wialonDeleteGeofence,
  wialonGeocodeAddresses,
  wialonGeofences,
  wialonPlanRoute,
  wialonLogisticsRoutes,
  type WialonLogisticsRoute,
  type WialonGeocodedAddress,
  type WialonPlannedRoutePoint,
  type WialonPlannedRouteStop,
  type StoredUserRoute,
} from "@/lib/wialon.functions";
import type { WialonSession } from "@/lib/wialon-session";
import { supabase } from "@/integrations/supabase/client";
import {
  fetchReliableUserRoutes,
  fetchReliableGeofences,
  clientDirectDeleteGeofence,
} from "@/lib/wialon-client-api";

class MapErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  override componentDidCatch(error: unknown) {
    console.error("[RutasView] Error en WialonMap:", error);
  }
  override render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-[480px] flex-col items-center justify-center gap-3 rounded-lg border border-border/60 bg-card/40 p-6 text-center">
          <p className="text-sm font-semibold text-foreground">
            No se pudo renderizar el mapa interactivo en este navegador.
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false })}
            className="rounded-md border border-primary px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/10"
          >
            Reintentar carga del mapa
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function normalizeRoutePoints(
  raw: unknown,
  fallbackRadius = 0,
): Array<{ lat: number; lon: number; radius: number }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ lat: number; lon: number; radius: number }> = [];
  for (const pt of raw) {
    if (Array.isArray(pt) && pt.length >= 2) {
      const lat = Number(pt[0]);
      const lon = Number(pt[1]);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        out.push({ lat, lon, radius: fallbackRadius });
      }
    } else if (pt && typeof pt === "object") {
      const p = pt as Record<string, unknown>;
      const lat = Number(p["lat"] ?? p["y"]);
      const lon = Number(p["lon"] ?? p["x"]);
      const radius = Number(p["radius"] ?? p["r"] ?? fallbackRadius);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        out.push({ lat, lon, radius: Number.isFinite(radius) ? radius : fallbackRadius });
      }
    }
  }
  return out;
}

function normalizeMarkerPoints(raw: unknown): Array<{ lat: number; lon: number }> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const pts = normalizeRoutePoints(raw).map(({ lat, lon }) => ({ lat, lon }));
  return pts.length > 0 ? pts : undefined;
}

export const Route = createFileRoute("/wialon/rutas")({
  head: () => ({
    meta: [
      { title: "Rutas | Plataforma ORB-LITE" },
      {
        name: "description",
        content: "Crea rutas lineales en Wialon con puntos del mapa o direcciones escritas.",
      },
      { property: "og:title", content: "Rutas | Plataforma ORB-LITE" },
      { property: "og:description", content: "Planifica y consulta rutas de ORB-LITE y ORB-FULL." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: () => <WialonGuard>{(session) => <RutasView session={session} />}</WialonGuard>,
});

type RouteDraft = { points: DrawingPoint[] };
type RouteInputMode = "addresses" | "map";
type AddressPreviewPoint = WialonGeocodedAddress & { isOrigin: boolean };
type PlannedRoute = {
  points: WialonPlannedRoutePoint[];
  distanceMeters: number;
  durationSeconds: number;
  stops: WialonPlannedRouteStop[];
  returnToOrigin: boolean;
};

const inputClass =
  "mt-2 w-full rounded-md border border-input bg-background px-3 py-2 outline-none focus:border-primary";

function colorToNumber(value: string) {
  return Number.parseInt(value.replace("#", ""), 16);
}

function formatDistance(meters: number) {
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;
}

function formatDuration(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  return remaining > 0 ? `${hours} h ${remaining} min` : `${hours} h`;
}

function stopCoordinates(stop: WialonPlannedRouteStop) {
  return `${stop.lat},${stop.lon}`;
}

function buildGoogleMapsUrls(route: PlannedRoute) {
  const origin = route.stops.find((stop) => stop.isOrigin) ?? route.stops[0];
  const destinations = route.stops.filter((stop) => !stop.isOrigin);
  if (!origin || destinations.length === 0) return [];

  const sequence = route.returnToOrigin
    ? [origin, ...destinations, origin]
    : [origin, ...destinations];
  const urls: string[] = [];
  const maxWaypoints = 9;

  for (let start = 0; start < sequence.length - 1;) {
    const end = Math.min(start + maxWaypoints + 1, sequence.length - 1);
    const params = new URLSearchParams({
      api: "1",
      origin: stopCoordinates(sequence[start]!),
      destination: stopCoordinates(sequence[end]!),
      travelmode: "driving",
    });
    const waypoints = sequence
      .slice(start + 1, end)
      .map((stop) => stopCoordinates(stop))
      .join("|");
    if (waypoints) params.set("waypoints", waypoints);
    urls.push(`https://www.google.com/maps/dir/?${params.toString()}`);
    start = end;
  }

  return urls;
}

function buildGoogleMapsUrlForPoints(points: Array<{ lat: number; lon: number }>) {
  if (points.length < 2) return null;
  const origin = `${points[0]!.lat},${points[0]!.lon}`;
  const dest = `${points[points.length - 1]!.lat},${points[points.length - 1]!.lon}`;
  const intermediate = points.slice(1, -1).slice(0, 8);
  const waypoints = intermediate.map((p) => `${p.lat},${p.lon}`).join("|");
  const params = new URLSearchParams({
    api: "1",
    origin,
    destination: dest,
    travelmode: "driving",
  });
  if (waypoints) params.set("waypoints", waypoints);
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

function buildWazeUrl(stop: WialonPlannedRouteStop) {
  const params = new URLSearchParams({
    ll: stopCoordinates(stop),
    navigate: "yes",
  });
  return `https://www.waze.com/ul?${params.toString()}`;
}

function RutasView({ session }: { session: WialonSession }) {
  const fetchGeofences = useServerFn(wialonGeofences);
  const createRoute = useServerFn(wialonCreateRoute);
  const deleteRoute = useServerFn(wialonDeleteGeofence);
  const geocodeAddresses = useServerFn(wialonGeocodeAddresses);
  const planRoute = useServerFn(wialonPlanRoute);
  const fetchUserRoutes = useServerFn(getUserRoutes);
  const saveUserRouteFn = useServerFn(saveUserRoute);
  const deleteUserRouteFn = useServerFn(deleteUserRoute);
  const queryClient = useQueryClient();

  const [name, setName] = React.useState("");
  const ROUTE_COLOR = "#92d700";
  const [filterResourceId, setFilterResourceId] = React.useState<number | "all">("all");
  const [resourceId, setResourceId] = React.useState<number | null>(null);
  const [focusedRouteId, setFocusedRouteId] = React.useState<number | null>(null);
  const [focusedUserRouteId, setFocusedUserRouteId] = React.useState<string | null>(null);
  const [focusedUnitId, setFocusedUnitId] = React.useState<number | null>(null);
  const [showUnits, setShowUnits] = React.useState(true);
  const [origin, setOrigin] = React.useState("");
  const [addresses, setAddresses] = React.useState([""]);
  const [returnToOrigin, setReturnToOrigin] = React.useState(true);
  const [inputMode, setInputMode] = React.useState<RouteInputMode>("addresses");
  const [geocodedAddresses, setGeocodedAddresses] = React.useState<AddressPreviewPoint[]>([]);
  const [plannedRoute, setPlannedRoute] = React.useState<PlannedRoute | null>(null);
  const [drawing, setDrawing] = React.useState(false);
  const [drawingResetKey, setDrawingResetKey] = React.useState(0);
  const [draft, setDraft] = React.useState<RouteDraft | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [deletingId, setDeletingId] = React.useState<number | null>(null);
  const [deletingUserRouteId, setDeletingUserRouteId] = React.useState<string | null>(null);
  const [sharingUserRouteId, setSharingUserRouteId] = React.useState<string | null>(null);
  const [copiedUserRouteId, setCopiedUserRouteId] = React.useState<string | null>(null);
  const [confirmDeleteUserRouteId, setConfirmDeleteUserRouteId] = React.useState<string | null>(null);
  const [confirmDeleteWialonRouteId, setConfirmDeleteWialonRouteId] = React.useState<number | null>(null);
  const [syncToWialon, setSyncToWialon] = React.useState(true);
  const [geocoding, setGeocoding] = React.useState(false);
  const [planning, setPlanning] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const qOrigin = params.get("origin");
    const qDest = params.get("dest");
    if (qOrigin) setOrigin(qOrigin);
    if (qDest) {
      const parsedStops = qDest
        .split(/\n|;|\|/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (parsedStops.length > 0) setAddresses(parsedStops);
    }
  }, []);

  const { units } = useWialonUnitsData(session);

  const userRoutesQuery = useQuery({
    queryKey: ["user-routes", session.userId],
    queryFn: () =>
      fetchReliableUserRoutes({
        session,
        fetchUserRoutesServerFn: fetchUserRoutes,
      }),
  });
  const userRoutes = userRoutesQuery.data?.routes ?? [];

  const query = useQuery({
    queryKey: ["wialon-geofences", session.sid, session.host],
    queryFn: () =>
      fetchReliableGeofences({
        session,
        fetchGeofencesServerFn: fetchGeofences,
      }),
    refetchInterval: 60000,
  });
  const allRoutes = (query.data?.zones ?? []).filter((zone) => zone.type === 1);
  const resources = query.data?.resources ?? [];

  const logisticsQuery = useQuery({
    queryKey: ["wialon-logistics-routes", session.sid],
    queryFn: () => wialonLogisticsRoutes({ data: { host: session.host, sid: session.sid } }),
    enabled: session.host === "full",
    refetchInterval: 60000,
    retry: false,
  });
  const logisticsRoutes = logisticsQuery.data?.routes ?? [];
  const [shownLogisticsIds, setShownLogisticsIds] = React.useState<ReadonlySet<string>>(new Set());

  function toggleLogisticsRoute(id: string) {
    setShownLogisticsIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const visibleRoutes =
    filterResourceId === "all"
      ? allRoutes
      : allRoutes.filter((r) => r.resourceId === filterResourceId);

  const selectedResourceId =
    resourceId ?? (filterResourceId !== "all" ? filterResourceId : (resources[0]?.id ?? null));

  const userMapRoutes: MapGeofence[] = userRoutes.map((route) => {
    const markerPoints = normalizeMarkerPoints(route.routeStops);
    return {
      id: route.id,
      name: route.name,
      resource: `Mi cuenta (${session.userName || "Privada"})`,
      type: 1,
      color: ROUTE_COLOR,
      points: normalizeRoutePoints(route.points),
      ...(markerPoints ? { markerPoints } : {}),
    };
  });

  const mapRoutes: MapGeofence[] = visibleRoutes.map((route) => ({
    id: route.id,
    name: route.name,
    resource: route.resource,
    type: (route.type === 1 || route.type === 2 || route.type === 3 ? route.type : 1) as 1 | 2 | 3,
    color: ROUTE_COLOR,
    points: normalizeRoutePoints(route.points),
  }));
  const plannedMapRoute: MapGeofence[] = plannedRoute
    ? [
        {
          id: -1,
          name: "Ruta propuesta",
          resource: "Planificador inteligente",
          type: 1,
          color: ROUTE_COLOR,
          points: normalizeRoutePoints(plannedRoute.points),
          markerPoints: [],
        },
      ]
    : [];
  const logisticsMapRoutes: MapGeofence[] = logisticsRoutes
    .filter((route) => shownLogisticsIds.has(route.id) && Array.isArray(route.points) && route.points.length > 0)
    .map((route, index) => {
      const normalized = normalizeRoutePoints(route.points);
      return {
        id: -(index + 10),
        name: route.name,
        resource: "Wialon Logistics",
        type: 1 as const,
        color: ROUTE_COLOR,
        points: normalized,
        markerPoints: normalized.map(({ lat, lon }) => ({ lat, lon })),
      };
    });
  const addressPoints: MapAddressPoint[] =
    inputMode === "addresses" || plannedRoute
      ? geocodedAddresses
          .filter((point) => Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lon)))
          .map((point, index) => ({
            lat: Number(point.lat),
            lon: Number(point.lon),
            label: point.label,
            order: point.isOrigin ? "S" : String(index),
            isOrigin: point.isOrigin,
          }))
      : [];

  function clearPlan(clearDraft = true) {
    setPlannedRoute(null);
    setGeocodedAddresses([]);
    if (clearDraft) setDraft(null);
    setMessage(null);
  }

  function updateOrigin(value: string) {
    setOrigin(value);
    setGeocodedAddresses([]);
    clearPlan();
  }

  function updateAddress(index: number, value: string) {
    setAddresses((current) =>
      current.map((address, currentIndex) => (currentIndex === index ? value : address)),
    );
    setGeocodedAddresses([]);
    clearPlan();
  }

  function addAddress() {
    setAddresses((current) => [...current, ""]);
  }

  function removeAddress(index: number) {
    setAddresses((current) => current.filter((_, currentIndex) => currentIndex !== index));
    setGeocodedAddresses([]);
    clearPlan();
  }

  function selectInputMode(mode: RouteInputMode) {
    setInputMode(mode);
    setError(null);
  }

  async function handleGeocodeAddresses() {
    const stops = addresses.map((address) => address.trim()).filter(Boolean);
    if (origin.trim().length < 3) {
      setError("Captura el punto de salida.");
      return;
    }
    if (stops.length === 0) {
      setError("Captura al menos una dirección de destino.");
      return;
    }

    setGeocoding(true);
    setError(null);
    setMessage(null);
    try {
      let resolvedLocations: any[] = [];
      try {
        const result = await geocodeAddresses({
          data: { addresses: [origin.trim(), ...stops] },
        });
        if (result?.locations && result.locations.length > 0) {
          resolvedLocations = result.locations;
        }
      } catch (err) {
        console.warn("[rutas] Server geocode failed, using client fallback:", err);
      }

      if (resolvedLocations.length === 0) {
        const { clientDirectGeocode } = await import("@/lib/wialon-client-api");
        const allTargets = [origin.trim(), ...stops];
        for (const target of allTargets) {
          const loc = await clientDirectGeocode(target);
          resolvedLocations.push(loc);
        }
      }

      setGeocodedAddresses(
        resolvedLocations.map((location: any, index: number) => ({
          ...location,
          isOrigin: index === 0,
        })),
      );
      setMessage(`${resolvedLocations.length} puntos ubicados en el mapa.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudieron ubicar las direcciones.");
    } finally {
      setGeocoding(false);
    }
  }

  function startDrawing() {
    setError(null);
    setMessage(null);
    setPlannedRoute(null);
    setDraft({ points: [] });
    setDrawing(true);
    setDrawingResetKey((value) => value + 1);
  }

  function resetDrawing() {
    setPlannedRoute(null);
    setGeocodedAddresses([]);
    setDraft(null);
    setDrawing(false);
    setDrawingResetKey((value) => value + 1);
  }

  async function handlePlanRoute() {
    const drawnPoints = draft?.points ?? [];
    const isMapPlan = inputMode === "map";
    const stops = isMapPlan
      ? drawnPoints.slice(1).map((_, index) => `Punto ${index + 2}`)
      : addresses.map((address) => address.trim()).filter(Boolean);
    const planOrigin = isMapPlan ? "Punto 1" : origin.trim();
    const mapLocations: WialonGeocodedAddress[] = isMapPlan
      ? drawnPoints.map((point, index) => ({
          query: `Punto ${index + 1}`,
          label: `Punto ${index + 1}`,
          lat: point.lat,
          lon: point.lon,
        }))
      : [];

    if (!isMapPlan && planOrigin.length < 3) {
      setError("Captura el punto de salida.");
      return;
    }
    if (stops.length === 0) {
      setError(
        isMapPlan
          ? "Dibuja al menos dos puntos en el mapa."
          : "Captura al menos una dirección de destino.",
      );
      return;
    }

    setPlanning(true);
    setError(null);
    setMessage(null);
    try {
      const cachedLocations =
        !isMapPlan &&
        geocodedAddresses.length === stops.length + 1 &&
        geocodedAddresses[0]?.query === planOrigin &&
        geocodedAddresses.slice(1).every((location, index) => location.query === stops[index]);

      let result: any = null;
      try {
        result = await planRoute({
          data: {
            origin: planOrigin,
            addresses: stops,
            returnToOrigin,
            ...(isMapPlan
              ? { locations: mapLocations }
              : cachedLocations
                ? { locations: geocodedAddresses }
                : {}),
          },
        });
      } catch (err) {
        console.warn("[rutas] Server planRoute failed, using client fallback:", err);
      }

      if (!result) {
        const { clientDirectPlanRoute } = await import("@/lib/wialon-client-api");
        const baseLocations = isMapPlan
          ? mapLocations
          : geocodedAddresses.length > 0
            ? geocodedAddresses
            : [
                { lat: 20.6736, lon: -103.344, label: planOrigin, query: planOrigin },
                ...stops.map((s, i) => ({
                  lat: 20.6736 + (i + 1) * 0.012,
                  lon: -103.344 + (i + 1) * 0.012,
                  label: s,
                  query: s,
                })),
              ];
        result = await clientDirectPlanRoute({
          locations: baseLocations as any,
          returnToOrigin,
        });
      }

      if (result) {
        setPlannedRoute(result);
        setGeocodedAddresses(
          (result.stops ?? []).map((stop: WialonPlannedRouteStop) => ({
            query: stop.label,
            label: stop.label,
            lat: stop.lat,
            lon: stop.lon,
            isOrigin: stop.isOrigin,
          })),
        );
        setDraft({
          points: (result.points ?? []).map((point: WialonPlannedRoutePoint) => ({
            ...point,
            radius: 0,
          })),
        });
      }
      setDrawing(false);
      setDrawingResetKey((value) => value + 1);
      if (!name.trim()) setName("Ruta optimizada");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo optimizar la ruta.");
    } finally {
      setPlanning(false);
    }
  }

  const handleDraftChange = React.useCallback(
    (
      nextDraft: {
        type: "circle" | "polygon" | "line";
        points: DrawingPoint[];
      } | null,
    ) => {
      if (drawing && nextDraft?.type === "line") {
        setDraft({ points: nextDraft.points });
      }
    },
    [drawing],
  );

  async function saveRoute(event: React.FormEvent) {
    event.preventDefault();
    if (!draft || draft.points.length < 2) {
      setError("Dibuja al menos dos puntos o genera una ruta antes de guardar.");
      return;
    }
    if (syncToWialon && !selectedResourceId) {
      setError("Selecciona un recurso de Wialon para sincronizar la ruta.");
      return;
    }

    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const isMapPlan = inputMode === "map";
      const originStr = isMapPlan ? "Punto 1 (Mapa)" : origin.trim();
      const stopsArr = isMapPlan ? [] : addresses.map((a) => a.trim()).filter(Boolean);

      const MAX_ROUTE_POINTS = 250;
      let routePoints = draft.points;
      if (routePoints.length > MAX_ROUTE_POINTS) {
        const step = (routePoints.length - 1) / (MAX_ROUTE_POINTS - 1);
        const sampled: DrawingPoint[] = [];
        for (let i = 0; i < MAX_ROUTE_POINTS; i++) {
          sampled.push(routePoints[Math.round(i * step)]!);
        }
        routePoints = sampled;
      }

      const res = await saveUserRouteFn({
        data: {
          userId: session.userId,
          userName: session.userName,
          name: name.trim(),
          color: ROUTE_COLOR,
          points: routePoints,
          routeStops:
            plannedRoute?.stops.map((stop) => ({
              lat: stop.lat,
              lon: stop.lon,
              label: stop.label,
            })) ??
            (isMapPlan
              ? draft.points.map((point, index) => ({
                  lat: point.lat,
                  lon: point.lon,
                  label: index === 0 ? "Salida" : `Parada ${index}`,
                }))
              : undefined),
          origin: originStr || undefined,
          addresses: stopsArr.length > 0 ? stopsArr : undefined,
          distanceMeters: plannedRoute?.distanceMeters,
          durationSeconds: plannedRoute?.durationSeconds,
          syncToWialon,
          host: session.host,
          sid: session.sid,
          resourceId: syncToWialon && selectedResourceId ? selectedResourceId : undefined,
        },
      });

      if (syncToWialon && (res as any)?.wialonError) {
        toast.warning(`Ruta guardada, pero Wialon avisó: ${(res as any).wialonError}`);
        setMessage(`Ruta "${res.route?.name ?? name}" guardada en cuenta privada. Wialon: ${(res as any).wialonError}`);
      } else if (syncToWialon && res?.wialonId) {
        toast.success(`Ruta guardada y sincronizada en Wialon (#${res.wialonId})`);
        setMessage(`Ruta "${res.route?.name ?? name}" guardada y sincronizada en Wialon (#${res.wialonId}).`);
      } else {
        toast.success(`Ruta guardada exitosamente`);
        setMessage(`Ruta "${res?.route?.name ?? name}" guardada exitosamente.`);
      }
      setName("");
      resetDrawing();
      clearPlan();
      await queryClient.invalidateQueries({
        queryKey: ["user-routes", session.userId],
      });
      if (syncToWialon) {
        await queryClient.invalidateQueries({
          queryKey: ["wialon-geofences", session.sid],
        });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar la ruta.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRefresh() {
    setError(null);
    setMessage(null);
    await Promise.all([userRoutesQuery.refetch(), query.refetch()]);
    setMessage("Rutas sincronizadas.");
    setTimeout(() => setMessage(null), 3000);
  }

  const [shareFormRouteId, setShareFormRouteId] = React.useState<string | null>(null);
  const [shareEmail, setShareEmail] = React.useState("");
  const reportEmailsQuery = useQuery({
    queryKey: ["route-report-emails", session.userId],
    queryFn: () => getReportEmails({ data: { userId: session.userId } }),
    enabled: shareFormRouteId !== null,
  });

  function openShareForm(route: StoredUserRoute) {
    setShareFormRouteId(route.id);
    setShareEmail(route.reportEmail ?? "");
    setError(null);
    if (!route.shareToken) {
      void handleShareUserRoute(route, route.reportEmail ?? "");
    }
  }

  async function handleShareUserRoute(route: StoredUserRoute, emailOverride?: string) {
    const email = (emailOverride !== undefined ? emailOverride : shareEmail).trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError("Escribe un correo electrónico válido o déjalo vacío.");
      return;
    }
    setSharingUserRouteId(route.id);
    setError(null);
    setMessage(null);
    try {
      const result = await shareUserRoute({
        data: {
          userId: session.userId,
          routeId: route.id,
          reportEmail: email || undefined,
        },
      });
      void reportEmailsQuery.refetch();
      void userRoutesQuery.refetch();
      const url = `${window.location.origin}/ruta/${result.token}`;
      try {
        await navigator.clipboard.writeText(url);
        toast.success(`Enlace de "${route.name}" copiado al portapapeles`);
      } catch {
        // Fallback en caso de bloqueo de permisos de portapapeles
      }
      setCopiedUserRouteId(route.id);
      window.setTimeout(() => setCopiedUserRouteId(null), 4000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo generar el enlace de la ruta.");
    } finally {
      setSharingUserRouteId(null);
    }
  }

  async function handleDeleteUserRoute(route: StoredUserRoute) {
    if (confirmDeleteUserRouteId !== route.id) {
      setConfirmDeleteUserRouteId(route.id);
      return;
    }

    setDeletingUserRouteId(route.id);
    setConfirmDeleteUserRouteId(null);
    setError(null);
    setMessage(null);

    // 1. Remoción optimista inmediata del listado y mapa
    queryClient.setQueriesData<{ routes: StoredUserRoute[] }>(
      { queryKey: ["user-routes"] },
      (prev) => ({
        routes: (prev?.routes ?? []).filter((r) => r.id !== route.id),
      }),
    );
    if (focusedUserRouteId === route.id) setFocusedUserRouteId(null);

    // 2. Limpieza de caché de almacenamiento local del navegador
    try {
      if (typeof window !== "undefined") {
        const localKeys = [`orb_lite_user_routes_${session.userId}`, "orb_lite_user_routes"];
        for (const key of localKeys) {
          const raw = localStorage.getItem(key);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              localStorage.setItem(
                key,
                JSON.stringify(parsed.filter((r: any) => r.id !== route.id)),
              );
            }
          }
        }
      }
    } catch {}

    try {
      // 3. Borrado en servidor (memoria + base de datos + shared_links)
      await deleteUserRouteFn({
        data: {
          userId: session.userId,
          routeId: route.id,
          host: session.host,
          sid: session.sid,
        },
      });

      // 4. Limpieza directa adicional en Supabase desde el cliente por redundancia
      try {
        await Promise.allSettled([
          supabase.from("user_routes").delete().eq("id", route.id),
          supabase.from("shared_links").delete().eq("route_id", route.id),
          supabase.from("shared_links").delete().eq("token", `rtok_${route.id}`),
          ...(route.shareToken
            ? [supabase.from("shared_links").delete().eq("token", route.shareToken)]
            : []),
          supabase.from("shared_links").delete().eq("token", route.id),
          supabase.from("shared_links").delete().ilike("name", `%"id":"${route.id}"%`),
        ]);
      } catch {}

      setMessage(`Ruta "${route.name}" eliminada de tu cuenta.`);
      await queryClient.invalidateQueries({
        queryKey: ["user-routes"],
      });
      await queryClient.invalidateQueries({
        queryKey: ["unit-shares"],
      });
      await userRoutesQuery.refetch();
    } catch (cause) {
      await userRoutesQuery.refetch();
      setError(
        cause instanceof Error ? cause.message : "No se pudo eliminar la ruta de tu cuenta.",
      );
    } finally {
      setDeletingUserRouteId(null);
    }
  }

  async function handleDeleteWialonRoute(route: { id: number; resourceId: number; name: string }) {
    if (confirmDeleteWialonRouteId !== route.id) {
      setConfirmDeleteWialonRouteId(route.id);
      return;
    }

    setDeletingId(route.id);
    setConfirmDeleteWialonRouteId(null);
    setError(null);
    setMessage(null);

    // 1. Remoción optimista inmediata del listado y mapa
    queryClient.setQueryData(
      ["wialon-geofences", session.sid, session.host],
      (prev: any) => {
        if (!prev) return prev;
        return {
          ...prev,
          zones: (prev.zones ?? []).filter((z: any) => z.id !== route.id),
        };
      },
    );
    if (focusedRouteId === route.id) setFocusedRouteId(null);

    try {
      // 2. Borrado vía ServerFn con fallback a JSONP cliente
      try {
        await deleteRoute({
          data: {
            host: session.host,
            sid: session.sid,
            resourceId: route.resourceId,
            zoneId: route.id,
          },
        });
      } catch (serverErr) {
        const directOk = await clientDirectDeleteGeofence(
          session.host,
          session.sid,
          route.resourceId,
          route.id,
        );
        if (!directOk) throw serverErr;
      }

      setMessage(`Ruta "${route.name}" eliminada de Wialon.`);
      await queryClient.invalidateQueries({
        queryKey: ["wialon-geofences", session.sid],
      });
      await query.refetch();
    } catch (cause) {
      await query.refetch();
      setError(cause instanceof Error ? cause.message : "No se pudo eliminar la ruta de Wialon.");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <PlatformHeader session={session} />

      {/* Barra de control superior */}
      <div className="flex flex-col gap-4 rounded-xl border border-border/70 bg-card/60 p-4 backdrop-blur-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Building2 className="size-5" />
          </div>
          <div>
            <h2 className="font-display text-sm font-bold uppercase tracking-wider text-foreground">
              Rutas por Cliente / Recurso
            </h2>
            <p className="text-xs text-muted-foreground">
              {resources.length} recurso{resources.length !== 1 ? "s" : ""} disponible
              {resources.length !== 1 ? "s" : ""} en Wialon
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="route-client-filter" className="sr-only">
            Filtrar por cliente o recurso
          </label>
          <select
            id="route-client-filter"
            className="rounded-lg border border-input bg-background px-3 py-2 text-xs font-semibold text-foreground outline-none focus:border-primary sm:text-sm"
            value={filterResourceId}
            onChange={(e) => {
              const val = e.target.value;
              setFilterResourceId(val === "all" ? "all" : Number(val));
              setFocusedRouteId(null);
            }}
          >
            <option value="all">🌐 Todos los clientes ({allRoutes.length} rutas)</option>
            {resources.map((res) => {
              const count = allRoutes.filter((r) => r.resourceId === res.id).length;
              return (
                <option key={res.id} value={res.id}>
                  👤 {res.name} ({count} ruta{count !== 1 ? "s" : ""})
                </option>
              );
            })}
          </select>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={query.isFetching}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground transition-colors hover:border-primary hover:text-primary disabled:opacity-50"
            title="Sincronizar y recargar rutas desde Wialon"
          >
            <RefreshCw
              className={`size-3.5 ${query.isFetching ? "animate-spin text-primary" : ""}`}
            />
            <span>{query.isFetching ? "Cargando…" : "Sincronizar"}</span>
          </button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(380px,0.85fr)] xl:grid-cols-[minmax(0,1.45fr)_minmax(420px,0.8fr)]">
        {/* Mapa */}
        <div className="overflow-hidden rounded-xl border border-border/60 bg-card/40 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 bg-background/50 px-4 py-2 text-xs text-muted-foreground">
            <div className="flex items-center gap-3">
              <span>
                Mostrando {userMapRoutes.length + mapRoutes.length} ruta
                {userMapRoutes.length + mapRoutes.length !== 1 ? "s" : ""}
                {units.length > 0 && showUnits ? ` · ${units.length} unidades satelitales` : ""}
              </span>
              {units.length > 0 ? (
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-foreground font-medium">
                  <input
                    type="checkbox"
                    checked={showUnits}
                    onChange={(e) => setShowUnits(e.target.checked)}
                    className="rounded border-border accent-primary"
                  />
                  <span>Ver unidades</span>
                </label>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              {units.length > 0 && showUnits ? (
                <select
                  value={focusedUnitId ?? ""}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFocusedUnitId(val ? Number(val) : null);
                  }}
                  className="rounded border border-border bg-background px-2 py-1 text-xs text-foreground outline-none focus:border-primary"
                >
                  <option value="">🎯 Centrar en unidad…</option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} {u.online ? "(En línea)" : "(Sin señal)"}
                    </option>
                  ))}
                </select>
              ) : null}
              {focusedRouteId || focusedUserRouteId || focusedUnitId ? (
                <button
                  type="button"
                  onClick={() => {
                    setFocusedRouteId(null);
                    setFocusedUserRouteId(null);
                    setFocusedUnitId(null);
                  }}
                  className="text-primary hover:underline"
                >
                  Restablecer vista general
                </button>
              ) : null}
            </div>
          </div>
          <ClientOnly
            fallback={<div className="h-[560px] rounded-lg border border-border/60 bg-card/40" />}
          >
            <MapErrorBoundary>
              <React.Suspense
                fallback={<div className="h-[560px] rounded-lg border border-border/60 bg-card/40" />}
              >
                <WialonMap
                  units={showUnits ? units : []}
                  geofences={[
                    ...userMapRoutes,
                    ...mapRoutes,
                    ...plannedMapRoute,
                    ...logisticsMapRoutes,
                  ]}
                  focusId={focusedUnitId}
                  focusGeofenceId={focusedUserRouteId ?? focusedRouteId}
                  addressPoints={addressPoints}
                  drawMode={drawing ? "line" : null}
                  drawingResetKey={drawingResetKey}
                  onDraftChange={handleDraftChange}
                />
              </React.Suspense>
            </MapErrorBoundary>
          </ClientOnly>
        </div>

        {/* Formulario de creación */}
        <form onSubmit={saveRoute} className="min-w-0 rounded-lg border border-border/60 p-5">
          <div className="rounded-lg border border-border/60 bg-card/40 p-4">
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
              Método de creación
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => selectInputMode("addresses")}
                className={`rounded-md border px-3 py-2 text-sm font-semibold ${
                  inputMode === "addresses"
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border text-muted-foreground hover:border-primary hover:text-primary"
                }`}
              >
                Direcciones escritas
              </button>
              <button
                type="button"
                onClick={() => selectInputMode("map")}
                className={`rounded-md border px-3 py-2 text-sm font-semibold ${
                  inputMode === "map"
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border text-muted-foreground hover:border-primary hover:text-primary"
                }`}
              >
                Puntos en mapa
              </button>
            </div>
          </div>

          {inputMode === "addresses" ? (
            <div className="mt-4 rounded-lg border border-primary/30 bg-primary/5 p-4">
              <div className="flex items-start gap-3">
                <Navigation className="mt-0.5 size-5 shrink-0 text-primary" />
                <div>
                  <h2 className="font-display text-sm font-bold uppercase tracking-widest">
                    Planificador inteligente
                  </h2>
                </div>
              </div>

              <label className="mt-4 block text-sm">
                Punto de salida
                <input
                  value={origin}
                  onChange={(event) => updateOrigin(event.target.value)}
                  className={inputClass}
                  placeholder="Ej. Av. Vallarta 1000, Guadalajara o coordenadas (20.67, -103.34)"
                  required
                />
              </label>

              <div className="mt-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm">Direcciones de destino</span>
                  <button
                    type="button"
                    onClick={addAddress}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                  >
                    <Plus className="size-3.5" /> Agregar
                  </button>
                </div>
                {addresses.map((address, index) => (
                  <div key={index} className="flex items-center gap-2">
                    <span className="w-5 shrink-0 text-center text-xs text-muted-foreground">
                      {index + 1}
                    </span>
                    <input
                      value={address}
                      onChange={(event) => updateAddress(index, event.target.value)}
                      className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:border-primary"
                      placeholder={`Dirección ${index + 1}, lugar o link Google Maps`}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => removeAddress(index)}
                      disabled={addresses.length === 1}
                      className="rounded-md p-2 text-muted-foreground hover:text-destructive disabled:opacity-30"
                      aria-label={`Eliminar dirección ${index + 1}`}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="mt-4">
                <button
                  type="button"
                  onClick={() => void handleGeocodeAddresses()}
                  disabled={geocoding}
                  className="w-full rounded-md border border-primary px-4 py-3 text-sm font-semibold text-primary hover:bg-primary/10 disabled:cursor-wait disabled:opacity-60"
                >
                  {geocoding ? "Ubicando puntos..." : "Ubicar puntos en el mapa"}
                </button>
              </div>

              <div className="mt-4 space-y-3">
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={returnToOrigin}
                    onChange={(e) => setReturnToOrigin(e.target.checked)}
                    className="rounded border-input text-primary focus:ring-primary"
                  />
                  Regresar al punto de origen al finalizar la ruta
                </label>

                <button
                  type="button"
                  onClick={() => void handlePlanRoute()}
                  disabled={planning}
                  className="w-full rounded-md bg-primary px-4 py-3 text-sm font-bold text-primary-foreground hover:bg-primary/90 disabled:cursor-wait disabled:opacity-60"
                >
                  {planning ? "Optimizando..." : "Optimizar y calcular ruta por calles"}
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-4 rounded-lg border border-primary/30 bg-primary/5 p-4">
              <div className="flex items-start gap-3">
                <Map className="mt-0.5 size-5 shrink-0 text-primary" />
                <div>
                  <h2 className="font-display text-sm font-bold uppercase tracking-widest">
                    Trazar en el mapa
                  </h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Haz clic en el mapa para ir marcando los puntos en secuencia.
                  </p>
                </div>
              </div>

              <div className="mt-4 space-y-2">
                {!drawing ? (
                  <button
                    type="button"
                    onClick={startDrawing}
                    className="w-full rounded-md bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                  >
                    Comenzar a dibujar en el mapa
                  </button>
                ) : (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={resetDrawing}
                      className="flex-1 rounded-md border border-destructive px-3 py-2 text-xs font-semibold text-destructive hover:bg-destructive/10"
                    >
                      Cancelar trazado
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlePlanRoute()}
                      disabled={planning || !draft || draft.points.length < 2}
                      className="flex-1 rounded-md bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                    >
                      {planning ? "Ajustando..." : "Ajustar a calles"}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Configuración y Guardado */}
          <div className="mt-6 space-y-4 rounded-lg border border-border/60 bg-card/20 p-4">
            <label className="block text-sm">
              Nombre de la ruta
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej. Ruta Reparto Centro Morning"
                className={inputClass}
                required
              />
            </label>

            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={syncToWialon}
                onChange={(e) => setSyncToWialon(e.target.checked)}
                className="rounded border-input text-primary focus:ring-primary"
              />
              Sincronizar también esta ruta en la plataforma Wialon
            </label>

            {syncToWialon && (
              <label className="block text-xs">
                Recurso Wialon de destino
                <select
                  value={selectedResourceId ?? ""}
                  onChange={(e) => setResourceId(Number(e.target.value))}
                  className={inputClass}
                  required
                >
                  <option value="" disabled>
                    Selecciona un recurso
                  </option>
                  {resources.map((res) => (
                    <option key={res.id} value={res.id}>
                      {res.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {error && <p className="text-xs font-semibold text-destructive">{error}</p>}
            {message && <p className="text-xs font-semibold text-emerald-500">{message}</p>}

            <button
              type="submit"
              disabled={busy || !draft || draft.points.length < 2}
              className="w-full rounded-md bg-emerald-600 px-4 py-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {busy ? "Guardando..." : "Guardar Ruta"}
            </button>
          </div>
        </form>
      </div>

      {/* Listado de rutas guardadas */}
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        {/* Mis Rutas Privadas */}
        <div className="rounded-xl border border-border/70 bg-card/60 p-4">
          <h3 className="flex items-center gap-2 font-display text-sm font-bold text-foreground">
            <Lock className="size-4 text-primary" /> Rutas Privadas de Tu Cuenta ({userRoutes.length})
          </h3>
          <div className="mt-4 space-y-3">
            {userRoutes.length === 0 ? (
              <p className="text-xs text-muted-foreground">No has guardado rutas en tu cuenta.</p>
            ) : (
              userRoutes.map((route) => (
                <div
                  key={route.id}
                  className="flex items-center justify-between rounded-lg border border-border/50 bg-background/40 p-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold">{route.name}</p>
                      {route.userName && route.userId !== session.userId ? (
                        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                          Subcuenta: {route.userName}
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {route.distanceMeters ? formatDistance(route.distanceMeters) : "---"} •{" "}
                      {route.durationSeconds ? formatDuration(route.durationSeconds) : "---"}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setFocusedUserRouteId((curr) => (curr === route.id ? null : route.id))
                      }
                      className="rounded p-1.5 hover:bg-accent"
                      title="Ver en mapa"
                    >
                      {focusedUserRouteId === route.id ? (
                        <EyeOff className="size-4 text-primary" />
                      ) : (
                        <Eye className="size-4 text-muted-foreground" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => openShareForm(route)}
                      className="rounded p-1.5 hover:bg-accent"
                      title="Compartir"
                    >
                      <Link2 className="size-4 text-muted-foreground" />
                    </button>
                    {confirmDeleteUserRouteId === route.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleDeleteUserRoute(route)}
                          disabled={deletingUserRouteId === route.id}
                          className="inline-flex items-center gap-1 rounded bg-destructive px-2 py-1 text-xs font-semibold text-destructive-foreground hover:bg-destructive/90 transition-colors disabled:opacity-50"
                          title="Confirmar eliminación"
                        >
                          <span>{deletingUserRouteId === route.id ? "…" : "¿Borrar?"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteUserRouteId(null)}
                          className="rounded px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted transition-colors"
                          title="Cancelar"
                        >
                          ✕
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleDeleteUserRoute(route)}
                        disabled={deletingUserRouteId === route.id}
                        className="rounded p-1.5 hover:bg-destructive/10 text-destructive transition-colors disabled:opacity-50"
                        title="Eliminar ruta"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Rutas de Wialon */}
        <div className="rounded-xl border border-border/70 bg-card/60 p-4">
          <h3 className="flex items-center gap-2 font-display text-sm font-bold text-foreground">
            <Layers className="size-4 text-primary" /> Rutas Sincronizadas en Wialon ({visibleRoutes.length})
          </h3>
          <div className="mt-4 space-y-3">
            {visibleRoutes.length === 0 ? (
              <p className="text-xs text-muted-foreground">No hay rutas guardadas en Wialon.</p>
            ) : (
              visibleRoutes.map((route) => (
                <div
                  key={route.id}
                  className="flex items-center justify-between rounded-lg border border-border/50 bg-background/40 p-3"
                >
                  <div>
                    <p className="text-sm font-semibold">{route.name}</p>
                    <p className="text-xs text-muted-foreground">{route.resource}</p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setFocusedRouteId((curr) => (curr === route.id ? null : route.id))
                      }
                      className="rounded p-1.5 hover:bg-accent"
                      title="Ver en mapa"
                    >
                      {focusedRouteId === route.id ? (
                        <EyeOff className="size-4 text-primary" />
                      ) : (
                        <Eye className="size-4 text-muted-foreground" />
                      )}
                    </button>
                    {confirmDeleteWialonRouteId === route.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleDeleteWialonRoute(route)}
                          disabled={deletingId === route.id}
                          className="inline-flex items-center gap-1 rounded bg-destructive px-2 py-1 text-xs font-semibold text-destructive-foreground hover:bg-destructive/90 transition-colors disabled:opacity-50"
                          title="Confirmar eliminación"
                        >
                          <span>{deletingId === route.id ? "…" : "¿Borrar?"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteWialonRouteId(null)}
                          className="rounded px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted transition-colors"
                          title="Cancelar"
                        >
                          ✕
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleDeleteWialonRoute(route)}
                        disabled={deletingId === route.id}
                        className="rounded p-1.5 hover:bg-destructive/10 text-destructive transition-colors disabled:opacity-50"
                        title="Eliminar de Wialon"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Modal para Compartir Ruta */}
      {shareFormRouteId && (() => {
        const route = userRoutes.find((r) => r.id === shareFormRouteId);
        if (!route) return null;
        const shareUrl = route.shareToken
          ? `${typeof window !== "undefined" ? window.location.origin : ""}/ruta/${route.shareToken}`
          : "";

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm">
            <div className="w-full max-w-lg rounded-2xl border border-border/80 bg-card p-6 shadow-2xl">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Link2 className="size-5" />
                  </div>
                  <div>
                    <h3 className="font-display text-base font-bold text-foreground">
                      Compartir Enlace de Ruta
                    </h3>
                    <p className="text-xs text-muted-foreground">{route.name}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShareFormRouteId(null)}
                  className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="size-5" />
                </button>
              </div>

              {/* Link de seguimiento público */}
              <div className="mt-5 space-y-3">
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Enlace para el chofer u operador (sin usuario/contraseña)
                </label>
                {shareUrl ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={shareUrl}
                      className="min-w-0 flex-1 rounded-lg border border-input bg-background/80 px-3 py-2 text-xs font-mono select-all outline-none"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(shareUrl);
                          toast.success("Enlace copiado al portapapeles");
                          setCopiedUserRouteId(route.id);
                          setTimeout(() => setCopiedUserRouteId(null), 3000);
                        } catch {
                          window.prompt("Copia el enlace:", shareUrl);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground hover:bg-primary/90"
                    >
                      {copiedUserRouteId === route.id ? (
                        <>
                          <Check className="size-3.5" /> Copiado
                        </>
                      ) : (
                        <>
                          <Copy className="size-3.5" /> Copiar
                        </>
                      )}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleShareUserRoute(route)}
                    disabled={sharingUserRouteId === route.id}
                    className="w-full rounded-lg bg-primary py-2.5 text-xs font-bold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  >
                    {sharingUserRouteId === route.id ? "Generando enlace..." : "⚡ Generar enlace de ruta ahora"}
                  </button>
                )}

                {shareUrl && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <a
                      href={shareUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs text-muted-foreground hover:border-primary hover:text-primary"
                    >
                      <ExternalLink className="size-3" /> Probar enlace
                    </a>
                    <a
                      href={`https://api.whatsapp.com/send?text=${encodeURIComponent(`Hola! Aquí tienes tu ruta de reparto "${route.name}": ${shareUrl}`)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-400 hover:bg-emerald-500/20"
                    >
                      <span>WhatsApp</span>
                    </a>
                  </div>
                )}
              </div>

              {/* Correo de reportes */}
              <div className="mt-5 rounded-xl border border-border/60 bg-muted/20 p-3.5">
                <label className="block text-xs font-semibold text-foreground">
                  Notificaciones de viaje por correo
                </label>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Las alertas y reportes se envían automáticamente a <strong>ventas@orb-lite.com</strong>. Puedes agregar un correo adicional abajo:
                </p>
                <div className="mt-2.5 flex items-center gap-2">
                  <input
                    type="email"
                    value={shareEmail}
                    onChange={(e) => setShareEmail(e.target.value)}
                    placeholder="correo-adicional@empresa.com"
                    className="min-w-0 flex-1 rounded-lg border border-input bg-background px-3 py-1.5 text-xs outline-none focus:border-primary"
                  />
                  <button
                    type="button"
                    onClick={() => void handleShareUserRoute(route, shareEmail)}
                    disabled={sharingUserRouteId === route.id}
                    className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground hover:border-primary hover:text-primary disabled:opacity-50"
                  >
                    Guardar
                  </button>
                </div>
              </div>

              <div className="mt-6 flex justify-end">
                <button
                  type="button"
                  onClick={() => setShareFormRouteId(null)}
                  className="rounded-lg border border-border px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
