import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  Camera,
  Check,
  CheckCircle2,
  Loader2,
  Minus,
  Pencil,
  Plus,
  Trash2,
  Utensils,
} from 'lucide-react';
import {
  buildCustomBarcodeProduct,
  extractNutritionLabelFromPhoto,
  parseServingGramsFromLabel,
  round1,
} from '../services/nutrition';
import type { BarcodeProduct } from '../types';
import { useModalBackHandler } from '../utils/backStack';
import { triggerHaptic } from '../utils/feedback';

export interface ScannedMealItem {
  id: string;
  barcode: string;
  name: string;
  product: BarcodeProduct;
  scaleUnit: 'servings' | 'grams';
  servingsCount: number;
  gramsCount: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
  servingLabel: string;
  approxGrams: number;
}

interface BarcodePortionModalProps {
  open: boolean;
  barcode: string;
  initialProduct: BarcodeProduct | null;
  existingItem?: ScannedMealItem | null;
  isBookmarked?: boolean;
  geminiApiKey?: string;
  hapticsEnabled: boolean;
  onClose: () => void;
  onDiscard: () => void;
  onOpenSettings?: () => void;
  onToggleBookmark?: (itemSnapshot: {
    name: string;
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    fiber?: number;
    servingLabel: string;
  }) => void;
  onSaveCustomBarcode: (product: BarcodeProduct, showToast?: boolean) => void;
  onConfirm: (item: ScannedMealItem) => void;
}

export function computePortionMetrics(
  prod: BarcodeProduct,
  unit: 'servings' | 'grams',
  servings: number,
  grams: number
): {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  servingLabel: string;
  approxGrams: number;
  approxServings: number;
} {
  const baseGrams = prod.servingGrams && prod.servingGrams > 0 ? prod.servingGrams : 100;

  if (unit === 'servings') {
    const base = prod.perServing ?? prod.per100g;
    const approxGrams = round1(servings * baseGrams);
    return {
      calories: Math.round(base.calories * servings),
      protein: round1(base.protein * servings),
      carbs: round1(base.carbs * servings),
      fat: round1(base.fat * servings),
      fiber: round1((base.fiber ?? 0) * servings),
      servingLabel:
        servings === 1 ? prod.servingSizeLabel : `${servings} × ${prod.servingSizeLabel}`,
      approxGrams,
      approxServings: servings,
    };
  }

  const approxServings = Math.round((grams / baseGrams) * 100) / 100;
  if (prod.perServing && prod.servingGrams && prod.servingGrams > 0) {
    const ratio = grams / prod.servingGrams;
    return {
      calories: Math.round(prod.perServing.calories * ratio),
      protein: round1(prod.perServing.protein * ratio),
      carbs: round1(prod.perServing.carbs * ratio),
      fat: round1(prod.perServing.fat * ratio),
      fiber: round1((prod.perServing.fiber ?? 0) * ratio),
      servingLabel: `${grams} g`,
      approxGrams: grams,
      approxServings,
    };
  }

  const factor = grams / 100;
  return {
    calories: Math.round(prod.per100g.calories * factor),
    protein: round1(prod.per100g.protein * factor),
    carbs: round1(prod.per100g.carbs * factor),
    fat: round1(prod.per100g.fat * factor),
    fiber: round1((prod.per100g.fiber ?? 0) * factor),
    servingLabel: `${grams} g`,
    approxGrams: grams,
    approxServings,
  };
}

const RULER_TICKS = Array.from({ length: 25 }, (_, i) => i);

