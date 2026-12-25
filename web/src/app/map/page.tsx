import { getGeocodePendingCount, getMapIncidents } from "@/lib/incidents";
import { MapClient } from "./MapClient";
import type { Metadata } from "next";

export const revalidate = 600;

export const metadata: Metadata = {
  title: "UFO Sightings Map",
  description: "See where UFO and UAP cases in the U.S. government's declassified files took place. Pick a point to read the case.",
  alternates: { canonical: "/map" },
  openGraph: {
    title: "UFO Sightings Map — UFO Dossier",
    description: "See where UFO and UAP cases in the U.S. government's declassified files took place. Pick a point to read the case.",
    images: [{ url: "/og/map.png", width: 1200, height: 630, alt: "Map — UFO Dossier" }],
  },
  twitter: {
    card: "summary_large_image",
    images: ["/og/map.png"],
  },
};

export default async function MapPage() {
  const [incidents, unplottedCount] = await Promise.all([
    getMapIncidents(),
    getGeocodePendingCount(),
  ]);

  return (
    <>
      <h1 className="sr-only">UFO sightings map</h1>
      <main className="flex flex-col flex-1 min-h-0">
        <div className="flex-1 relative min-h-0 overflow-hidden">
          {incidents.length > 0 ? (
            <MapClient incidents={incidents} unplottedCount={unplottedCount} />
          ) : (
            <div className="flex items-center justify-center h-full text-ink-faint">
              <p>No incidents with a map point are available.</p>
            </div>
          )}
        </div>
      </main>
    </>
  );
}
