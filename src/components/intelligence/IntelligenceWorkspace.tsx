import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Activity, ArrowLeftRight, BadgeCheck, BookOpenText, ChartNoAxesCombined, CircleAlert, ClipboardList, Download, FileSpreadsheet, FileText, Gauge, LogOut, Search, ShieldCheck, SlidersHorizontal, UsersRound } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { crspSearch } from "@/lib/calculator.functions";
import {
  approveIntelligenceCalibration,
  estimateIntelligenceYears,
  getIntelligenceWorkspace,
  previewIntelligenceCalibration,
  previewIntelligenceReverse,
  runIntelligenceReverseForReference,
  saveIntelligenceReference,
  updateIntelligenceSettings,
} from "@/lib/intelligence.functions";
import { downloadExport, toCsv, toXlsx, type ExportSheet } from "@/lib/crsp-engine/exports";
import type { CalibrationReport, ReverseResult } from "@/lib/crsp-engine/types";
import type { ImportType } from "@/lib/calculator/types";
import { useSessionState } from "@/components/auth/SessionContext";
import { cn } from "@/lib/utils";

type Workspace = Awaited<ReturnType<typeof getIntelligenceWorkspace>>;
type View = "dashboard" | "reverse" | "calibration" | "references" | "estimates" | "history" | "rules";

const navigation: { id: View; label: string; icon: typeof Activity }[] = [
  { id: "dashboard", label: "Overview", icon: Activity },
  { id: "reverse", label: "Reverse Engineer", icon: ArrowLeftRight },
  { id: "calibration", label: "CRSP Calibration", icon: ChartNoAxesCombined },
  { id: "references", label: "Insider References", icon: UsersRound },
  { id: "estimates", label: "Missing-Year Estimator", icon: Gauge },
  { id: "history", label: "Calculation History", icon: ClipboardList },
  { id: "rules", label: "Rules & Depreciation", icon: BookOpenText },
];

const categoryOptions = [
  ["UNDER_1500CC", "Vehicle up to 1500cc"], ["OVER_1500CC", "Vehicle above 1500cc"],
  ["LARGE_ENGINE", "Large engine"], ["ELECTRIC_PASSENGER", "Electric passenger"],
  ["SCHOOL_BUS_PUBLIC", "School bus / public transport"], ["PRIME_MOVER", "Prime mover"],
  ["TRAILER", "Trailer"], ["AMBULANCE", "Ambulance"], ["MOTORCYCLE", "Motorcycle"],
  ["SPECIAL_PURPOSE", "Special purpose"], ["HEAVY_MACHINERY", "Heavy machinery"],
] as const;

const money = (value: number | null | undefined) => value == null || !Number.isFinite(Number(value))
  ? "—"
  : `KES ${Number(value).toLocaleString("en-KE", { maximumFractionDigits: 2 })}`;

function savedResult(record: Workspace["reverses"][number]): ReverseResult | null {
  const result = record.result as unknown as ReverseResult | null;
  return result && typeof result === "object" ? result : null;
}

function toExportSheets(data: Workspace): ExportSheet[] {
  const references = data.references.map((row) => ({
    id: row.id, make: row.make, model: row.model, variant: row.variant, manufacturing_year: row.manufacturing_year,
    engine_cc: row.engine_cc, fuel: row.fuel, transmission: row.transmission, drivetrain: row.drivetrain,
    assessment_year: row.assessment_year, import_type: row.import_category, tax_category: row.tax_category_code,
    total_components: row.total_components, final_taxes_kes: Number(row.final_taxes_kes), is_rounded: row.is_rounded,
    rounding_precision_kes: row.rounding_precision == null ? null : Number(row.rounding_precision),
    extra_depreciation_pct: Number(row.extra_depreciation_pct) * 100,
    standard_depreciation_pct: row.standard_depreciation_pct == null ? null : Number(row.standard_depreciation_pct) * 100,
    source_reference: row.source_reference, date_received: row.date_received, notes: row.notes, status: row.status,
  }));
  const reverses = data.reverses.map((row) => {
    const result = savedResult(row);
    const input = row.input as Record<string, unknown>;
    return {
      id: row.id, reference_id: row.reference_id, created_at: row.created_at,
      vehicle: `${String(input["make"] ?? "")} ${String(input["model"] ?? "")}`.trim(),
      manufacturing_year: input["manufacturingYear"] as number | null,
      quoted_taxes_kes: input["finalTaxesKes"] as number | null,
      implied_crsp_kes: row.inferred_crsp_kes == null ? null : Number(row.inferred_crsp_kes),
      forward_taxes_kes: row.forward_calculated_kes == null ? null : Number(row.forward_calculated_kes),
      difference_kes: row.difference_kes == null ? null : Number(row.difference_kes),
      confidence: row.confidence, steps: JSON.stringify(result?.steps ?? []), warnings: JSON.stringify(result?.warnings ?? []),
      missing_inputs: JSON.stringify(result?.missingInputs ?? []),
    };
  });
  const calibrations = data.calibratedValues.map((row) => ({
    id: row.id, group_id: row.group_id, method: row.method, manufacturing_year: row.manufacturing_year,
    calibrated_crsp_kes: Number(row.value), source_reference_ids: row.includes_reference_ids.join(";"),
    confidence: row.confidence, approved_at: row.approved_at, notes: row.notes,
  }));
  const estimates = data.estimates.map((row) => ({
    id: row.id, created_at: row.created_at, group_id: row.group_id, manufacturing_year: row.manufacturing_year,
    assessment_year: row.assessment_year, age_years: row.age_years,
    standard_depreciation_pct: row.standard_depreciation_pct == null ? null : Number(row.standard_depreciation_pct) * 100,
    extra_depreciation_pct: Number(row.extra_depreciation_pct) * 100,
    crsp_source: row.crsp_source, crsp_kes: Number(row.crsp_kes), estimated_taxes_kes: Number(row.estimated_taxes_kes),
    status: row.status, notes: row.notes, calculation_input: JSON.stringify(row.calculation_input),
  }));
  const audit = data.audit.map((row) => ({
    id: row.id, created_at: row.created_at, actor: row.actor, action: row.action,
    entity: row.entity, entity_id: row.entity_id, changes_before: JSON.stringify(row.before),
    changes_after: JSON.stringify(row.after), notes: row.notes,
  }));
  return [
    { name: "References", columns: Object.keys(references[0] ?? { id: "", make: "", model: "" }).map((key) => ({ key, label: key.replaceAll("_", " ") })), rows: references },
    { name: "Reverse history", columns: Object.keys(reverses[0] ?? { id: "", reference_id: "", created_at: "" }).map((key) => ({ key, label: key.replaceAll("_", " ") })), rows: reverses },
    { name: "Calibrations", columns: Object.keys(calibrations[0] ?? { id: "", group_id: "", method: "" }).map((key) => ({ key, label: key.replaceAll("_", " ") })), rows: calibrations },
    { name: "Estimates", columns: Object.keys(estimates[0] ?? { id: "", group_id: "", manufacturing_year: "" }).map((key) => ({ key, label: key.replaceAll("_", " ") })), rows: estimates },
      { name: "Audit history", columns: Object.keys(audit[0] ?? { id: "", created_at: "", action: "" }).map((key) => ({ key, label: key.replaceAll("_", " ") })), rows: audit },
      { name: "History", columns: [
        { key: "date", label: "Date" }, { key: "type", label: "Record type" }, { key: "detail", label: "Details" }, { key: "amount", label: "Value KES" },
      ], rows: [
        ...reverses.map((row) => ({ date: row.created_at, type: "Reverse calculation", detail: `${row.confidence} · ${row.vehicle} · year ${row.manufacturing_year ?? "—"}`, amount: row.implied_crsp_kes })),
        ...estimates.map((row) => ({ date: String(row["created_at"] ?? ""), type: "Missing-year estimate", detail: `${row.manufacturing_year} · ${row.status}`, amount: row.estimated_taxes_kes })),
        ...audit.map((row) => ({ date: row.created_at, type: "Audit record", detail: `${row.action} ${row.entity}`, amount: null })),
      ] },
  ];
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="space-y-1.5"><Label>{label}</Label>{children}</div>;
}

