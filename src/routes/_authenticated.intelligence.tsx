import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { getIntelligenceWorkspace } from "@/lib/intelligence.functions";
import { IntelligenceWorkspace } from "@/components/intelligence/IntelligenceWorkspace";

const intelligenceQuery = queryOptions({
  queryKey: ["intelligence", "workspace"],
  queryFn: () => getIntelligenceWorkspace(),
});

export const Route = createFileRoute("/_authenticated/intelligence")({
  head: () => ({
    meta: [
      { title: "CRSP Intelligence | Kenya Vehicle Tax Calibration" },
      { name: "description", content: "Reverse-engineer KRA vehicle tax references through workbook formulas, compare implied CRSP values, and estimate missing manufacturing years." },
      { property: "og:title", content: "CRSP Intelligence | Kenya Vehicle Tax Calibration" },
      { property: "og:description", content: "Private workspace for KRA tax references, reverse calculations, CRSP calibration, and provisional missing-year estimates." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(intelligenceQuery),
  pendingComponent: () => <div className="p-8 text-sm text-muted-foreground">Loading CRSP Intelligence…</div>,
  errorComponent: ({ error }) => <main className="mx-auto max-w-3xl px-4 py-16"><h1 className="font-display text-xl font-semibold">CRSP Intelligence did not load</h1><p role="alert" className="mt-2 text-sm text-muted-foreground">{error instanceof Error ? error.message : String(error)}</p></main>,
  component: IntelligenceRoute,
});

function IntelligenceRoute() {
  const { data } = useSuspenseQuery(intelligenceQuery);
  return <IntelligenceWorkspace data={data} />;
}