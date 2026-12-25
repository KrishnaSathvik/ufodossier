import { JsonLd } from "@/components/JsonLd";
import { getMediaIncidents, getVideosForMedia, getDocumentsForMedia } from "@/lib/incidents";
import { MediaGrid } from "./MediaGrid";
import Link from "next/link";
import type { Metadata } from "next";

export const revalidate = 600;

export const metadata: Metadata = {
  title: "UFO Photos, Videos and Documents",
  description: "Photos, videos and document covers from the U.S. government's declassified UFO and UAP files.",
  alternates: { canonical: "/media" },
  openGraph: {
    title: "Media — UFO Dossier",
    description: "Photos, videos and document covers from the U.S. government's declassified UFO and UAP files.",
    images: [{ url: "/og/media.png", width: 1200, height: 630, alt: "Media — UFO Dossier" }],
  },
  twitter: {
    card: "summary_large_image",
    images: ["/og/media.png"],
  },
};

export default async function MediaPage() {
  const [{ images }, videos, documents] = await Promise.all([
    getMediaIncidents(),
    getVideosForMedia(),
    getDocumentsForMedia(),
  ]);

  return (
    <>
      <JsonLd data={{
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: "Source Media — UFO Dossier",
        description: "Source images, videos, and document covers from declassified UAP files.",
        url: "https://www.ufodossier.com/media",
        isPartOf: { "@type": "WebSite", name: "UFO Dossier", url: "https://www.ufodossier.com" },
      }} />

      <main className="site-shell py-10 md:py-14">
        <h1 className="lg:text-4xl font-serif text-2xl md:text-3xl font-medium mb-2">Source media</h1>
        <p className="text-ink-dim mb-8 max-w-prose">
          Images, videos, and document covers from the released files.{" "}
          <Link href="/audio" className="text-accent hover:underline">Official audio</Link>{" "}
          has its own page. A photo or video belongs to a sighting. It is not a second case by itself.
        </p>

        <MediaGrid images={images} videos={videos} documents={documents} />
      </main>

    </>
  );
}