function SelectField({ value, onChange, children, ariaLabel }: { value: string; onChange: (value: string) => void; children: ReactNode; ariaLabel: string }) {
  return <select aria-label={ariaLabel} className="glass-field h-10 w-full rounded-md border border-input px-3 text-sm text-foreground" value={value} onChange={(event) => onChange(event.target.value)}>{children}</select>;
}

export function IntelligenceWorkspace({ data }: { data: Workspace }) {
  const [view, setView] = useState<View>("dashboard");
  const [exportOpen, setExportOpen] = useState(false);
  const queryClient = useQueryClient();
  const router = useRouter();
  const navigate = useNavigate();
  const { email } = useSessionState();
  const exportSheets = useMemo(() => toExportSheets(data), [data]);

  function exportCurrentCsv() {
    const sheet = exportSheets.find((item) => item.name === (view === "calibration" ? "Calibrations" : view === "estimates" ? "Estimates" : view === "history" ? "History" : view === "reverse" ? "Reverse history" : "References"));
    if (!sheet) return;
    downloadExport(`crsp-intelligence-${sheet.name.toLowerCase().replaceAll(" ", "-")}.csv`, new Blob([toCsv(sheet)], { type: "text/csv;charset=utf-8" }));
    setExportOpen(false);
  }

  function exportWorkbook() {
    const bytes = toXlsx(exportSheets);
    const buffer = bytes.slice().buffer as ArrayBuffer;
    downloadExport("crsp-intelligence-report.xlsx", new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    setExportOpen(false);
  }

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    await navigate({ to: "/auth", replace: true });
    await router.invalidate();
  }

  const latestReverseByRef = useMemo(() => {
    const map = new Map<string, Workspace["reverses"][number]>();
    for (const result of data.reverses) if (result.reference_id && !map.has(result.reference_id)) map.set(result.reference_id, result);
    return map;
  }, [data.reverses]);
  const approvedValues = data.calibratedValues.filter((row) => row.approved_at != null);
  const selectedViewLabel = navigation.find((item) => item.id === view)?.label ?? "Overview";

  return (
    <main className="mx-auto max-w-[1440px] px-3 pb-16 pt-3 sm:px-5 sm:pt-5 lg:px-8">
      <header className="glass-float sticky top-2 z-40 mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-3 py-3 sm:top-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground"><ChartNoAxesCombined className="h-5 w-5" /></span>
          <div className="min-w-0"><p className="font-display text-sm font-bold">CRSP Intelligence</p><p className="truncate text-xs text-muted-foreground">Workbook-based reverse engineering</p></div>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden max-w-48 truncate text-xs text-muted-foreground sm:inline">{email ?? "Signed in"}</span>
          <div className="relative">
            <Button size="icon" variant="outline" aria-label="Export saved data" title="Export saved data" onClick={() => setExportOpen((open) => !open)}><Download /></Button>
            {exportOpen && <div className="glass-float absolute right-0 top-11 z-50 w-48 rounded-lg border border-border p-2 shadow-xl">
              <Button variant="ghost" className="w-full justify-start" onClick={exportCurrentCsv}><FileText /> Current data as CSV</Button>
              <Button variant="ghost" className="w-full justify-start" onClick={exportWorkbook}><FileSpreadsheet /> Full Excel workbook</Button>
            </div>}
          </div>
          <Button size="icon" variant="outline" aria-label="Sign out" title="Sign out" onClick={() => void signOut()}><LogOut /></Button>
        </div>
      </header>

      <div className="grid gap-5 lg:grid-cols-[245px_minmax(0,1fr)]">
        <aside className="glass-panel h-fit rounded-xl border border-border p-2 lg:sticky lg:top-24">
          <nav aria-label="CRSP Intelligence sections" className="flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
            {navigation.map((item) => {
              const Icon = item.icon;
              return <Button key={item.id} variant={view === item.id ? "secondary" : "ghost"} className={cn("shrink-0 justify-start gap-2 px-3 lg:w-full", view === item.id && "border border-primary/30 bg-primary/10 text-primary")} onClick={() => { setView(item.id); setExportOpen(false); }}>
                <Icon className="h-4 w-4" /><span>{item.label}</span>
              </Button>;
            })}
          </nav>
          <div className="mt-3 hidden border-t border-border px-3 pt-3 text-[11px] leading-relaxed text-muted-foreground lg:block">
            {data.activeDatasetName ?? "CRSP workbook data"}<br />Assessment year default: {data.settings.assessmentYear}
          </div>
        </aside>

        <section className="min-w-0">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div><p className="text-xs font-medium uppercase text-muted-foreground">CRSP Intelligence</p><h1 className="mt-1 font-display text-2xl font-bold sm:text-3xl">{selectedViewLabel}</h1></div>
            {data.isAdmin ? <Badge variant="outline"><ShieldCheck className="mr-1 h-3 w-3" />Administrator</Badge> : <Badge variant="outline">Member access</Badge>}
          </div>
          {view === "dashboard" && <Dashboard data={data} latestReverseByRef={latestReverseByRef} onNavigate={setView} />}
          {view === "reverse" && <ReversePanel data={data} />}
          {view === "calibration" && <CalibrationPanel data={data} latestReverseByRef={latestReverseByRef} />}
          {view === "references" && <ReferencesPanel data={data} latestReverseByRef={latestReverseByRef} />}
          {view === "estimates" && <EstimatesPanel data={data} approvedValues={approvedValues} />}
          {view === "history" && <HistoryPanel data={data} />}
          {view === "rules" && <RulesPanel data={data} />}
        </section>
      </div>
    </main>
  );
}

