import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { reverseEngineer } from "@/lib/crsp-engine/reverse";
import { calibrateReferences } from "@/lib/crsp-engine/calibration";
import { estimateMissingYears } from "@/lib/crsp-engine/estimate";
import type { CategoryCode, DepreciationRule, ImportType, TaxRule } from "@/lib/calculator/types";
import type { CalibrationMethod, CalibrationReference, EstimateInput, ReverseInput, ReverseResult } from "@/lib/crsp-engine/types";
import type { Database, Json } from "@/integrations/supabase/types";

type IntelligenceClient = SupabaseClient<Database>;

const categoryCodes = [
  "UNDER_1500CC", "OVER_1500CC", "LARGE_ENGINE", "ELECTRIC_PASSENGER", "SCHOOL_BUS_PUBLIC",
  "PRIME_MOVER", "TRAILER", "AMBULANCE", "MOTORCYCLE", "SPECIAL_PURPOSE", "HEAVY_MACHINERY",
] as const;

const referenceSchema = z.object({
  make: z.string().trim().min(1).max(120),
  model: z.string().trim().min(1).max(180),
  variant: z.string().trim().max(180).nullable().default(null),
  manufacturingYear: z.number().int().min(1950).max(2100),
  engineCc: z.number().int().positive().max(30000).nullable().default(null),
  fuel: z.string().trim().max(60).nullable().default(null),
  transmission: z.string().trim().max(80).nullable().default(null),
  drivetrain: z.string().trim().max(80).nullable().default(null),
  assessmentYear: z.number().int().min(1950).max(2100).default(2026),
  importType: z.enum(["direct", "previously_registered"]),
  taxCategoryCode: z.enum(categoryCodes),
  totalComponents: z.enum(["all", "duty_excise_vat"]).default("all"),
  finalTaxesKes: z.number().positive().max(1_000_000_000),
  isRounded: z.boolean().default(false),
  roundingPrecision: z.number().positive().max(1_000_000).nullable().default(null),
  extraDepreciationPct: z.number().min(0).max(0.99).default(0),
  assumedDepreciationPct: z.number().min(0).max(0.99).nullable().default(null),
  importDutyKes: z.number().nonnegative().nullable().default(null),
  exciseDutyKes: z.number().nonnegative().nullable().default(null),
  vatKes: z.number().nonnegative().nullable().default(null),
  rdlKes: z.number().nonnegative().nullable().default(null),
  idfKes: z.number().nonnegative().nullable().default(null),
  customsValueKes: z.number().positive().nullable().default(null),
  sourceReference: z.string().trim().max(200).nullable().default(null),
  dateReceived: z.string().date().nullable().default(null),
  notes: z.string().trim().max(3000).nullable().default(null),
}).refine((value) => value.assessmentYear >= value.manufacturingYear, {
  message: "Assessment year must be the same as or later than manufacturing year.",
  path: ["assessmentYear"],
});

type ReferenceInput = z.infer<typeof referenceSchema>;

function reverseInput(reference: ReferenceInput, forwardToleranceKes: number): ReverseInput {
  return {
    finalTaxesKes: reference.finalTaxesKes,
    importType: reference.importType,
    taxCategoryCode: reference.taxCategoryCode as CategoryCode,
    ageYears: reference.assessmentYear - reference.manufacturingYear,
    extraDepreciationPct: reference.extraDepreciationPct,
    totalComponents: reference.totalComponents,
    assumedDepreciationPct: reference.assumedDepreciationPct,
    isRounded: reference.isRounded,
    roundingPrecision: reference.roundingPrecision,
    forwardToleranceKes,
  };
}

async function loadRules() {
  const { loadActiveRuleSet } = await import("@/lib/rules.server");
  return loadActiveRuleSet();
}

async function isAdmin(supabase: IntelligenceClient, userId: string): Promise<boolean> {
  const { data, error } = await supabase.from("user_roles").select("role").eq("user_id", userId);
  if (error) throw new Error("Could not check account permissions.");
  return (data ?? []).some((row: { role: string }) => row.role === "admin");
}

async function requireAdmin(supabase: IntelligenceClient, userId: string): Promise<void> {
  if (!(await isAdmin(supabase, userId))) throw new Error("Administrator access is required for this action.");
}

