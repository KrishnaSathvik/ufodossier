import { JsonLd } from "@/components/JsonLd";
import { getRelease, listSources } from "@/lib/corpus/catalog";
import { processingStateLabel, recordTypeLabel } from "@/lib/labels";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ release: string }> }): Promise<Metadata> {
  const { release } = await params;
  const number = Number(release);
  const row = getRelease(number);
  if (!row) return { title: "Release" };
  const title = row.releasedOn ? `${row.label}: UAP files released ${longDate(row.releasedOn)}` : row.label;
  const description = `${row.records} declassified UAP files from ${row.agencies.join(", ")}. Read the PDFs, videos and audio in PURSUE ${row.label}.`;
  return {
    title,
    description,
    alternates: { canonical: `/releases/${String(number).padStart(2, "0")}` },
    openGraph: { title, description, images: [{ url: "/og/releases.png", width: 1200, height: 630, alt: "Releases — UFO Dossier" }] },
  };
}

function longDate(date: string): string {
  return new Date(`${date.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

export default async function ReleaseDetailPage({ params }: { params: Promise<{ release: string }> }) {
  const { release } = await params;
  const number = Number(release);
  if (!Number.isInteger(number)) notFound();
  const row = getRelease(number);
  if (!row) notFound();
  const sources = listSources({ release: number });

  return (
    <>
      <JsonLd data={{
        "@context": "https://schema.org",
        "@type": "Dataset",
        name: `${row.label} — UFO Dossier`,
        description: `Official PURSUE ${row.label} records in the UFO Dossier catalog.`,
        url: `https://www.ufodossier.com/releases/${String(number).padStart(2, "0")}`,
        creator: { "@type": "Organization", name: "U.S. Department of War" },
      }} />

      <main className="site-shell py-10 md:py-14">
        <Link href="/releases" className="text-sm text-ink-faint hover:text-ink">&larr; Releases</Link>
        <h1 className="lg:text-4xl font-serif text-3xl md:text-4xl font-medium mt-4 mb-3">{row.label}</h1>
        <p className="text-ink-dim max-w-prose mb-6">
          {row.releasedOn ? `Released ${longDate(row.releasedOn)}. ` : ""}
          {row.records.toLocaleString()} official files, {row.pdfs.toLocaleString()} PDFs,{" "}
          {row.media.toLocaleString()} media files
          {row.acceptedFragments > 0 ? `, ${row.acceptedFragments.toLocaleString()} checked passages` : ""}.
        </p>
        <ul className="divide-y divide-rule border-y border-rule [overflow-wrap:anywhere]">
          {sources.map((source) => (
            <li key={source.slug}>
              <Link href={`/source/${source.slug}`} className="block py-3 hover:bg-bg-elev px-2">
                <div className="font-serif">{source.title}</div>
                <div className="text-xs font-mono text-ink-faint mt-1">
                  {source.externalId} · {recordTypeLabel(source.type)} · {source.agency} · {processingStateLabel(source.processingState)}
                  {source.acceptedFragmentCount > 0 ? ` · ${source.acceptedFragmentCount} checked ${source.acceptedFragmentCount === 1 ? "passage" : "passages"}` : ""}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </main>

    </>
  );
}