function Stat({ label, value, icon: Icon, detail }: { label: string; value: string | number; icon: typeof Activity; detail?: string }) {
  return <Card><CardContent className="flex items-start justify-between gap-3 p-4">
    <div><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 font-display text-2xl font-bold tabular-nums">{value}</p>{detail && <p className="mt-1 text-[11px] text-muted-foreground">{detail}</p>}</div>
    <span className="glass-chip flex h-9 w-9 items-center justify-center rounded-lg border border-border text-primary"><Icon className="h-4 w-4" /></span>
  </CardContent></Card>;
}

function Dashboard({ data, latestReverseByRef, onNavigate }: { data: Workspace; latestReverseByRef: Map<string, Workspace["reverses"][number]>; onNavigate: (view: View) => void }) {
  const [query, setQuery] = useState("");
  const search = useServerFn(crspSearch);
  const searchMutation = useMutation({ mutationFn: (term: string) => search({ data: {
    query: term, makes: [], models: [], trims: [], fuels: [], transmissions: [], drives: [], bodies: [], seats: [], modelNumbers: [],
    ccMin: null, ccMax: null, crspMin: null, crspMax: null, sort: "crsp_desc", limit: 8, offset: 0,
  } }) });
  const confirmedRefs = [...latestReverseByRef.values()].filter((row) => row.inferred_crsp_kes != null && Number.isFinite(Number(row.inferred_crsp_kes))).length;

  return <div className="space-y-5">
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Stat label="KRA tax references" value={data.references.length} icon={UsersRound} detail="User-entered source figures" />
      <Stat label="Reverse calculations" value={data.reverses.length} icon={ArrowLeftRight} detail={`${confirmedRefs} with an implied CRSP`} />
      <Stat label="Approved CRSP values" value={data.calibratedValues.filter((row) => row.approved_at).length} icon={BadgeCheck} detail="Approved by an administrator" />
      <Stat label="Missing-year estimates" value={data.estimates.length} icon={Gauge} detail="Provisional, never confirmed" />
    </div>

    <Card>
      <CardHeader><CardTitle className="text-base">Search official CRSP records</CardTitle><p className="text-sm text-muted-foreground">Search makes and models in the loaded workbook schedule. An empty match does not create a CRSP value.</p></CardHeader>
      <CardContent>
        <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(event) => { event.preventDefault(); searchMutation.mutate(query.trim()); }}>
          <div className="relative flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" aria-label="Search official CRSP make or model" placeholder="Search make, model, trim or model code" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
          <Button type="submit" disabled={searchMutation.isPending}><Search />Search workbook</Button>
        </form>
        {searchMutation.data && <div className="mt-4 space-y-2">
          <p className="text-xs text-muted-foreground">{searchMutation.data.total.toLocaleString()} matching records</p>
          {searchMutation.data.records.map((record) => <div key={String(record["id"])} className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-2 text-sm">
            <div className="min-w-0"><p className="font-medium">{String(record["make"] ?? "—")} {String(record["model"] ?? "")}</p><p className="text-xs text-muted-foreground">{String(record["model_number"] ?? "—")} · {String(record["engine_capacity_raw"] ?? "—")} · {String(record["fuel_raw"] ?? "—")}</p></div>
            <span className="font-semibold tabular-nums text-acid">{money(Number(record["crsp_kes"]))}</span>
          </div>)}
          {searchMutation.data.records.length === 0 && <div className="flex items-start gap-2 rounded-md border border-border p-3 text-sm text-muted-foreground"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /><span>No official record matched. Add an insider tax reference to reverse-engineer the missing vehicle.</span></div>}
        </div>}
      </CardContent>
    </Card>

    <div className="grid gap-5 xl:grid-cols-2">
      <Card><CardHeader className="flex flex-row items-center justify-between gap-3"><div><CardTitle className="text-base">Recent tax references</CardTitle><p className="text-xs text-muted-foreground">Latest saved source figures</p></div><Button variant="outline" size="sm" onClick={() => onNavigate("references")}>View all</Button></CardHeader>
        <CardContent className="space-y-3">
          {data.references.slice(0, 5).map((reference) => <div key={reference.id} className="flex items-center justify-between gap-3 border-t border-border pt-3 text-sm"><div className="min-w-0"><p className="truncate font-medium">{reference.make} {reference.model} {reference.variant ?? ""}</p><p className="text-xs text-muted-foreground">{reference.manufacturing_year} · assessment {reference.assessment_year}</p></div><span className="shrink-0 tabular-nums">{money(Number(reference.final_taxes_kes))}</span></div>)}
          {data.references.length === 0 && <p className="py-4 text-sm text-muted-foreground">No references saved yet.</p>}
        </CardContent>
      </Card>
      <Card><CardHeader className="flex flex-row items-center justify-between gap-3"><div><CardTitle className="text-base">Recent reverse calculations</CardTitle><p className="text-xs text-muted-foreground">Each result keeps its source and confidence</p></div><Button variant="outline" size="sm" onClick={() => onNavigate("history")}>History</Button></CardHeader>
        <CardContent className="space-y-3">
          {data.reverses.slice(0, 5).map((row) => { const result = savedResult(row); return <div key={row.id} className="flex items-center justify-between gap-3 border-t border-border pt-3 text-sm"><div className="min-w-0"><p className="truncate font-medium">{result?.impliedCrspKes == null ? "CRSP unresolved" : money(result.impliedCrspKes)}</p><p className="text-xs text-muted-foreground">{row.confidence.toUpperCase()} · {new Date(row.created_at).toLocaleDateString()}</p></div><Badge variant="outline">{row.confidence}</Badge></div>; })}
          {data.reverses.length === 0 && <p className="py-4 text-sm text-muted-foreground">No reverse calculations saved yet.</p>}
        </CardContent>
      </Card>
    </div>
    {!data.isAdmin && <div className="flex items-start gap-2 rounded-md border border-border p-3 text-xs text-muted-foreground"><ShieldCheck className="h-4 w-4 shrink-0 text-primary" />Approval and rule-configuration tools stay unavailable until an administrator account is assigned.</div>}
  </div>;
}

interface ReverseForm {
  make: string; model: string; variant: string; manufacturingYear: string; engineCc: string; fuel: string;
  transmission: string; drivetrain: string; assessmentYear: string; importType: ImportType;
  taxCategoryCode: string; totalComponents: "all" | "duty_excise_vat"; finalTaxesKes: string;
  extraDepreciationPct: string; assumedDepreciationPct: string; isRounded: boolean; roundingPrecision: string;
  sourceReference: string; dateReceived: string; notes: string; importDutyKes: string; exciseDutyKes: string;
  vatKes: string; rdlKes: string; idfKes: string; customsValueKes: string;
}