async function reverseAndSave(
  supabase: IntelligenceClient,
  reference: ReferenceInput,
  referenceId: string,
  actorId: string,
  forwardToleranceKes: number,
  taxRules: TaxRule[],
  depreciationRules: DepreciationRule[],
): Promise<ReverseResult> {
  const result = reverseEngineer(reverseInput(reference, forwardToleranceKes), taxRules, depreciationRules);
  const { error } = await supabase.from("reverse_engineering_results").insert({
    created_by: actorId,
    reference_id: referenceId,
    input: { ...reference, forwardToleranceKes },
    result,
    forward: result.forwardVerification,
    confidence: result.suggestedConfidence,
    inferred_crsp_kes: result.impliedCrspKes,
    forward_calculated_kes: result.forwardVerification.recalculatedTaxesKes,
    difference_kes: result.forwardVerification.differenceKes,
    notes: result.warnings.join(" ") || null,
  });
  if (error) throw new Error(error.message);
  return result;
}

const reverseSchema = z.object({ reference: referenceSchema, forwardToleranceKes: z.number().min(0).max(100_000).default(1) });

export const previewIntelligenceReverse = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => reverseSchema.parse(input))
  .handler(async ({ data }) => {
    const rules = await loadRules();
    return reverseEngineer(
      reverseInput(data.reference, data.forwardToleranceKes),
      rules.taxRules,
      rules.depreciationRules,
    );
  });

export const saveIntelligenceReference = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => reverseSchema.parse(input))
  .handler(async ({ data, context }) => {
    const rules = await loadRules();
    const preview = reverseEngineer(reverseInput(data.reference, data.forwardToleranceKes), rules.taxRules, rules.depreciationRules);
    const { data: reference, error } = await context.supabase
      .from("insider_tax_references")
      .insert({
        created_by: context.userId,
        make: data.reference.make,
        model: data.reference.model,
        variant: data.reference.variant,
        manufacturing_year: data.reference.manufacturingYear,
        engine_cc: data.reference.engineCc,
        fuel: data.reference.fuel,
        transmission: data.reference.transmission,
        drivetrain: data.reference.drivetrain,
        assessment_year: data.reference.assessmentYear,
        import_category: data.reference.importType,
        tax_category_code: data.reference.taxCategoryCode,
        total_components: data.reference.totalComponents,
        final_taxes_kes: data.reference.finalTaxesKes,
        is_rounded: data.reference.isRounded,
        rounding_precision: data.reference.roundingPrecision,
        import_duty_kes: data.reference.importDutyKes,
        excise_duty_kes: data.reference.exciseDutyKes,
        vat_kes: data.reference.vatKes,
        rdl_kes: data.reference.rdlKes,
        idf_kes: data.reference.idfKes,
        customs_value_kes: data.reference.customsValueKes,
        extra_depreciation_pct: data.reference.extraDepreciationPct,
        standard_depreciation_pct: preview.depreciationRuleId === null
          ? data.reference.assumedDepreciationPct
          : preview.standardDepreciationPct,
        source_reference: data.reference.sourceReference,
        date_received: data.reference.dateReceived,
        notes: data.reference.notes,
      })
      .select("id")
      .single();
    if (error || !reference) {
      if (error?.code === "23505") throw new Error("This tax reference is already saved.");
      throw new Error(error?.message ?? "Could not save this tax reference.");
    }
    const reverse = await reverseAndSave(
      context.supabase,
      data.reference,
      reference.id,
      context.userId,
      data.forwardToleranceKes,
      rules.taxRules,
      rules.depreciationRules,
    );
    return { referenceId: reference.id, reverse };
  });