export const BarcodePortionModal: React.FC<BarcodePortionModalProps> = ({
  open,
  barcode,
  initialProduct,
  existingItem,
  isBookmarked = false,
  geminiApiKey = '',
  hapticsEnabled,
  onClose,
  onDiscard,
  onOpenSettings,
  onToggleBookmark,
  onSaveCustomBarcode,
  onConfirm,
}) => {
  const needsInitialCustomEntry =
    !existingItem && (!initialProduct || Boolean(initialProduct.missingNutrition));

  const [workingProduct, setWorkingProduct] = useState<BarcodeProduct | null>(
    existingItem?.product ?? initialProduct
  );
  const [scaleUnit, setScaleUnit] = useState<'servings' | 'grams'>(
    existingItem?.scaleUnit ?? 'servings'
  );
  const [servingsCount, setServingsCount] = useState<number>(existingItem?.servingsCount ?? 1);
  const [gramsCount, setGramsCount] = useState<number>(existingItem?.gramsCount ?? 100);
  const [amountDraft, setAmountDraft] = useState<string>('1');
  const [isAmountFocused, setIsAmountFocused] = useState<boolean>(false);

  // Inline 1-serving label editor state (for unknown barcodes or fixing off labels)
  const [isEditingLabel, setIsEditingLabel] = useState<boolean>(needsInitialCustomEntry);
  const [customName, setCustomName] = useState<string>('');
  const [customServingSize, setCustomServingSize] = useState<string>('1 serving (100g)');
  const [customGramsPerServing, setCustomGramsPerServing] = useState<number>(100);
  const [customCal, setCustomCal] = useState<number>(0);
  const [customPro, setCustomPro] = useState<number>(0);
  const [customCarbs, setCustomCarbs] = useState<number>(0);
  const [customFat, setCustomFat] = useState<number>(0);
  const [labelEdited, setLabelEdited] = useState<boolean>(false);
  const [isScanningLabel, setIsScanningLabel] = useState<boolean>(false);
  const [labelScanError, setLabelScanError] = useState<string | null>(null);
  const labelPhotoInputRef = useRef<HTMLInputElement | null>(null);

  useModalBackHandler(open, onClose);

  useEffect(() => {
    if (!open) return;

    if (existingItem) {
      const prod = existingItem.product;
      setWorkingProduct(prod);
      setScaleUnit(existingItem.scaleUnit);
      setServingsCount(existingItem.servingsCount);
      setGramsCount(existingItem.gramsCount);
      setAmountDraft(
        String(
          existingItem.scaleUnit === 'servings'
            ? existingItem.servingsCount
            : existingItem.gramsCount
        )
      );
      setIsEditingLabel(false);
      setLabelEdited(false);

      const base = prod.perServing ?? prod.per100g;
      setCustomName(existingItem.name);
      setCustomServingSize(prod.servingSizeLabel || '1 serving');
      setCustomGramsPerServing(prod.servingGrams ?? 100);
      setCustomCal(Math.round(base.calories));
      setCustomPro(round1(base.protein));
      setCustomCarbs(round1(base.carbs));
      setCustomFat(round1(base.fat));
      return;
    }

    const missing = !initialProduct || Boolean(initialProduct.missingNutrition);
    setWorkingProduct(initialProduct && !missing ? initialProduct : null);
    setIsEditingLabel(missing);
    setLabelEdited(missing);

    const fullName =
      initialProduct && !initialProduct.name.startsWith('Packaged Food (')
        ? initialProduct.brand &&
          !initialProduct.name.toLowerCase().startsWith(initialProduct.brand.toLowerCase())
          ? `${initialProduct.brand} ${initialProduct.name}`
          : initialProduct.name
        : '';

    const baseGrams =
      initialProduct?.servingGrams && initialProduct.servingGrams > 0
        ? initialProduct.servingGrams
        : 100;
    const baseMacros = initialProduct?.perServing ?? initialProduct?.per100g ?? {
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
    };

    setCustomName(fullName);
    setCustomServingSize(initialProduct?.servingSizeLabel || '1 serving (100g)');
    setCustomGramsPerServing(baseGrams);
    setCustomCal(missing ? 0 : Math.round(baseMacros.calories));
    setCustomPro(missing ? 0 : round1(baseMacros.protein));
    setCustomCarbs(missing ? 0 : round1(baseMacros.carbs));
    setCustomFat(missing ? 0 : round1(baseMacros.fat));

    setScaleUnit('servings');
    setServingsCount(1);
    setGramsCount(baseGrams);
    setAmountDraft('1');
    setLabelScanError(null);
  }, [open, barcode, initialProduct, existingItem]);

  useEffect(() => {
    if (!isAmountFocused) {
      setAmountDraft(String(scaleUnit === 'servings' ? servingsCount : gramsCount));
    }
  }, [scaleUnit, servingsCount, gramsCount, isAmountFocused]);

  // Effective product reflects live custom label edits whenever edited
  const effectiveProduct: BarcodeProduct = useMemo(() => {
    if (!labelEdited && workingProduct) {
      return workingProduct;
    }
    const parsedFromText = parseServingGramsFromLabel(customServingSize);
    const resolvedGrams =
      customGramsPerServing > 0 ? round1(customGramsPerServing) : parsedFromText ?? 100;
    const labelWithGrams =
      /\b\d+(?:\.\d+)?\s*(?:g|ml)\b/i.test(customServingSize) || !resolvedGrams
        ? customServingSize.trim() || `${resolvedGrams} g`
        : `${customServingSize.trim() || '1 serving'} (${resolvedGrams}g)`;

    return buildCustomBarcodeProduct({
      barcode,
      name: customName.trim() || `Food (${barcode})`,
      servingLabel: labelWithGrams,
      calories: customCal,
      protein: customPro,
      carbs: customCarbs,
      fat: customFat,
    });
  }, [
    barcode,
    customCal,
    customCarbs,
    customFat,
    customGramsPerServing,
    customName,
    customPro,
    customServingSize,
    labelEdited,
    workingProduct,
  ]);

  if (!open) return null;

  const baseGrams =
    effectiveProduct.servingGrams && effectiveProduct.servingGrams > 0
      ? effectiveProduct.servingGrams
      : 100;

  const metrics = computePortionMetrics(effectiveProduct, scaleUnit, servingsCount, gramsCount);

  const displayName =
    customName.trim() ||
    (effectiveProduct.brand &&
    !effectiveProduct.name.toLowerCase().startsWith(effectiveProduct.brand.toLowerCase())
      ? `${effectiveProduct.brand} ${effectiveProduct.name}`
      : effectiveProduct.name);

  const handleSelectUnit = (nextUnit: 'servings' | 'grams') => {
    if (nextUnit === scaleUnit) return;
    triggerHaptic(10, hapticsEnabled);
    if (nextUnit === 'grams') {
      const nextGrams = Math.max(1, round1(servingsCount * baseGrams));
      setGramsCount(nextGrams);
      setAmountDraft(String(nextGrams));
    } else {
      const nextServings = Math.max(0.1, Math.round((gramsCount / baseGrams) * 100) / 100);
      setServingsCount(nextServings);
      setAmountDraft(String(nextServings));
    }
    setScaleUnit(nextUnit);
  };

  const handleStep = (direction: -1 | 1) => {
    triggerHaptic(10, hapticsEnabled);
    if (scaleUnit === 'servings') {
      const step = servingsCount <= 1 && direction === -1 ? 0.25 : 0.5;
      const next = Math.min(30, Math.max(0.25, Math.round((servingsCount + direction * step) * 100) / 100));
      setServingsCount(next);
      setAmountDraft(String(next));
    } else {
      const step = gramsCount <= 30 ? 5 : 10;
      const next = Math.min(5000, Math.max(1, round1(gramsCount + direction * step)));
      setGramsCount(next);
      setAmountDraft(String(next));
    }
  };

  const sliderMin = scaleUnit === 'servings' ? 0.25 : 5;
  const sliderMax =
    scaleUnit === 'servings'
      ? Math.max(6, Math.ceil(servingsCount + 1))
      : Math.max(Math.round(baseGrams * 4), Math.ceil((gramsCount + 50) / 50) * 50, 300);
  const sliderStep = scaleUnit === 'servings' ? 0.25 : 5;
  const currentVal = scaleUnit === 'servings' ? servingsCount : gramsCount;
  const sliderRatio = Math.min(1, Math.max(0, (currentVal - sliderMin) / Math.max(1, sliderMax - sliderMin)));
  const activeTickIdx = Math.round(sliderRatio * (RULER_TICKS.length - 1));

  const handleLabelPhotoSelected = async (file: File | undefined) => {
    if (!file) return;
    setIsScanningLabel(true);
    setLabelScanError(null);
    try {
      const extracted = await extractNutritionLabelFromPhoto(geminiApiKey, file, customName);
      if (extracted.name && !customName.trim()) {
        setCustomName(extracted.name);
      }
      setCustomServingSize(extracted.servingSizeLabel || '1 serving');
      if (extracted.servingGrams && extracted.servingGrams > 0) {
        setCustomGramsPerServing(extracted.servingGrams);
        if (scaleUnit === 'grams') {
          setGramsCount(round1(servingsCount * extracted.servingGrams));
        }
      }
      setCustomCal(extracted.calories);
      setCustomPro(extracted.protein);
      setCustomCarbs(extracted.carbs);
      setCustomFat(extracted.fat);
      setLabelEdited(true);
      triggerHaptic(18, hapticsEnabled);
    } catch (err) {
      setLabelScanError(
        err instanceof Error ? err.message : 'Could not read Nutrition Facts label.'
      );
    } finally {
      setIsScanningLabel(false);
    }
  };

  const handleDone = () => {
    triggerHaptic(18, hapticsEnabled);

    if (labelEdited && customName.trim()) {
      onSaveCustomBarcode(effectiveProduct, false);
    }

    const finalName = displayName.trim() || `Packaged Food (${barcode})`;
    onConfirm({
      id: existingItem?.id ?? `${barcode}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      barcode,
      name: finalName,
      product: effectiveProduct,
      scaleUnit,
      servingsCount,
      gramsCount,
      calories: metrics.calories,
      protein: metrics.protein,
      carbs: metrics.carbs,
      fat: metrics.fat,
      ...(metrics.fiber > 0 ? { fiber: metrics.fiber } : {}),
      servingLabel: metrics.servingLabel,
      approxGrams: metrics.approxGrams,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Adjust Food Portion"
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up pb-safe flex max-h-[92dvh] w-full max-w-md flex-col rounded-t-3xl border border-zinc-800 bg-zinc-900 shadow-2xl sm:rounded-3xl"
      >
        {/* Drag Handle */}
        <div className="mx-auto mt-2.5 h-1.5 w-10 shrink-0 rounded-full bg-zinc-700" />

        <div className="app-scroll space-y-4 px-5 pb-5 pt-3">
          {/* Top Action Row: Bookmark | Verified Food Icon | Trash */}
          <div className="flex items-start justify-between">
            {onToggleBookmark ? (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(10, hapticsEnabled);
                  onToggleBookmark({
                    name: displayName.trim() || `Food (${barcode})`,
                    calories: metrics.calories,
                    protein: metrics.protein,
                    carbs: metrics.carbs,
                    fat: metrics.fat,
                    ...(metrics.fiber > 0 ? { fiber: metrics.fiber } : {}),
                    servingLabel: metrics.servingLabel,
                  });
                }}
                aria-label="Bookmark to Quick Meals"
                title="Save item to Quick Meals"
                className={`flex h-11 w-11 items-center justify-center rounded-full border transition active:scale-95 ${
                  isBookmarked
                    ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                    : 'border-zinc-800 bg-zinc-800/80 text-zinc-300 hover:text-white'
                }`}
              >
                {isBookmarked ? (
                  <BookmarkCheck className="h-5 w-5" />
                ) : (
                  <Bookmark className="h-5 w-5" />
                )}
              </button>
            ) : (
              <div className="h-11 w-11" />
            )}

            {/* Center Avatar with Verified Check Badge */}
            <div className="relative flex h-16 w-16 items-center justify-center rounded-full border border-zinc-800 bg-zinc-950 shadow-inner">
              <Utensils className="h-7 w-7 text-emerald-400" />
              <span className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-zinc-900">
                <CheckCircle2 className="h-5 w-5 fill-emerald-500 text-zinc-950" />
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(12, hapticsEnabled);
                onDiscard();
              }}
              aria-label="Discard scanned food"
              title={existingItem ? 'Remove from meal list' : 'Discard scan'}
              className="flex h-11 w-11 items-center justify-center rounded-full border border-rose-500/25 bg-rose-500/10 text-rose-400 transition hover:bg-rose-500/20 active:scale-95"
            >
              <Trash2 className="h-5 w-5" />
            </button>
          </div>

          {/* Centered Product Title & Live Macro Strip */}
          <div className="text-center">
            <div className="flex items-center justify-center gap-1.5">
              <h3 className="line-clamp-2 text-xl font-black tracking-tight text-white">
                {displayName || `Barcode ${barcode}`}
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-zinc-400">
              1 serving = {effectiveProduct.servingSizeLabel}
              {effectiveProduct.dataSource === 'usda'
                ? ' · USDA'
                : effectiveProduct.dataSource === 'ai_web'
                  ? ' · Web AI'
                  : effectiveProduct.isCustom
                    ? ' · Saved'
                    : ''}
            </p>

            {/* Macro Summary Pill Row (tap pencil to edit 1-serving label) */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic(8, hapticsEnabled);
                setIsEditingLabel((v) => !v);
              }}
              className="mt-2.5 inline-flex flex-wrap items-center justify-center gap-3 rounded-full border border-zinc-800/90 bg-zinc-950/70 px-3.5 py-1.5 text-xs font-bold tabular-nums text-zinc-200 transition hover:border-zinc-700"
            >
              <span className="inline-flex items-center gap-1 text-zinc-300">
                <Pencil className="h-3 w-3 text-zinc-500" />
                <span>{metrics.calories} kcal</span>
              </span>

              <span className="inline-flex items-center gap-1">
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-amber-500/20 text-[9px] font-black text-amber-300">
                  C
                </span>
                <span>{metrics.carbs} g</span>
              </span>

              <span className="inline-flex items-center gap-1">
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-sky-500/20 text-[9px] font-black text-sky-300">
                  F
                </span>
                <span>{metrics.fat} g</span>
              </span>

              <span className="inline-flex items-center gap-1">
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/20 text-[9px] font-black text-emerald-300">
                  P
                </span>
                <span>{metrics.protein} g</span>
              </span>
            </button>
          </div>

          {/* Expandable 1-Serving Label Editor (auto-open if barcode wasn't in USDA/OFF) */}
          {isEditingLabel && (
            <div className="space-y-2.5 rounded-2xl border border-emerald-500/35 bg-zinc-950/90 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-300">
                  {needsInitialCustomEntry
                    ? `New Barcode ${barcode} — Enter 1 Serving`
                    : 'Edit 1-Serving Nutrition Label'}
                </span>
                {!needsInitialCustomEntry && (
                  <button
                    type="button"
                    onClick={() => setIsEditingLabel(false)}
                    className="text-[11px] font-bold text-zinc-400 hover:text-white"
                  >
                    Hide
                  </button>
                )}
              </div>

              {geminiApiKey.trim() ? (
                <>
                  <input
                    ref={labelPhotoInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      void handleLabelPhotoSelected(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    disabled={isScanningLabel}
                    onClick={() => labelPhotoInputRef.current?.click()}
                    className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 text-xs font-extrabold text-emerald-200 transition active:scale-[0.99] disabled:opacity-55"
                  >
                    {isScanningLabel ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Reading Nutrition Facts panel...</span>
                      </>
                    ) : (
                      <>
                        <Camera className="h-3.5 w-3.5 text-emerald-400" />
                        <span>Snap Nutrition Label or Front of Can</span>
                      </>
                    )}
                  </button>
                </>
              ) : (
                needsInitialCustomEntry &&
                initialProduct?.usdaRateLimited && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200">
                    <span>
                      USDA&apos;s shared DEMO_KEY hit its hourly limit. Add a free USDA or Gemini
                      key in Settings for automatic US barcode lookup.
                    </span>
                    {onOpenSettings && (
                      <button
                        type="button"
                        onClick={onOpenSettings}
                        className="shrink-0 rounded-lg bg-amber-400 px-2 py-1 text-[10px] font-extrabold text-zinc-950"
                      >
                        Settings
                      </button>
                    )}
                  </div>
                )
              )}

              {labelScanError && (
                <p className="text-[11px] font-medium text-amber-300">{labelScanError}</p>
              )}

              <input
                type="text"
                value={customName}
                onChange={(e) => {
                  setCustomName(e.target.value);
                  setLabelEdited(true);
                }}
                placeholder="Food name (e.g. Thick-Cut Bacon)"
                className="min-h-[40px] w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-xs font-semibold text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
              />

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-0.5 block text-[10px] font-bold uppercase text-zinc-400">
                    1 Serving Label
                  </label>
                  <input
                    type="text"
                    value={customServingSize}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomServingSize(val);
                      const parsedG = parseServingGramsFromLabel(val);
                      if (parsedG) setCustomGramsPerServing(parsedG);
                      setLabelEdited(true);
                    }}
                    placeholder="e.g. 2 slices"
                    className="min-h-[38px] w-full rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[10px] font-bold uppercase text-zinc-400">
                    Grams per Serving
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min={1}
                    value={customGramsPerServing || ''}
                    onChange={(e) => {
                      const g = Math.max(1, Number(e.target.value) || 0);
                      setCustomGramsPerServing(g);
                      if (scaleUnit === 'grams') {
                        setGramsCount(round1(servingsCount * g));
                      }
                      setLabelEdited(true);
                    }}
                    className="min-h-[38px] w-full rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 text-xs font-bold tabular-nums text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                <div>
                  <label className="mb-0.5 block text-[10px] font-bold text-zinc-400">kcal</label>
                  <input
                    type="number"
                    inputMode="decimal"
                    value={customCal || ''}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => {
                      setCustomCal(Math.max(0, Number(e.target.value) || 0));
                      setLabelEdited(true);
                    }}
                    className="min-h-[38px] w-full rounded-xl border border-zinc-800 bg-zinc-900 px-2 text-xs font-extrabold tabular-nums text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[10px] font-bold text-amber-400">
                    Carbs (g)
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="any"
                    value={customCarbs || ''}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => {
                      setCustomCarbs(Math.max(0, Number(e.target.value) || 0));
                      setLabelEdited(true);
                    }}
                    className="min-h-[38px] w-full rounded-xl border border-zinc-800 bg-zinc-900 px-2 text-xs font-extrabold tabular-nums text-amber-300 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[10px] font-bold text-sky-400">Fat (g)</label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="any"
                    value={customFat || ''}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => {
                      setCustomFat(Math.max(0, Number(e.target.value) || 0));
                      setLabelEdited(true);
                    }}
                    className="min-h-[38px] w-full rounded-xl border border-zinc-800 bg-zinc-900 px-2 text-xs font-extrabold tabular-nums text-sky-300 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[10px] font-bold text-emerald-400">
                    Prot (g)
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="any"
                    value={customPro || ''}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => {
                      setCustomPro(Math.max(0, Number(e.target.value) || 0));
                      setLabelEdited(true);
                    }}
                    className="min-h-[38px] w-full rounded-xl border border-zinc-800 bg-zinc-900 px-2 text-xs font-extrabold tabular-nums text-emerald-300 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          {/* One-Click Segmented Pill Toggle: Servings | Grams */}
          <div className="grid grid-cols-2 rounded-full border border-zinc-800 bg-zinc-950 p-1">
            <button
              type="button"
              onClick={() => handleSelectUnit('servings')}
              className={`min-h-[42px] rounded-full text-sm font-extrabold transition ${
                scaleUnit === 'servings'
                  ? 'bg-white text-zinc-950 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Servings
            </button>
            <button
              type="button"
              onClick={() => handleSelectUnit('grams')}
              className={`min-h-[42px] rounded-full text-sm font-extrabold transition ${
                scaleUnit === 'grams'
                  ? 'bg-white text-zinc-950 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Grams
            </button>
          </div>

          {/* Portion Stepper + Tick Ruler Card */}
          <div className="rounded-3xl border border-zinc-800 bg-zinc-950/85 px-4 py-5">
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => handleStep(-1)}
                aria-label="Decrease portion"
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-zinc-800 bg-zinc-900 text-zinc-100 transition hover:bg-zinc-800 active:scale-95"
              >
                <Minus className="h-5 w-5" strokeWidth={2.6} />
              </button>

              <div className="flex min-w-0 flex-1 items-baseline justify-center gap-1.5">
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={scaleUnit === 'servings' ? 'Number of servings' : 'Weight in grams'}
                  value={amountDraft}
                  onFocus={(e) => {
                    setIsAmountFocused(true);
                    e.currentTarget.select();
                  }}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setAmountDraft(raw);
                    if (raw.trim() === '' || raw === '.') return;
                    const parsed = Number(raw);
                    if (Number.isFinite(parsed) && parsed > 0) {
                      if (scaleUnit === 'servings') {
                        setServingsCount(Math.min(50, Math.round(parsed * 100) / 100));
                      } else {
                        setGramsCount(Math.min(5000, round1(parsed)));
                      }
                    }
                  }}
                  onBlur={() => {
                    setIsAmountFocused(false);
                    const parsed = Number(amountDraft);
                    if (!Number.isFinite(parsed) || parsed <= 0) {
                      setAmountDraft(String(scaleUnit === 'servings' ? servingsCount : gramsCount));
                    } else if (scaleUnit === 'servings') {
                      const clamped = Math.min(50, Math.max(0.05, Math.round(parsed * 100) / 100));
                      setServingsCount(clamped);
                      setAmountDraft(String(clamped));
                    } else {
                      const clamped = Math.min(5000, Math.max(1, round1(parsed)));
                      setGramsCount(clamped);
                      setAmountDraft(String(clamped));
                    }
                  }}
                  style={{ width: `${Math.max(2, amountDraft.length + 0.6)}ch` }}
                  className="max-w-[120px] bg-transparent text-right text-3xl font-black tabular-nums text-white outline-none focus:text-emerald-300"
                />
                <span className="text-2xl font-extrabold text-zinc-500">
                  {scaleUnit === 'servings'
                    ? servingsCount === 1
                      ? 'serving'
                      : 'servings'
                    : 'g'}
                </span>
              </div>

              <button
                type="button"
                onClick={() => handleStep(1)}
                aria-label="Increase portion"
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-zinc-800 bg-zinc-900 text-zinc-100 transition hover:bg-zinc-800 active:scale-95"
              >
                <Plus className="h-5 w-5" strokeWidth={2.6} />
              </button>
            </div>

            {/* Interactive Visual Tick Ruler Scrubber */}
            <div className="relative mt-5 flex h-10 items-center justify-center px-2">
              <div
                aria-hidden="true"
                className="pointer-events-none flex w-full items-center justify-between px-1"
              >
                {RULER_TICKS.map((tick) => {
                  const isActive = tick === activeTickIdx;
                  const isMajor = tick % 6 === 0;
                  return (
                    <span
                      key={tick}
                      className={`rounded-full transition-all ${
                        isActive
                          ? 'h-8 w-1 bg-emerald-400 shadow-xs shadow-emerald-400/50'
                          : isMajor
                            ? 'h-5 w-0.5 bg-zinc-600'
                            : 'h-3.5 w-0.5 bg-zinc-800'
                      }`}
                    />
                  );
                })}
              </div>
              <input
                type="range"
                aria-label="Slide to adjust portion"
                min={sliderMin}
                max={sliderMax}
                step={sliderStep}
                value={Math.min(sliderMax, Math.max(sliderMin, currentVal))}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  if (!Number.isFinite(next) || next <= 0) return;
                  triggerHaptic(4, hapticsEnabled);
                  if (scaleUnit === 'servings') {
                    setServingsCount(next);
                    setAmountDraft(String(next));
                  } else {
                    setGramsCount(next);
                    setAmountDraft(String(next));
                  }
                }}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </div>

            {/* Live Equivalent Subtitle */}
            <p className="mt-2 text-center text-sm font-bold tabular-nums text-zinc-400">
              {scaleUnit === 'servings'
                ? `≈ ${metrics.approxGrams} g`
                : `≈ ${metrics.approxServings} ${metrics.approxServings === 1 ? 'serving' : 'servings'}`}
            </p>
          </div>

          {/* Primary Done Button */}
          <button
            type="button"
            onClick={handleDone}
            disabled={needsInitialCustomEntry && !customName.trim()}
            className="flex min-h-[54px] w-full items-center justify-center gap-2 rounded-full bg-emerald-500 px-6 text-base font-black text-zinc-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 active:scale-[0.98] disabled:bg-zinc-800 disabled:text-zinc-500 disabled:shadow-none"
          >
            <Check className="h-5 w-5" strokeWidth={3} />
            <span>Done</span>
          </button>
        </div>
      </div>
    </div>
  );
};