function ReversePanel({ data }: { data: Workspace }) {
  const [form, setForm] = useState<ReverseForm>({
    make: "", model: "", variant: "", manufacturingYear: "", engineCc: "", fuel: "", transmission: "", drivetrain: "",
    assessmentYear: String(data.settings.assessmentYear), importType: "direct", taxCategoryCode: "", totalComponents: "all",
    finalTaxesKes: "", extraDepreciationPct: "0", assumedDepreciationPct: "", isRounded: false, roundingPrecision: "",
    sourceReference: "", dateReceived: "", notes: "", importDutyKes: "", exciseDutyKes: "", vatKes: "", rdlKes: "", idfKes: "", customsValueKes: "",
  });
  const [preview, setPreview] = useState<ReverseResult | null>(null);
  const [notice, setNotice] = useState("");
  const queryClient = useQueryClient();
  const previewFn = useServerFn(previewIntelligenceReverse);
  const saveFn = useServerFn(saveIntelligenceReference);
  const previewMutation = useMutation({ mutationFn: () => previewFn({ data: {
    reference: {
      make: form.make, model: form.model, variant: form.variant || null, manufacturingYear: Number(form.manufacturingYear),
      engineCc: form.engineCc ? Number(form.engineCc) : null, fuel: form.fuel || null, transmission: form.transmission || null,
      drivetrain: form.drivetrain || null, assessmentYear: Number(form.assessmentYear), importType: form.importType,
      taxCategoryCode: form.taxCategoryCode as (typeof categoryOptions)[number][0], totalComponents: form.totalComponents,
      finalTaxesKes: Number(form.finalTaxesKes), extraDepreciationPct: Number(form.extraDepreciationPct) / 100,
      assumedDepreciationPct: form.assumedDepreciationPct === "" ? null : Number(form.assumedDepreciationPct) / 100,
      isRounded: form.isRounded, roundingPrecision: form.roundingPrecision ? Number(form.roundingPrecision) : null,
      sourceReference: form.sourceReference || null, dateReceived: form.dateReceived || null, notes: form.notes || null,
      importDutyKes: form.importDutyKes ? Number(form.importDutyKes) : null,
      exciseDutyKes: form.exciseDutyKes ? Number(form.exciseDutyKes) : null,
      vatKes: form.vatKes ? Number(form.vatKes) : null, rdlKes: form.rdlKes ? Number(form.rdlKes) : null,
      idfKes: form.idfKes ? Number(form.idfKes) : null, customsValueKes: form.customsValueKes ? Number(form.customsValueKes) : null,
    },
    forwardToleranceKes: data.settings.forwardToleranceKes,
  } }), onSuccess: (value) => { setPreview(value); setNotice(""); }, onError: (error) => toast.error(error.message) });
  const saveMutation = useMutation({ mutationFn: () => saveFn({ data: {
    reference: {
      make: form.make, model: form.model, variant: form.variant || null, manufacturingYear: Number(form.manufacturingYear),
      engineCc: form.engineCc ? Number(form.engineCc) : null, fuel: form.fuel || null, transmission: form.transmission || null,
      drivetrain: form.drivetrain || null, assessmentYear: Number(form.assessmentYear), importType: form.importType,
      taxCategoryCode: form.taxCategoryCode as (typeof categoryOptions)[number][0], totalComponents: form.totalComponents,
      finalTaxesKes: Number(form.finalTaxesKes), extraDepreciationPct: Number(form.extraDepreciationPct) / 100,
      assumedDepreciationPct: form.assumedDepreciationPct === "" ? null : Number(form.assumedDepreciationPct) / 100,
      isRounded: form.isRounded, roundingPrecision: form.roundingPrecision ? Number(form.roundingPrecision) : null,
      sourceReference: form.sourceReference || null, dateReceived: form.dateReceived || null, notes: form.notes || null,
      importDutyKes: form.importDutyKes ? Number(form.importDutyKes) : null,
      exciseDutyKes: form.exciseDutyKes ? Number(form.exciseDutyKes) : null,
      vatKes: form.vatKes ? Number(form.vatKes) : null, rdlKes: form.rdlKes ? Number(form.rdlKes) : null,
      idfKes: form.idfKes ? Number(form.idfKes) : null, customsValueKes: form.customsValueKes ? Number(form.customsValueKes) : null,
    }, forwardToleranceKes: data.settings.forwardToleranceKes,
  } }), onSuccess: async (result) => {
    await queryClient.invalidateQueries({ queryKey: ["intelligence", "workspace"] });
    setNotice(result.reverse.impliedCrspKes == null ? "Tax reference saved. CRSP remains unresolved until the missing depreciation input is supplied." : `Reference and reverse calculation saved. Confidence: ${result.reverse.suggestedConfidence.toUpperCase()}.`);
    setPreview(result.reverse);
  }, onError: (error) => toast.error(error.message) });

  const set = (key: keyof ReverseForm, value: string | boolean) => { setForm((current) => ({ ...current, [key]: value })); setPreview(null); };
  const valid = form.make.trim() && form.model.trim() && Number(form.manufacturingYear) > 1949 && Number(form.assessmentYear) >= Number(form.manufacturingYear) && form.taxCategoryCode && Number(form.finalTaxesKes) > 0;

  return <div className="space-y-5">
    <Card><CardHeader><CardTitle className="text-base">Enter a KRA tax reference</CardTitle><p className="text-sm text-muted-foreground">A preview works the total back through the active workbook. Save only after reviewing the result and assumptions.</p></CardHeader>
      <CardContent><form className="space-y-5" onSubmit={(event) => { event.preventDefault(); previewMutation.mutate(); }}>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Field label="Make"><Input required maxLength={120} value={form.make} onChange={(event) => set("make", event.target.value)} /></Field>
          <Field label="Model"><Input required maxLength={180} value={form.model} onChange={(event) => set("model", event.target.value)} /></Field>
          <Field label="Variant (optional)"><Input maxLength={180} value={form.variant} onChange={(event) => set("variant", event.target.value)} /></Field>
          <Field label="Manufacturing year"><Input type="number" min="1950" max="2100" required value={form.manufacturingYear} onChange={(event) => set("manufacturingYear", event.target.value)} /></Field>
          <Field label="Engine cc (optional)"><Input type="number" min="1" value={form.engineCc} onChange={(event) => set("engineCc", event.target.value)} /></Field>
          <Field label="Fuel (optional)"><Input maxLength={60} value={form.fuel} onChange={(event) => set("fuel", event.target.value)} /></Field>
          <Field label="Transmission (optional)"><Input maxLength={80} value={form.transmission} onChange={(event) => set("transmission", event.target.value)} /></Field>
          <Field label="Drivetrain (optional)"><Input maxLength={80} value={form.drivetrain} onChange={(event) => set("drivetrain", event.target.value)} /></Field>
          <Field label="Assessment year"><Input type="number" min="1950" max="2100" required value={form.assessmentYear} onChange={(event) => set("assessmentYear", event.target.value)} /></Field>
          <Field label="Import schedule"><SelectField ariaLabel="Import schedule" value={form.importType} onChange={(value) => set("importType", value as ImportType)}><option value="direct">Direct import</option><option value="previously_registered">Previously registered</option></SelectField></Field>
          <Field label="Workbook tax category"><SelectField ariaLabel="Workbook tax category" value={form.taxCategoryCode} onChange={(value) => set("taxCategoryCode", value)}><option value="">Choose a category</option>{categoryOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</SelectField></Field>
          <Field label="Tax total includes"><SelectField ariaLabel="Tax total components" value={form.totalComponents} onChange={(value) => set("totalComponents", value as ReverseForm["totalComponents"])}><option value="all">All workbook components</option><option value="duty_excise_vat">Duty, excise and VAT only</option></SelectField></Field>
          <Field label="Quoted tax total (KES)"><Input type="number" min="0.01" step="0.01" required value={form.finalTaxesKes} onChange={(event) => set("finalTaxesKes", event.target.value)} /></Field>
          <Field label="Extra depreciation (%)"><Input type="number" min="0" max="99" step="0.01" value={form.extraDepreciationPct} onChange={(event) => set("extraDepreciationPct", event.target.value)} /></Field>
          <Field label="Assumed depreciation (%)"><Input type="number" min="0" max="99" step="0.01" placeholder="Leave blank unless explicit" value={form.assumedDepreciationPct} onChange={(event) => set("assumedDepreciationPct", event.target.value)} /></Field>
        </div>
        <div className="rounded-lg border border-border p-3">
          <p className="mb-3 text-xs font-semibold uppercase text-muted-foreground">Optional source figures</p>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {(["importDutyKes", "exciseDutyKes", "vatKes", "rdlKes", "idfKes", "customsValueKes"] as const).map((key) => <Field key={key} label={`${key.replace("Kes", "").replace(/([A-Z])/g, " $1").trim()} (KES, optional)`}><Input type="number" min="0" step="0.01" value={form[key]} onChange={(event) => set(key, event.target.value)} /></Field>)}
            <Field label="Source reference (optional)"><Input maxLength={200} value={form.sourceReference} onChange={(event) => set("sourceReference", event.target.value)} /></Field>
            <Field label="Date received (optional)"><Input type="date" value={form.dateReceived} onChange={(event) => set("dateReceived", event.target.value)} /></Field>
            <Field label="Rounded source figure"><label className="glass-field flex h-10 items-center gap-2 rounded-md border border-input px-3 text-sm"><input type="checkbox" checked={form.isRounded} onChange={(event) => set("isRounded", event.target.checked)} />Mark as rounded</label></Field>
            {form.isRounded && <Field label="Rounding precision (KES)"><Input type="number" min="0.01" step="0.01" value={form.roundingPrecision} onChange={(event) => set("roundingPrecision", event.target.value)} /></Field>}
          </div>
          <div className="mt-3"><Field label="Notes (optional)"><textarea className="glass-field min-h-20 w-full rounded-md border border-input px-3 py-2 text-sm" maxLength={3000} value={form.notes} onChange={(event) => set("notes", event.target.value)} /></Field></div>
        </div>
        <Button type="submit" disabled={!valid || previewMutation.isPending}><ArrowLeftRight />{previewMutation.isPending ? "Calculating…" : "Preview reverse calculation"}</Button>
      </form></CardContent>
    </Card>

    {preview && <Card className="border-primary/30"><CardHeader><CardTitle className="text-base">Reverse-calculation preview</CardTitle></CardHeader><CardContent className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3"><div className="glass-chip rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">Customs value from quoted taxes</p><p className="mt-1 font-display font-semibold tabular-nums">{money(preview.customsValueKes)}</p></div><div className="glass-chip rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">Implied CRSP</p><p className="mt-1 font-display font-semibold tabular-nums text-acid">{preview.impliedCrspKes == null ? "Unresolved" : money(preview.impliedCrspKes)}</p></div><div className="glass-chip rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">Forward verification</p><p className="mt-1 font-semibold">{preview.forwardVerification.withinTolerance == null ? "Not available" : preview.forwardVerification.withinTolerance ? `Within KES ${preview.forwardVerification.toleranceKes}` : "Outside tolerance"}</p></div></div>
      <div className="space-y-2">{preview.missingInputs.map((item) => <p key={item} className="flex items-start gap-2 text-sm text-destructive"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />{item}</p>)}{preview.warnings.map((item) => <p key={item} className="text-xs text-muted-foreground">{item}</p>)}</div>
      {preview.roundingRange && <p className="text-sm">Rounding range: {money(preview.roundingRange.minKes)} – {money(preview.roundingRange.maxKes)}</p>}
      {notice && <p role="status" className="text-sm text-primary">{notice}</p>}
      <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>{saveMutation.isPending ? "Saving…" : "Confirm and save tax reference"}</Button>
    </CardContent></Card>}
  </div>;
}

function ReferencesPanel({ data, latestReverseByRef }: { data: Workspace; latestReverseByRef: Map<string, Workspace["reverses"][number]> }) {
  const run = useServerFn(runIntelligenceReverseForReference);
  const queryClient = useQueryClient();
  const mutation = useMutation({ mutationFn: (referenceId: string) => run({ data: { referenceId } }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ["intelligence", "workspace"] }), onError: (error) => toast.error(error.message) });
  const [filter, setFilter] = useState("");
  const visible = data.references.filter((row) => `${row.make} ${row.model} ${row.variant ?? ""} ${row.manufacturing_year}`.toLowerCase().includes(filter.toLowerCase()));

  return <Card><CardHeader><CardTitle className="text-base">KRA tax reference database</CardTitle><p className="text-sm text-muted-foreground">Raw source figures stay separate from implied CRSP values. New versions are retained in history.</p><Input aria-label="Filter tax references" placeholder="Filter by make, model or year" value={filter} onChange={(event) => setFilter(event.target.value)} /></CardHeader><CardContent>
    <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead><tr className="border-b border-border text-xs text-muted-foreground"><th className="p-2">Vehicle</th><th className="p-2">Year</th><th className="p-2">Assessment</th><th className="p-2">Quoted tax total</th><th className="p-2">Implied CRSP</th><th className="p-2">Source</th><th className="p-2">Action</th></tr></thead><tbody>
      {visible.map((row) => { const reverseRow = latestReverseByRef.get(row.id); const result = reverseRow ? savedResult(reverseRow) : null; return <tr key={row.id} className="border-b border-border/70 align-top"><td className="p-2 font-medium">{row.make} {row.model} {row.variant ?? ""}<div className="text-xs text-muted-foreground">{row.engine_cc ?? "—"} cc · {row.fuel ?? "—"}</div></td><td className="p-2 tabular-nums">{row.manufacturing_year}</td><td className="p-2 tabular-nums">{row.assessment_year}</td><td className="p-2 tabular-nums">{money(Number(row.final_taxes_kes))}{row.is_rounded && <div className="text-xs text-muted-foreground">Rounded input</div>}</td><td className="p-2 tabular-nums text-acid">{result?.impliedCrspKes == null ? "Unresolved" : money(result.impliedCrspKes)}<div className="text-[10px] text-muted-foreground">{result?.suggestedConfidence?.toUpperCase() ?? "Not reversed"}</div></td><td className="max-w-40 truncate p-2 text-xs text-muted-foreground">{row.source_reference ?? "—"}</td><td className="p-2"><Button size="sm" variant="outline" disabled={mutation.isPending || !row.tax_category_code} onClick={() => mutation.mutate(row.id)}>{reverseRow ? "Reverse again" : "Reverse"}</Button></td></tr>; })}
      {visible.length === 0 && <tr><td className="p-4 text-sm text-muted-foreground" colSpan={7}>No matching tax references.</td></tr>}
    </tbody></table></div>
  </CardContent></Card>;
}

