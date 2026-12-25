"use client";

import { useEffect, useRef, useState } from "react";
import maplibregl, { type StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { MapPanel } from "@/components/MapPanel";

// OpenFreeMap, no API key. Dark is recolored below to match the site.
const LIGHT_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const DARK_STYLE = "https://tiles.openfreemap.org/styles/dark";

// The stock dark style is near black with dim labels, so lift the land and the names.
const DARK_PAINT: [RegExp, Record<string, string>][] = [
  [/^(background|landcover_ice_shelf|landcover_glacier)$/, { "background-color": "#26241e", "fill-color": "#26241e" }],
  [/^(landcover_wood|landuse_park|landuse_residential)$/, { "fill-color": "#2b2a23" }],
  [/^water$/, { "fill-color": "#11171b" }],
  [/^waterway$/, { "line-color": "#11171b" }],
  [/^highway_(path|minor|major_inner|major_subtle|motorway_inner|motorway_subtle)$/, { "line-color": "#3d3a32" }],
  [/^boundary_state$/, { "line-color": "#56524a" }],
  [/^boundary_country/, { "line-color": "#7d796e" }],
  [/^water_name$/, { "text-color": "#7f95a3", "text-halo-color": "#11171b" }],
  [/^highway_name/, { "text-color": "#a8a59c", "text-halo-color": "#14130f" }],
  [/^place_/, { "text-color": "#cbc7bc", "text-halo-color": "#14130f" }],
];

function lightenDarkStyle(_previous: StyleSpecification | undefined, style: StyleSpecification): StyleSpecification {
  return {
    ...style,
    layers: style.layers.map((layer) => {
      const colors = DARK_PAINT.find(([id]) => id.test(layer.id))?.[1];
      if (!colors) return layer;
      const used = Object.entries(colors).filter(([key]) => key.startsWith(`${layer.type === "symbol" ? "text" : layer.type}-`));
      return { ...layer, paint: { ...layer.paint, ...Object.fromEntries(used) } } as typeof layer;
    }),
  };
}

const isDark = () => document.documentElement.classList.contains("dark");

function applyMapTheme(map: maplibregl.Map, dark: boolean) {
  // diff: false reloads the style in full, which fires style.load and puts the cases back on.
  map.setStyle(dark ? DARK_STYLE : LIGHT_STYLE, { diff: false, transformStyle: dark ? lightenDarkStyle : undefined });
}

// Most cases are in the lower 48 states, so the map opens there.
const START_BOUNDS: [[number, number], [number, number]] = [[-124.8, 24.4], [-66.9, 49.4]];

export interface MapIncident {
  id: string;
  title: string;
  occurred_at: string | null;
  occurred_at_text: string | null;
  branch: string | null;
  location_text: string | null;
  lat: number;
  lon: number;
  resolution_status: string | null;
  case_id: string;
  summary: string | null;
  raw_excerpt: string | null;
  sensor_types: string[] | null;
  country: string | null;
  image_url: string | null;
  video_url: string | null;
  cover_image_url: string | null;
  source_cover_image_url: string | null;
}

function toGeoJSON(incidents: MapIncident[]): GeoJSON.FeatureCollection {
  // Jitter overlapping coordinates so stacked dots spread out when unclustered
  const seen = new Map<string, number>();
  const OFFSET = 0.04; // ~4km at equator — enough to visually separate at high zoom

  return {
    type: "FeatureCollection",
    features: incidents.map((inc) => {
      const key = `${inc.lat.toFixed(4)},${inc.lon.toFixed(4)}`;
      const count = seen.get(key) || 0;
      seen.set(key, count + 1);

      let lon = inc.lon;
      let lat = inc.lat;
      if (count > 0) {
        // Six to a ring, and each full ring starts a wider one, so no two dots land on the same spot
        const ring = Math.ceil(count / 6);
        const angle = (count * 2 * Math.PI) / 6 + ring * 0.5;
        lon += OFFSET * ring * Math.cos(angle);
        lat += OFFSET * ring * Math.sin(angle);
      }

      return {
        type: "Feature" as const,
        geometry: {
          type: "Point" as const,
          coordinates: [lon, lat],
        },
        properties: {
          id: inc.id,
          title: inc.title,
          status: inc.resolution_status,
        },
      };
    }),
  };
}

function addSourceAndLayers(map: maplibregl.Map, incidents: MapIncident[]) {
  map.addSource("incidents", {
    type: "geojson",
    data: toGeoJSON(incidents),
    cluster: true,
    clusterMaxZoom: 13,
    clusterRadius: 30,
  });

  // Cluster circles — amber glow
  map.addLayer({
    id: "clusters",
    type: "circle",
    source: "incidents",
    filter: ["has", "point_count"],
    paint: {
      "circle-color": "#ff9933",
      "circle-radius": ["step", ["get", "point_count"], 16, 10, 22, 50, 30],
      "circle-opacity": 0.8,
      "circle-blur": 0.15,
    },
  });

  // Cluster count labels
  map.addLayer({
    id: "cluster-count",
    type: "symbol",
    source: "incidents",
    filter: ["has", "point_count"],
    layout: {
      "text-field": "{point_count_abbreviated}",
      "text-font": ["Noto Sans Regular"],
      "text-size": 12,
      "text-allow-overlap": true,
    },
    paint: {
      "text-color": "#0a0a0a",
    },
  });

  // Individual incident dots
  map.addLayer({
    id: "incident-dots",
    type: "circle",
    source: "incidents",
    filter: ["!", ["has", "point_count"]],
    paint: {
      "circle-color": [
        "match",
        ["get", "status"],
        "unresolved", "#c8302a",
        "identified", "#66aa88",
        "#888888",
      ],
      "circle-radius": 7,
      "circle-stroke-width": 1.5,
      "circle-stroke-color": "#ffffff",
      "circle-opacity": 0.9,
    },
  });

  // Dot pulse ring for unresolved
  map.addLayer({
    id: "incident-pulse",
    type: "circle",
    source: "incidents",
    filter: ["all",
      ["!", ["has", "point_count"]],
      ["==", ["get", "status"], "unresolved"],
    ],
    paint: {
      "circle-color": "#c8302a",
      "circle-radius": 14,
      "circle-opacity": 0.15,
      "circle-blur": 1,
    },
  });
}

export function MapView({ incidents }: { incidents: MapIncident[] }) {
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const sourceReady = useRef(false);
  const incidentsRef = useRef(incidents);
  incidentsRef.current = incidents;
  const [selected, setSelected] = useState<MapIncident | null>(null);

  // Create map once
  useEffect(() => {
    if (!mapContainer.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainer.current,
      bounds: START_BOUNDS,
      fitBoundsOptions: { padding: { top: 72, bottom: 16, left: 12, right: 12 } },
      maxZoom: 14,
      // One world: zoomed out, each case shows once.
      renderWorldCopies: false,
    });

    // Only show zoom controls on desktop
    if (window.matchMedia("(min-width: 768px)").matches) {
      map.addControl(new maplibregl.NavigationControl(), "top-left");
    }

    // Keep canvas sized to the layout container (split panes, window resize, etc.)
    const resizeObserver = new ResizeObserver(() => {
      map.resize();
    });
    resizeObserver.observe(mapContainer.current);

    // Runs for the first style and again after each light/dark switch
    map.on("style.load", () => {
      map.resize();
      if (!map.getSource("incidents")) addSourceAndLayers(map, incidentsRef.current);
      sourceReady.current = true;
    });

    let dark = isDark();
    applyMapTheme(map, dark);
    const themeObserver = new MutationObserver(() => {
      if (isDark() === dark) return;
      dark = !dark;
      applyMapTheme(map, dark);
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    // Unified click: check dots first (with touch-friendly bbox), then clusters
    const isTouchDevice = "ontouchstart" in window;
    const TAP_TOLERANCE = isTouchDevice ? 20 : 5;

    map.on("click", (e) => {
      const bbox: [maplibregl.PointLike, maplibregl.PointLike] = [
        [e.point.x - TAP_TOLERANCE, e.point.y - TAP_TOLERANCE],
        [e.point.x + TAP_TOLERANCE, e.point.y + TAP_TOLERANCE],
      ];

      // Prioritize individual dots over clusters
      const dots = map.queryRenderedFeatures(bbox, { layers: ["incident-dots"] });
      if (dots.length) {
        const id = dots[0].properties.id;
        const inc = incidentsRef.current.find((i) => i.id === id);
        if (inc) setSelected(inc);
        return;
      }

      // Then check clusters
      const clusters = map.queryRenderedFeatures(bbox, { layers: ["clusters"] });
      if (clusters.length) {
        const clusterId = clusters[0].properties.cluster_id;
        const source = map.getSource("incidents") as maplibregl.GeoJSONSource;
        source.getClusterExpansionZoom(clusterId).then((expansionZoom) => {
          const currentZoom = map.getZoom();
          // If we can't zoom in further (already at or past expansion zoom), show first incident
          if (expansionZoom <= currentZoom + 0.5) {
            source.getClusterLeaves(clusterId, 10, 0).then((leaves) => {
              if (leaves?.length) {
                const id = leaves[0].properties?.id;
                const inc = incidentsRef.current.find((i) => i.id === id);
                if (inc) setSelected(inc);
              }
            }).catch(() => {});
          } else {
            const geom = clusters[0].geometry as GeoJSON.Point;
            map.easeTo({ center: geom.coordinates as [number, number], zoom: expansionZoom });
          }
        });
      }
    });

    // Cursor changes (desktop only)
    map.on("mouseenter", "clusters", () => { map.getCanvas().style.cursor = "pointer"; });
    map.on("mouseleave", "clusters", () => { map.getCanvas().style.cursor = ""; });
    map.on("mouseenter", "incident-dots", () => { map.getCanvas().style.cursor = "pointer"; });
    map.on("mouseleave", "incident-dots", () => { map.getCanvas().style.cursor = ""; });

    mapRef.current = map;

    return () => {
      resizeObserver.disconnect();
      themeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      sourceReady.current = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update GeoJSON source when incidents change
  useEffect(() => {
    if (!mapRef.current || !sourceReady.current) return;
    const source = mapRef.current.getSource("incidents") as maplibregl.GeoJSONSource;
    if (source) {
      source.setData(toGeoJSON(incidents));
    }
  }, [incidents]);

  return (
    <div className="relative w-full h-full">
      <div ref={mapContainer} className="w-full h-full" />

      {selected && (
        <MapPanel incident={selected} onClose={() => setSelected(null)} />
      )}
    </div>
  );
}
