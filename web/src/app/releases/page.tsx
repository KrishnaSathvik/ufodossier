import { JsonLd } from "@/components/JsonLd";
import { listReleases } from "@/lib/corpus/catalog";
import Link from "next/link";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "PURSUE UFO File Releases",
  description: "Every release of UFO and UAP files published by the Pentagon under PURSUE, with the PDFs, videos and audio in each one.",
  alternates: { canonical: "/releases" },
  openGraph: {
    title: "Releases — UFO Dossier",
    description: "Every release of UFO and UAP files published by the Pentagon under PURSUE, with the PDFs, videos and audio in each one.",
    images: [{ url: "/og/releases.png", width: 1200, height: 630, alt: "Releases — UFO Dossier" }],
  },
  twitter: {
    card: "summary_large_image",
    images: ["/og/releases.png"],
  },
};

export default function ReleasesPage() {
  const releases = listReleases();

  return (
    <>
      <JsonLd data={{
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: "PURSUE Releases — UFO Dossier",
        description: "Public PURSUE releases indexed by UFO Dossier.",
        url: "https://www.ufodossier.com/releases",
      }} />

      <main className="site-shell py-10 md:py-14">
        <h1 className="lg:text-4xl font-serif text-2xl md:text-4xl font-medium mb-3">PURSUE releases</h1>
        <p className="text-ink-dim max-w-prose mb-8">
          Official files grouped by the government release they arrived in.
          A file count is not a sighting count. Checked passages are quotes verified against the original file.
          Several passages can describe one sighting.
        </p>
        {releases.length === 0 ? (
          <p className="text-ink-faint">No releases are listed yet.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {releases.map((release) => (
              <Link
                key={release.release}
                href={`/releases/${String(release.release).padStart(2, "0")}`}
                className="border border-rule p-5 hover:border-ink-faint transition-colors"
              >
                <h2 className="font-serif text-2xl mb-3">{release.label}</h2>
                <dl className="grid grid-cols-2 gap-y-2 text-sm">
                  <Stat label="Records" value={release.records} />
                  <Stat label="PDFs" value={release.pdfs} />
                  <Stat label="Media" value={release.media} />
                  <Stat label="Checked passages" value={release.acceptedFragments} />
                </dl>
                <p className="mt-3 text-xs font-mono text-ink-faint">
                  {release.agencies.join(" · ") || "Agency not recorded"}
                </p>
              </Link>
            ))}
          </div>
        )}
      </main>

    </>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt className="text-ink-faint text-xs">{label}</dt>
      <dd className="tabular-nums">{value.toLocaleString()}</dd>
    </div>
  );
}