function CalibrationPanel({ data, latestReverseByRef }: { data: Workspace; latestReverseByRef: Map<string, Workspace["reverses"][number]> }) {
  const candidates = data.references.filter((row) => {
    const inferred = latestReverseByRef.get(row.id)?.inferred_crsp_kes;
    return inferred != null && Number.isFinite(Number(inferred));
  });
  const vehicles = [...new Map(candidates.map((row) => [
    `${row.make.toLocaleLowerCase()}|${row.model.toLocaleLowerCase()}|${(row.variant ?? "").toLocaleLowerCase()}|${row.engine_cc ?? ""}|${(row.fuel ?? "").toLocaleLowerCase()}`,
    { key: `${row.make.toLocaleLowerCase()}|${row.model.toLocaleLowerCase()}|${(row.variant ?? "").toLocaleLowerCase()}|${row.engine_cc ?? ""}|${(row.fuel ?? "").toLocaleLowerCase()}`, label: `${row.make} ${row.model} ${row.variant ?? ""} · ${row.engine_cc ?? "—"} cc`, },
  ])).values()];
  const [vehicleKey, setVehicleKey] = useState(vehicles[0]?.key ?? "");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [method, setMethod] = useState<"mean" | "median" | "weighted" | "model_year">("mean");
  const [modelYear, setModelYear] = useState("");
  const [weights, setWeights] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState("");
  const [report, setReport] = useState<CalibrationReport | null>(null);
  const previewFn = useServerFn(previewIntelligenceCalibration);
  const approveFn = useServerFn(approveIntelligenceCalibration);
  const queryClient = useQueryClient();
  const selected = candidates.filter((row) => `${row.make.toLocaleLowerCase()}|${row.model.toLocaleLowerCase()}|${(row.variant ?? "").toLocaleLowerCase()}|${row.engine_cc ?? ""}|${(row.fuel ?? "").toLocaleLowerCase()}` === vehicleKey);
  const selectedWeights = Object.fromEntries(selectedIds.map((id) => [id, Number(weights[id] ?? "1")]));
  const previews = useMutation({ mutationFn: () => previewFn({ data: { referenceIds: selectedIds, tolerancePct: data.settings.calibrationTolerancePct, weights: selectedWeights } }), onSuccess: (value) => setReport(value.report), onError: (error) => toast.error(error.message) });
  const approve = useMutation({ mutationFn: () => approveFn({ data: { referenceIds: selectedIds, tolerancePct: data.settings.calibrationTolerancePct, weights: selectedWeights, method, modelYear: method === "model_year" ? Number(modelYear) : null, notes: notes || null } }), onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["intelligence", "workspace"] }); toast.success("Approved calibration saved as a new version"); }, onError: (error) => toast.error(error.message) });

  return <div className="space-y-5">
    <Card><CardHeader><CardTitle className="text-base">Select source assessments</CardTitle><p className="text-sm text-muted-foreground">Calibration values are proposals; this page never averages or approves them silently.</p></CardHeader><CardContent className="space-y-4">
      <Field label="Vehicle"><SelectField ariaLabel="Calibration vehicle" value={vehicleKey} onChange={(value) => { setVehicleKey(value); setSelectedIds([]); setReport(null); }}><option value="">Choose vehicle</option>{vehicles.map((vehicle) => <option key={vehicle.key} value={vehicle.key}>{vehicle.label}</option>)}</SelectField></Field>
      <div className="space-y-2">{selected.map((reference) => {
        const checked = selectedIds.includes(reference.id);
        const reverse = latestReverseByRef.get(reference.id);
        return <label key={reference.id} className="glass-chip flex flex-wrap items-center gap-3 rounded-md border border-border p-3 text-sm">
          <input type="checkbox" checked={checked} onChange={(event) => { setSelectedIds((ids) => event.target.checked ? [...ids, reference.id] : ids.filter((id) => id !== reference.id)); setReport(null); }} />
          <span className="min-w-24">{reference.manufacturing_year}</span><span className="min-w-32 flex-1 tabular-nums">{money(Number(reverse?.inferred_crsp_kes))}</span>
          <span className="text-xs text-muted-foreground">{reference.is_rounded ? (reference.rounding_precision == null ? "Rounded · precision unknown" : "Rounded") : "Precision not marked"}</span>
          {method === "weighted" && <Input aria-label={`Weight for ${reference.manufacturing_year}`} className="w-24" type="number" min="0.01" step="0.1" value={weights[reference.id] ?? "1"} onChange={(event) => setWeights((all) => ({ ...all, [reference.id]: event.target.value }))} />}
        </label>;
      })}</div>
      <div className="flex flex-wrap items-center gap-2"><Button variant="outline" onClick={() => { if (selected.length > 0) setSelectedIds(selected.map((row) => row.id)); }} disabled={selected.length === 0}>Select all shown</Button><Button onClick={() => previews.mutate()} disabled={selectedIds.length === 0 || previews.isPending}><ChartNoAxesCombined />{previews.isPending ? "Comparing…" : "Compare selected references"}</Button></div>
    </CardContent></Card>

    {report && <Card><CardHeader><CardTitle className="text-base">Calibration comparison</CardTitle><p className="text-sm text-muted-foreground">{report.count} sources · {report.status} · spread {report.spreadPct.toFixed(2)}%</p></CardHeader><CardContent className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{[["Mean", report.meanKes], ["Median", report.medianKes], ["Minimum", report.minKes], ["Maximum", report.maxKes], ["Std. deviation", report.standardDeviationKes]].map(([label, amount]) => <div key={String(label)} className="glass-chip rounded-md border border-border p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-sm font-semibold tabular-nums">{money(Number(amount))}</p></div>)}</div>
      {report.warnings.map((warning) => <p key={warning} className="flex items-start gap-2 text-xs text-muted-foreground"><CircleAlert className="h-4 w-4 shrink-0" />{warning}</p>)}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Candidate method"><SelectField ariaLabel="Calibration method" value={method} onChange={(value) => setMethod(value as typeof method)}><option value="mean">Mean</option><option value="median">Median</option><option value="weighted">Weighted average (set weights above)</option><option value="model_year">Manufacturing-year specific</option></SelectField></Field>
        {method === "model_year" && <Field label="Manufacturing year"><SelectField ariaLabel="Manufacturing year for calibration" value={modelYear} onChange={setModelYear}><option value="">Choose year</option>{report.byYear.map((item) => <option key={item.manufacturingYear} disabled={item.impliedCrspKes == null} value={item.manufacturingYear}>{item.manufacturingYear} · {item.impliedCrspKes == null ? "Conflicting references" : money(item.impliedCrspKes)}</option>)}</SelectField></Field>}
      </div>
      <Field label="Approval notes (optional)"><Input maxLength={1000} value={notes} onChange={(event) => setNotes(event.target.value)} /></Field>
      <div className="rounded-md border border-border p-3 text-xs text-muted-foreground">Method value: {method === "model_year" ? (report.byYear.find((item) => item.manufacturingYear === Number(modelYear))?.impliedCrspKes == null ? "Choose a year without conflicting references" : money(report.byYear.find((item) => item.manufacturingYear === Number(modelYear))?.impliedCrspKes)) : money(report.methods[method])}. Approval requires an administrator and creates a new, audited version.</div>
      <Button disabled={!data.isAdmin || (method === "model_year" && !modelYear) || approve.isPending} onClick={() => approve.mutate()}><ShieldCheck />{!data.isAdmin ? "Admin approval required" : approve.isPending ? "Approving…" : "Approve selected method"}</Button>
    </CardContent></Card>}
  </div>;
}