export const runIntelligenceReverseForReference = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ referenceId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: reference, error } = await context.supabase
      .from("insider_tax_references")
      .select("*")
      .eq("id", data.referenceId)
      .maybeSingle();
    if (error || !reference) throw new Error("That saved reference could not be found.");
    if (!reference.tax_category_code || !categoryCodes.includes(reference.tax_category_code as (typeof categoryCodes)[number])) {
      throw new Error("Add a workbook tax category to this reference before reversing it.");
    }
    const rules = await loadRules();
    const input: ReferenceInput = {
      make: reference.make,
      model: reference.model,
      variant: reference.variant,
      manufacturingYear: reference.manufacturing_year,
      engineCc: reference.engine_cc,
      fuel: reference.fuel,
      transmission: reference.transmission,
      drivetrain: reference.drivetrain,
      assessmentYear: reference.assessment_year,
      importType: reference.import_category as ImportType,
      taxCategoryCode: reference.tax_category_code as CategoryCode,
      totalComponents: reference.total_components as ReferenceInput["totalComponents"],
      finalTaxesKes: Number(reference.final_taxes_kes),
      isRounded: reference.is_rounded,
      roundingPrecision: reference.rounding_precision === null ? null : Number(reference.rounding_precision),
      extraDepreciationPct: Number(reference.extra_depreciation_pct),
      assumedDepreciationPct: reference.standard_depreciation_pct === null ? null : Number(reference.standard_depreciation_pct),
      importDutyKes: reference.import_duty_kes === null ? null : Number(reference.import_duty_kes),
      exciseDutyKes: reference.excise_duty_kes === null ? null : Number(reference.excise_duty_kes),
      vatKes: reference.vat_kes === null ? null : Number(reference.vat_kes),
      rdlKes: reference.rdl_kes === null ? null : Number(reference.rdl_kes),
      idfKes: reference.idf_kes === null ? null : Number(reference.idf_kes),
      customsValueKes: reference.customs_value_kes === null ? null : Number(reference.customs_value_kes),
      sourceReference: reference.source_reference,
      dateReceived: reference.date_received,
      notes: reference.notes,
    };
    return reverseAndSave(context.supabase, input, reference.id, context.userId, 1, rules.taxRules, rules.depreciationRules);
  });

export const getIntelligenceWorkspace = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const [references, reverses, groups, values, estimates, audit, settings, roleRows, rules] = await Promise.all([
      context.supabase.from("insider_tax_references").select("*").order("created_at", { ascending: false }).limit(1000),
      context.supabase.from("reverse_engineering_results").select("*").order("created_at", { ascending: false }).limit(1000),
      context.supabase.from("crsp_calibration_groups").select("*").order("created_at", { ascending: false }).limit(500),
      context.supabase.from("calibrated_crsp_values").select("*").order("created_at", { ascending: false }).limit(1000),
      context.supabase.from("missing_year_estimates").select("*").order("created_at", { ascending: false }).limit(1000),
      context.supabase.from("calculation_audit_logs").select("*").order("created_at", { ascending: false }).limit(500),
      context.supabase.from("calculation_rule_versions").select("*").order("created_at", { ascending: false }).limit(100),
      context.supabase.from("user_roles").select("role").eq("user_id", context.userId),
      loadRules(),
    ]);
    if ([references.error, reverses.error, groups.error, values.error, estimates.error, audit.error, settings.error, roleRows.error].some(Boolean)) {
      throw new Error("Could not load saved CRSP Intelligence data.");
    }
    const configRows = settings.data ?? [];
    const activeConfig = configRows.find((row) => row.status === "active");
    const config = activeConfig?.settings as Record<string, number> | undefined;
    return {
      references: references.data ?? [],
      reverses: reverses.data ?? [],
      groups: groups.data ?? [],
      calibratedValues: values.data ?? [],
      estimates: estimates.data ?? [],
      audit: audit.data ?? [],
      ruleVersions: configRows,
      settings: {
        assessmentYear: config?.["assessmentYear"] ?? 2026,
        calibrationTolerancePct: config?.["calibrationTolerancePct"] ?? 5,
        forwardToleranceKes: config?.["forwardToleranceKes"] ?? 1,
      },
      isAdmin: (roleRows.data ?? []).some((row) => row.role === "admin"),
      activeDatasetName: rules.datasetName,
      taxRuleVersionId: rules.taxRuleVersionId,
      taxRuleVersionName: rules.taxRuleVersionName,
      depreciationVersionId: rules.depreciationVersionId,
      taxRules: rules.taxRules,
      depreciationRules: rules.depreciationRules,
    };
  });

const calibrationSchema = z.object({
  referenceIds: z.array(z.string().uuid()).min(1).max(100),
  tolerancePct: z.number().positive().max(100),
  weights: z.record(z.string().uuid(), z.number().positive().max(1_000_000)).optional(),
});

