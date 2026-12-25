import { IncidentList } from "@/components/IncidentList";
import { getSupabaseServer } from "@/lib/supabase";
import { byNewest, unpublishedCases } from "@/lib/unpublished";
import { visibleOnly } from "@/lib/visibility";
import type { Metadata } from "next";

export const revalidate = 300;

export const metadata: Metadata = {
  title: "All Incidents",
  description: "Published UAP case files from declassified U.S. government documents.",
  alternates: { canonical: "/incidents" },
};

async function getAllIncidents() {
  const sb = getSupabaseServer();
  const all: any[] = [];
  let from = 0;
  const batchSize = 200;
  while (true) {
    const { data } = await visibleOnly(
      sb.from("v_incident_full").select("id, slug, title, occurred_at, occurred_at_text, branch, source_agency, location_text, country, region, resolution_status, sensor_types, image_url, video_url, summary, raw_excerpt, case_id"),
    )
      .order("occurred_at", { ascending: false, nullsFirst: false })
      .range(from, from + batchSize - 1);
    if (!data || data.length === 0) break;
    all.push(...data);
    if (data.length < batchSize) break;
    from += batchSize;
  }
  // This list shows no release label, so the new cases go without one too.
  const added = (await unpublishedCases()).map((row) => ({ ...row, tranche_number: undefined }));
  return added.length > 0 ? [...all, ...added].sort(byNewest) : all;
}

export default async function IncidentsPage() {
  const incidents = await getAllIncidents();

  return (
    <>

      <main className="site-shell py-10 md:py-14">
        <h1 className="lg:text-4xl font-serif text-2xl md:text-3xl font-medium mb-2">
          All incidents
        </h1>
        <p className="text-sm text-ink-faint mb-8">
          {incidents.length.toLocaleString()} published case files.
        </p>
        <IncidentList incidents={incidents} showSearch paginated />
      </main>

    </>
  );
}