function EstimatesPanel({ data, approvedValues }: { data: Workspace; approvedValues: Workspace["calibratedValues"] }) {
  const [valueId, setValueId] = useState(approvedValues[0]?.id ?? "");
  const [years, setYears] = useState("2022, 2023");
  const [assessmentYear, setAssessmentYear] = useState(String(data.settings.assessmentYear));
  const [extra, setExtra] = useState("0");
  const [assumption, setAssumption] = useState("");
  const [result, setResult] = useState<{ result: { manufacturingYear: number; ageYears: number; depreciationLabel: string; standardDepreciationPct: number | null; assumedDepreciationPct: number | null; depreciationDefined: boolean; estimatedTaxesKes: number | null; warnings: string[] }[]; savedCount: number } | null>(null);
  const estimateFn = useServerFn(estimateIntelligenceYears);
  const queryClient = useQueryClient();
  const mutation = useMutation({ mutationFn: () => estimateFn({ data: {
    calibratedValueId: valueId,
    manufacturingYears: years.split(/[\s,;]+/).filter(Boolean).map(Number),
    assessmentYear: Number(assessmentYear),
    extraDepreciationPct: Number(extra) / 100,
    assumedDepreciationPct: assumption === "" ? null : Number(assumption) / 100,
  } }), onSuccess: async (value) => { setResult(value); await queryClient.invalidateQueries({ queryKey: ["intelligence", "workspace"] }); }, onError: (error) => toast.error(error.message) });
  const output = result;

  return <div className="space-y-5">
    <Card><CardHeader><CardTitle className="text-base">Estimate missing manufacturing years</CardTitle><p className="text-sm text-muted-foreground">Requires an administrator-approved CRSP calibration. Every tax result remains an estimate.</p></CardHeader><CardContent>
      <form className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" onSubmit={(event) => { event.preventDefault(); mutation.mutate(); }}>
        <Field label="Approved CRSP source"><SelectField ariaLabel="Approved CRSP source" value={valueId} onChange={setValueId}><option value="">Choose approved value</option>{approvedValues.map((row) => <option key={row.id} value={row.id}>{money(Number(row.value))} · {row.method}{row.manufacturing_year ? ` · ${row.manufacturing_year}` : ""}</option>)}</SelectField></Field>
        <Field label="Manufacturing years"><Input aria-label="Manufacturing years" placeholder="2022, 2023" value={years} onChange={(event) => setYears(event.target.value)} /></Field>
        <Field label="Assessment year"><Input type="number" min="1950" max="2100" value={assessmentYear} onChange={(event) => setAssessmentYear(event.target.value)} /></Field>
        <Field label="Extra depreciation (%)"><Input type="number" min="0" max="99" step="0.01" value={extra} onChange={(event) => setExtra(event.target.value)} /></Field>
        <Field label="Assumed depreciation (%)"><Input type="number" min="0" max="99" step="0.01" placeholder="Required only when workbook is silent" value={assumption} onChange={(event) => setAssumption(event.target.value)} /></Field>
        <div className="flex items-end"><Button className="w-full" type="submit" disabled={!valueId || mutation.isPending}><Gauge />{mutation.isPending ? "Estimating…" : "Calculate provisional estimates"}</Button></div>
      </form>
    </CardContent></Card>
    {output && <Card><CardHeader><CardTitle className="text-base">Estimate results</CardTitle><p className="text-xs text-muted-foreground">Saved {output.savedCount} estimate(s); unresolved years are not assigned a tax total.</p></CardHeader><CardContent className="space-y-3">
      {output.result.map((item) => <div key={item.manufacturingYear} className="rounded-md border border-border p-3"><div className="flex flex-wrap justify-between gap-2"><div><p className="font-medium">{item.manufacturingYear} · age {item.ageYears}</p><p className="text-xs text-muted-foreground">{item.depreciationLabel} · {item.standardDepreciationPct == null ? "No workbook band" : `${(item.standardDepreciationPct * 100).toFixed(2)}% workbook depreciation`}{item.assumedDepreciationPct != null ? ` · ${item.assumedDepreciationPct * 100}% explicit assumption` : ""}</p></div><p className="font-semibold tabular-nums text-acid">{item.estimatedTaxesKes == null ? "Unresolved" : money(item.estimatedTaxesKes)}</p></div><div className="mt-2 space-y-1">{item.warnings.map((warning) => <p key={warning} className="text-xs text-muted-foreground">{warning}</p>)}</div></div>)}
    </CardContent></Card>}
    {approvedValues.length === 0 && <div className="flex items-start gap-2 rounded-md border border-border p-4 text-sm text-muted-foreground"><CircleAlert className="h-4 w-4 shrink-0" />There is no approved CRSP value available yet. Complete a calibration and obtain administrator approval first.</div>}
    {data.estimates.length > 0 && <Card><CardHeader><CardTitle className="text-base">Saved estimates</CardTitle></CardHeader><CardContent className="space-y-2">{data.estimates.slice(0, 20).map((estimate) => <div key={estimate.id} className="flex flex-wrap justify-between gap-2 border-t border-border py-2 text-sm"><span>{estimate.manufacturing_year} · assessment {estimate.assessment_year}</span><span className="tabular-nums">{money(Number(estimate.estimated_taxes_kes))} · {estimate.status}</span></div>)}</CardContent></Card>}
  </div>;
}