async function buildCalibration(supabase: IntelligenceClient, referenceIds: string[], tolerancePct: number, weights: Record<string, number> = {}) {
  const [referenceQuery, reverseQuery] = await Promise.all([
    supabase.from("insider_tax_references").select("*").in("id", referenceIds),
    supabase.from("reverse_engineering_results").select("*").in("reference_id", referenceIds).order("created_at", { ascending: false }),
  ]);
  if (referenceQuery.error || reverseQuery.error) throw new Error("Could not load the selected reference calculations.");
  const latest = new Map<string, { inferred: number | null; confidence: string }>();
  for (const row of reverseQuery.data ?? []) {
    if (row.reference_id && !latest.has(row.reference_id)) {
      latest.set(row.reference_id, {
        inferred: row.inferred_crsp_kes == null || !Number.isFinite(Number(row.inferred_crsp_kes)) ? null : Number(row.inferred_crsp_kes),
        confidence: row.confidence,
      });
    }
  }
  const selected = referenceQuery.data ?? [];
  if (selected.length !== referenceIds.length) {
    throw new Error("One or more selected tax references could not be found.");
  }
  if (selected.some((reference) => latest.get(reference.id)?.inferred == null)) {
    throw new Error("Run a complete reverse calculation for every selected tax reference before calibrating.");
  }
  const first = selected[0];
  if (!first) throw new Error("Select reference records for one vehicle.");
  const sameVehicle = selected.every((reference) =>
    reference.make.toLocaleLowerCase() === first.make.toLocaleLowerCase()
    && reference.model.toLocaleLowerCase() === first.model.toLocaleLowerCase()
    && (reference.variant ?? "").toLocaleLowerCase() === (first.variant ?? "").toLocaleLowerCase()
    && reference.engine_cc === first.engine_cc
    && (reference.fuel ?? "").toLocaleLowerCase() === (first.fuel ?? "").toLocaleLowerCase()
    && reference.import_category === first.import_category
    && reference.tax_category_code === first.tax_category_code,
  );
  if (!sameVehicle) throw new Error("Calibration references must match one vehicle and one import/tax category.");
  const calibrationReferences: CalibrationReference[] = selected.map((reference) => {
    const reverse = latest.get(reference.id);
    if (!reverse || reverse.inferred == null) throw new Error("A selected reference has no completed reverse calculation.");
    return {
      referenceId: reference.id,
      manufacturingYear: reference.manufacturing_year,
      impliedCrspKes: reverse.inferred,
      isRounded: reference.is_rounded,
      confidence: reverse.confidence as CalibrationReference["confidence"],
      weight: weights[reference.id] ?? 1,
    };
  });
  return {
    report: calibrateReferences(calibrationReferences, tolerancePct),
    references: selected,
    importType: first.import_category as ImportType,
    taxCategoryCode: first.tax_category_code as CategoryCode,
  };
}

export const previewIntelligenceCalibration = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => calibrationSchema.parse(input))
  .handler(async ({ data, context }) => buildCalibration(context.supabase, data.referenceIds, data.tolerancePct, data.weights));

const approveSchema = calibrationSchema.extend({
  method: z.enum(["mean", "median", "weighted", "model_year"]),
  modelYear: z.number().int().min(1950).max(2100).nullable().default(null),
  notes: z.string().trim().max(1000).nullable().default(null),
});

export const approveIntelligenceCalibration = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => approveSchema.parse(input))
  .handler(async ({ data, context }) => {
    await requireAdmin(context.supabase, context.userId);
    const calibration = await buildCalibration(context.supabase, data.referenceIds, data.tolerancePct, data.weights);
    let value: number | null = null;
    if (data.method === "model_year") {
      value = calibration.report.byYear.find((item) => item.manufacturingYear === data.modelYear)?.impliedCrspKes ?? null;
      if (value === null) throw new Error("Choose a manufacturing year included in this calibration.");
    } else {
      value = calibration.report.methods[data.method as Exclude<CalibrationMethod, "model_year">];
    }
    const first = calibration.references[0];
    if (!first || value === null || !Number.isFinite(value) || value <= 0) throw new Error("The selected calibration method has no valid value.");
    const { data: existingGroups, error: groupReadError } = await context.supabase.from("crsp_calibration_groups").select("*");
    if (groupReadError) throw new Error("Could not check existing calibration history.");
    const matching = (existingGroups ?? []).find((group) =>
      group.make.toLocaleLowerCase() === first.make.toLocaleLowerCase()
      && group.model.toLocaleLowerCase() === first.model.toLocaleLowerCase()
      && (group.variant ?? "").toLocaleLowerCase() === (first.variant ?? "").toLocaleLowerCase()
      && group.engine_cc === first.engine_cc
      && (group.fuel ?? "").toLocaleLowerCase() === (first.fuel ?? "").toLocaleLowerCase(),
    );
    let groupId = matching?.id;
    if (!groupId) {
      const { data: created, error } = await context.supabase.from("crsp_calibration_groups").insert({
        make: first.make,
        model: first.model,
        variant: first.variant,
        engine_cc: first.engine_cc,
        fuel: first.fuel,
        transmission: first.transmission,
        drivetrain: first.drivetrain,
        tolerance_pct: data.tolerancePct,
        status: "open",
      }).select("id").single();
      if (error || !created) throw new Error(error?.message ?? "Could not create a calibration history record.");
      groupId = created.id;
    }
    const includedRefs = data.method === "model_year"
      ? calibration.references.filter((reference) => reference.manufacturing_year === data.modelYear)
      : calibration.references;
    const { data: pendingValue, error: valueError } = await context.supabase.from("calibrated_crsp_values").insert({
      group_id: groupId,
      method: data.method,
      value,
      includes_reference_ids: includedRefs.map((reference) => reference.id),
      confidence: "calibrated",
      created_by: context.userId,
      manufacturing_year: data.method === "model_year" ? data.modelYear : null,
      notes: [data.notes, `Calibration includes ${includedRefs.length} reverse-engineered references.`, data.method === "weighted" ? `Weights: ${JSON.stringify(data.weights ?? {})}` : null].filter(Boolean).join(" "),
    }).select("id").single();
    if (valueError || !pendingValue) throw new Error(valueError?.message ?? "Could not save the calibration version.");
    const approvedAt = new Date().toISOString();
    const [valueUpdate, groupUpdate] = await Promise.all([
      context.supabase.from("calibrated_crsp_values").update({ approved_at: approvedAt }).eq("id", pendingValue.id),
      context.supabase.from("crsp_calibration_groups").update({
        tolerance_pct: data.tolerancePct,
        status: calibration.report.status,
        approved_method: data.method,
        approved_crsp_kes: value,
        approved_at: approvedAt,
        approved_by: context.userId,
        notes: data.notes,
      }).eq("id", groupId),
    ]);
    if (valueUpdate.error || groupUpdate.error) throw new Error("The new calibration value was created but approval did not complete; contact an administrator to review the saved history.");
    return { groupId, valueId: pendingValue.id, value, method: data.method };
  });

const estimateSchema = z.object({
  calibratedValueId: z.string().uuid(),
  manufacturingYears: z.array(z.number().int().min(1950).max(2100)).min(1).max(50),
  assessmentYear: z.number().int().min(1950).max(2100).default(2026),
  extraDepreciationPct: z.number().min(0).max(0.99).default(0),
  assumedDepreciationPct: z.number().min(0).max(0.99).nullable().default(null),
});