function HistoryPanel({ data }: { data: Workspace }) {
  const rows = [
    ...data.reverses.map((row) => ({ id: row.id, date: row.created_at, type: "Reverse calculation", detail: row.confidence.toUpperCase(), amount: row.inferred_crsp_kes == null ? null : Number(row.inferred_crsp_kes) })),
    ...data.estimates.map((row) => ({ id: row.id, date: row.created_at, type: "Missing-year estimate", detail: `${row.manufacturing_year} · assessment ${row.assessment_year} · ${row.status.toUpperCase()}`, amount: Number(row.estimated_taxes_kes) })),
    ...data.audit.map((row) => ({ id: row.id, date: row.created_at, type: `Saved ${row.entity}`, detail: `${row.action.toUpperCase()} · ${row.notes ?? "Audit record"}`, amount: null as number | null })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  return <Card><CardHeader><CardTitle className="text-base">Permanent calculation and change history</CardTitle><p className="text-sm text-muted-foreground">Source inputs and prior versions are retained. Updated values are recorded as new history.</p></CardHeader><CardContent>
    <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-left text-sm"><thead><tr className="border-b border-border text-xs text-muted-foreground"><th className="p-2">Date</th><th className="p-2">Record type</th><th className="p-2">Details</th><th className="p-2">Value</th></tr></thead><tbody>{rows.slice(0, 300).map((row) => <tr key={row.id} className="border-b border-border/70"><td className="p-2 text-xs">{new Date(row.date).toLocaleString()}</td><td className="p-2 font-medium">{row.type}</td><td className="max-w-[420px] p-2 text-xs text-muted-foreground">{row.detail}</td><td className="p-2 tabular-nums">{row.amount == null ? "—" : money(row.amount)}</td></tr>)}{rows.length === 0 && <tr><td className="p-4 text-muted-foreground" colSpan={4}>No history records yet.</td></tr>}</tbody></table></div>
  </CardContent></Card>;
}

function RulesPanel({ data }: { data: Workspace }) {
  const [assessmentYear, setAssessmentYear] = useState(String(data.settings.assessmentYear));
  const [tolerance, setTolerance] = useState(String(data.settings.calibrationTolerancePct));
  const [forwardTolerance, setForwardTolerance] = useState(String(data.settings.forwardToleranceKes));
  const [notes, setNotes] = useState("");
  const update = useServerFn(updateIntelligenceSettings);
  const queryClient = useQueryClient();
  const mutation = useMutation({ mutationFn: () => update({ data: { assessmentYear: Number(assessmentYear), calibrationTolerancePct: Number(tolerance), forwardToleranceKes: Number(forwardTolerance), notes: notes || null } }), onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["intelligence", "workspace"] }); toast.success("A new settings version was saved"); }, onError: (error) => toast.error(error.message) });
  return <div className="space-y-5">
    <Card><CardHeader><CardTitle className="text-base">Workbook source and active calculation rules</CardTitle><p className="text-sm text-muted-foreground">2025-labelled workbook schedule applied as the 2026 reference. Rates below are loaded from the stored workbook version, not typed into this screen.</p></CardHeader><CardContent className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3"><div><p className="text-xs text-muted-foreground">CRSP schedule</p><p className="mt-1 text-sm font-medium">{data.activeDatasetName ?? "Not available"}</p></div><div><p className="text-xs text-muted-foreground">Tax rule version</p><p className="mt-1 text-sm font-medium">{data.taxRuleVersionName ?? data.taxRuleVersionId}</p></div><div><p className="text-xs text-muted-foreground">Depreciation rule version</p><p className="mt-1 text-sm font-medium">{data.depreciationVersionId}</p></div></div>
      <div className="overflow-x-auto"><table className="w-full min-w-[650px] text-left text-xs"><thead><tr className="border-b border-border text-muted-foreground"><th className="p-2">Category</th><th className="p-2">Import type</th><th className="p-2">Tax component</th><th className="p-2">Rate / amount</th><th className="p-2">Workbook formula/source</th><th className="p-2">Status</th></tr></thead><tbody>{data.taxRules.map((rule) => <tr key={rule.id} className="border-b border-border/70"><td className="p-2">{rule.category_code}</td><td className="p-2">{rule.import_type}</td><td className="p-2">{rule.name}</td><td className="p-2 tabular-nums">{rule.rate == null ? rule.fixed_amount == null ? "—" : money(Number(rule.fixed_amount)) : `${(Number(rule.rate) * 100).toFixed(2)}%`}</td><td className="max-w-72 p-2 text-muted-foreground">{rule.formula || rule.source || "—"}</td><td className="p-2">{rule.verification_status}</td></tr>)}</tbody></table></div>
      <div className="overflow-x-auto"><table className="w-full min-w-[420px] text-left text-xs"><thead><tr className="border-b border-border text-muted-foreground"><th className="p-2">Import schedule</th><th className="p-2">Age band</th><th className="p-2">Rate</th><th className="p-2">Source</th></tr></thead><tbody>{data.depreciationRules.map((rule) => <tr key={rule.id} className="border-b border-border/70"><td className="p-2">{rule.import_type}</td><td className="p-2">{rule.label}</td><td className="p-2 tabular-nums">{(Number(rule.rate) * 100).toFixed(2)}%</td><td className="p-2 text-muted-foreground">{rule.source ?? "—"}</td></tr>)}</tbody></table></div>
    </CardContent></Card>
    <Card><CardHeader><CardTitle className="text-base">Versioned Intelligence settings</CardTitle><p className="text-sm text-muted-foreground">Assessment year and comparison tolerances are configurable. Tax and depreciation rates remain sourced from the workbook.</p></CardHeader><CardContent>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><Field label="Assessment year"><Input type="number" min="2020" max="2100" value={assessmentYear} onChange={(event) => setAssessmentYear(event.target.value)} /></Field><Field label="Calibration tolerance (%)"><Input type="number" min="0.01" step="0.1" value={tolerance} onChange={(event) => setTolerance(event.target.value)} /></Field><Field label="Forward tolerance (KES)"><Input type="number" min="0" step="0.01" value={forwardTolerance} onChange={(event) => setForwardTolerance(event.target.value)} /></Field><Field label="Version notes"><Input maxLength={1000} value={notes} onChange={(event) => setNotes(event.target.value)} /></Field></div>
      <div className="mt-3 flex flex-wrap items-center gap-3"><Button disabled={!data.isAdmin || mutation.isPending} onClick={() => mutation.mutate()}><SlidersHorizontal />{!data.isAdmin ? "Admin access required" : mutation.isPending ? "Saving…" : "Save new settings version"}</Button><span className="text-xs text-muted-foreground">{data.ruleVersions.length} prior settings version(s)</span></div>
    </CardContent></Card>
  </div>;
}