export const estimateIntelligenceYears = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => estimateSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { data: value, error: valueError } = await context.supabase.from("calibrated_crsp_values").select("*").eq("id", data.calibratedValueId).maybeSingle();
    if (valueError || !value || !value.approved_at) throw new Error("Choose an administrator-approved CRSP calibration before estimating.");
    const { data: group, error: groupError } = await context.supabase.from("crsp_calibration_groups").select("*").eq("id", value.group_id).maybeSingle();
    if (groupError || !group) throw new Error("The approved calibration group could not be found.");
    const { data: references, error: referenceError } = await context.supabase.from("insider_tax_references").select("*").in("id", value.includes_reference_ids);
    if (referenceError || !references?.length) throw new Error("The approved calibration has no source tax references.");
    const first = references[0];
    if (!first?.tax_category_code) throw new Error("The source reference is missing its workbook tax category.");
    if (!references.every((reference) => reference.import_category === first.import_category && reference.tax_category_code === first.tax_category_code)) {
      throw new Error("The selected calibration spans multiple tax categories and cannot be estimated as one rule chain.");
    }
    const rules = await loadRules();
    const input: EstimateInput = {
      approvedCrspKes: Number(value.value),
      crspSource: value.method === "model_year" ? "model_year" : "calibrated",
      importType: first.import_category as ImportType,
      taxCategoryCode: first.tax_category_code as CategoryCode,
      assessmentYear: data.assessmentYear,
      manufacturingYears: [...new Set(data.manufacturingYears)],
      extraDepreciationPct: data.extraDepreciationPct,
      assumedDepreciationPct: data.assumedDepreciationPct,
      depRules: rules.depreciationRules,
      taxRules: rules.taxRules,
    };
    const result = estimateMissingYears(input);
    const insertRows = result.flatMap((item) => {
      if (item.estimatedTaxesKes === null) return [];
      const calculationInput: Json = {
        approvedCrspKes: input.approvedCrspKes,
        crspSource: input.crspSource,
        importType: input.importType,
        taxCategoryCode: input.taxCategoryCode,
        assessmentYear: input.assessmentYear,
        manufacturingYear: item.manufacturingYear,
        extraDepreciationPct: item.extraDepreciationPct,
        assumedDepreciationPct: item.assumedDepreciationPct,
        calibrationValueId: value.id,
        sourceReferenceIds: value.includes_reference_ids,
        workbookVersions: { tax: rules.taxRuleVersionId, depreciation: rules.depreciationVersionId },
        result: {
          ageYears: item.ageYears,
          standardDepreciationPct: item.standardDepreciationPct,
          depreciationDefined: item.depreciationDefined,
          estimatedTaxesKes: item.estimatedTaxesKes,
          warnings: item.warnings,
        },
      };
      return [{
        group_id: group.id,
        manufacturing_year: item.manufacturingYear,
        age_years: item.ageYears,
        standard_depreciation_pct: item.standardDepreciationPct,
        extra_depreciation_pct: item.extraDepreciationPct,
        crsp_source: input.crspSource,
        crsp_kes: item.crspKes,
        estimated_taxes_kes: item.estimatedTaxesKes,
        status: "estimated",
        assessment_year: data.assessmentYear,
        calculation_input: calculationInput,
        notes: item.warnings.join(" ") || "Provisional estimate; not a confirmed tax figure.",
      }];
    });
    let savedCount = 0;
    if (insertRows.length > 0) {
      const { data: saved, error } = await context.supabase.from("missing_year_estimates").insert(insertRows).select("id");
      if (error) throw new Error(error.message);
      savedCount = saved?.length ?? 0;
    }
    return { result, savedCount };
  });

const settingsSchema = z.object({
  assessmentYear: z.number().int().min(2020).max(2100),
  calibrationTolerancePct: z.number().positive().max(100),
  forwardToleranceKes: z.number().min(0).max(100_000),
  notes: z.string().trim().max(1000).nullable().default(null),
});

export const updateIntelligenceSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => settingsSchema.parse(input))
  .handler(async ({ data, context }) => {
    await requireAdmin(context.supabase, context.userId);
    const { data: current, error: readError } = await context.supabase.from("calculation_rule_versions").select("id").eq("status", "active");
    if (readError) throw new Error("Could not read the current Intelligence settings.");
    const effectiveDate = `${data.assessmentYear}-01-01`;
    const { data: created, error: insertError } = await context.supabase.from("calculation_rule_versions").insert({
      name: `CRSP Intelligence settings ${data.assessmentYear}`,
      effective_date: effectiveDate,
      status: "active",
      settings: {
        assessmentYear: data.assessmentYear,
        calibrationTolerancePct: data.calibrationTolerancePct,
        forwardToleranceKes: data.forwardToleranceKes,
      },
      notes: data.notes,
    }).select("id").single();
    if (insertError || !created) throw new Error(insertError?.message ?? "Could not save the new settings version.");
    const priorIds = (current ?? []).map((row) => row.id).filter((id) => id !== created.id);
    if (priorIds.length > 0) {
      const { error } = await context.supabase.from("calculation_rule_versions").update({ status: "retired" }).in("id", priorIds);
      if (error) throw new Error("New settings were saved, but older versions could not be marked as retired.");
    }
    return { id: created.id, settings: { assessmentYear: data.assessmentYear, calibrationTolerancePct: data.calibrationTolerancePct, forwardToleranceKes: data.forwardToleranceKes } };
  });