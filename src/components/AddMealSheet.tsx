import React, { Suspense, useEffect, useRef, useState } from 'react';
import {
  Barcode,
  Bookmark,
  Camera,
  Check,
  ImagePlus,
  KeyRound,
  Layers,
  Loader2,
  PenLine,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { getTodayISO, MEAL_CATEGORIES } from '../config';
import {
  buildCustomBarcodeProduct,
  compressFoodImage,
  estimateNutritionFromPhoto,
  estimateNutritionFromText,
  lookupBarcode,
  round1,
} from '../services/nutrition';
import type {
  BarcodeProduct,
  MealCategory,
  NutritionLogEntry,
  NutritionLogPayload,
  NutritionSource,
  SavedMeal,
} from '../types';
import { useModalBackHandler } from '../utils/backStack';
import { triggerHaptic } from '../utils/feedback';
import { NumberStepper } from './NumberStepper';
import type { ScannedBarcodeItem } from './BarcodeScannerModal';

const LazyBarcodeScannerModal = React.lazy(() =>
  import('./BarcodeScannerModal').then((m) => ({ default: m.BarcodeScannerModal }))
);

interface BatchBarcodeEntry {
  id: string;
  barcode: string;
  name: string;
  product: BarcodeProduct | null;
  scaleUnit: 'servings' | 'grams';
  servingsCount: number;
  gramsCount: number;
  amountDraft: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  servingLabel: string;
  rememberCustom: boolean;
}

function computeScaledProductMacros(
  prod: BarcodeProduct,
  unit: 'servings' | 'grams',
  servings: number,
  grams: number
): {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  servingLabel: string;
} {
  if (unit === 'servings') {
    const base = prod.perServing ?? prod.per100g;
    return {
      calories: Math.round(base.calories * servings),
      protein: round1(base.protein * servings),
      carbs: round1(base.carbs * servings),
      fat: round1(base.fat * servings),
      servingLabel:
        servings === 1 ? prod.servingSizeLabel : `${servings} × ${prod.servingSizeLabel}`,
    };
  }
  if (prod.perServing && prod.servingGrams && prod.servingGrams > 0) {
    const ratio = grams / prod.servingGrams;
    return {
      calories: Math.round(prod.perServing.calories * ratio),
      protein: round1(prod.perServing.protein * ratio),
      carbs: round1(prod.perServing.carbs * ratio),
      fat: round1(prod.perServing.fat * ratio),
      servingLabel: `${grams} g`,
    };
  }
  const factor = grams / 100;
  return {
    calories: Math.round(prod.per100g.calories * factor),
    protein: round1(prod.per100g.protein * factor),
    carbs: round1(prod.per100g.carbs * factor),
    fat: round1(prod.per100g.fat * factor),
    servingLabel: `${grams} g`,
  };
}

const SAVED_MULTIPLIERS = [0.5, 1, 1.5, 2] as const;

export type AddMealInitialMode = 'photo' | 'text' | 'barcode' | 'manual' | 'saved';

interface AddMealSheetProps {
  open: boolean;
  initialMode: AddMealInitialMode;
  targetDate: string;
  editingEntry: NutritionLogEntry | null;
  savedMeals: SavedMeal[];
  geminiApiKey: string;
  soundEnabled?: boolean;
  hapticsEnabled: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  onLogMeal: (payload: NutritionLogPayload) => void;
  onUpdateMeal: (localId: string, updatedPayload: NutritionLogPayload) => void;
  onSaveMeal: (mealData: Omit<SavedMeal, 'id' | 'createdAt' | 'useCount'>) => void;
  onSaveCustomBarcode: (product: BarcodeProduct, showToastNotification?: boolean) => void;
  onQuickLogSavedMeal: (saved: SavedMeal, multiplier?: number) => void;
  onDeleteSavedMeal: (id: string) => void;
}

function getDefaultMealByHour(): MealCategory {
  const h = new Date().getHours();
  if (h < 11) return 'Breakfast';
  if (h < 15) return 'Lunch';
  if (h < 21) return 'Dinner';
  return 'Snack';
}

function getCurrentTimeLabel(): string {
  return new Date().toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export const AddMealSheet: React.FC<AddMealSheetProps> = ({
  open,
  initialMode,
  targetDate,
  editingEntry,
  savedMeals,
  geminiApiKey,
  soundEnabled = true,
  hapticsEnabled,
  onClose,
  onOpenSettings,
  onLogMeal,
  onUpdateMeal,
  onSaveMeal,
  onSaveCustomBarcode,
  onQuickLogSavedMeal,
  onDeleteSavedMeal,
}) => {
  const [mode, setMode] = useState<AddMealInitialMode>(initialMode);
  const [meal, setMeal] = useState<MealCategory>(() => getDefaultMealByHour());
  const [saveToMemory, setSaveToMemory] = useState(false);
  const [savedMultipliers, setSavedMultipliers] = useState<Record<string, number>>({});

  // Photo AI state
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoData, setPhotoData] = useState<{ base64: string; mimeType: string } | null>(null);
  const [photoHint, setPhotoHint] = useState('');
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  // Describe Meal AI state
  const [mealDescription, setMealDescription] = useState('');

  // Barcode state
  const [showScanner, setShowScanner] = useState(false);
  const [barcodeInput, setBarcodeInput] = useState('');
  const [product, setProduct] = useState<BarcodeProduct | null>(null);
  const [activeBarcode, setActiveBarcode] = useState<string | null>(null);
  const [rememberBarcode, setRememberBarcode] = useState(false);
  const [customBarcodeNotice, setCustomBarcodeNotice] = useState<string | null>(null);
  const [scaleUnit, setScaleUnit] = useState<'servings' | 'grams'>('servings');
  const [servingsCount, setServingsCount] = useState<number>(1);
  const [gramsCount, setGramsCount] = useState<number>(100);
  const [portionAmountDraft, setPortionAmountDraft] = useState<string>('1');
  const [isPortionInputFocused, setIsPortionInputFocused] = useState<boolean>(false);

  // Continuous multi-item barcode batch state
  const [batchItems, setBatchItems] = useState<BatchBarcodeEntry[]>([]);
  const [batchLogMode, setBatchLogMode] = useState<'combined' | 'separate'>('combined');
  const [hasCustomBatchName, setHasCustomBatchName] = useState<boolean>(false);

  // Shared editable nutrition fields
  const [name, setName] = useState('');
  const [calories, setCalories] = useState<number>(0);
  const [protein, setProtein] = useState<number>(0);
  const [carbs, setCarbs] = useState<number>(0);
  const [fat, setFat] = useState<number>(0);
  const [servingLabel, setServingLabel] = useState('1 serving');
  const [notes, setNotes] = useState('');
  const [source, setSource] = useState<NutritionSource>(initialMode);
  const [confidence, setConfidence] = useState<'high' | 'medium' | 'low' | null>(null);

  const [isBusy, setIsBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const wasEditingRef = useRef(false);

  useModalBackHandler(open && !showScanner, onClose);

  useEffect(() => {
    if (open) {
      setErrorMsg(null);
      setCustomBarcodeNotice(null);
      setSaveToMemory(false);

      if (editingEntry) {
        wasEditingRef.current = true;
        const p = editingEntry.payload;
        setMode('manual');
        setSource(p.source);
        setMeal(p.meal);
        setName(p.name);
        setCalories(p.calories);
        setProtein(p.protein);
        setCarbs(p.carbs);
        setFat(p.fat);
        setServingLabel(p.servingLabel);
        setNotes(p.notes);
        setProduct(null);
        setBatchItems([]);
        setHasCustomBatchName(false);
        setActiveBarcode(p.barcode ?? null);
        setRememberBarcode(false);
        setShowScanner(false);
      } else {
        if (wasEditingRef.current) {
          wasEditingRef.current = false;
          setName('');
          setCalories(0);
          setProtein(0);
          setCarbs(0);
          setFat(0);
          setServingLabel('1 serving');
          setNotes('');
          setProduct(null);
          setBatchItems([]);
          setHasCustomBatchName(false);
          setActiveBarcode(null);
          setRememberBarcode(false);
          setConfidence(null);
        }
        setMode(initialMode);
        setSource(initialMode === 'saved' ? 'saved' : initialMode);
        setMeal(getDefaultMealByHour());
        setShowScanner(initialMode === 'barcode');
      }
    } else {
      setShowScanner(false);
    }
  }, [open, initialMode, editingEntry]);

  // Keep the Portion numeric input synced when servingsCount / gramsCount / scaleUnit updates externally
  useEffect(() => {
    if (!isPortionInputFocused) {
      setPortionAmountDraft(String(scaleUnit === 'servings' ? servingsCount : gramsCount));
    }
  }, [scaleUnit, servingsCount, gramsCount, isPortionInputFocused]);

  // Recalculate combined totals whenever multi-item barcode batch changes
  useEffect(() => {
    if (batchItems.length === 0) return;

    const totalCal = Math.round(batchItems.reduce((s, it) => s + it.calories, 0));
    const totalPro = round1(batchItems.reduce((s, it) => s + it.protein, 0));
    const totalCarbs = round1(batchItems.reduce((s, it) => s + it.carbs, 0));
    const totalFat = round1(batchItems.reduce((s, it) => s + it.fat, 0));

    setCalories(totalCal);
    setProtein(totalPro);
    setCarbs(totalCarbs);
    setFat(totalFat);
    setServingLabel(`${batchItems.length} items`);
    setNotes(
      batchItems
        .map(
          (it) =>
            `${it.name.trim() || `Barcode ${it.barcode}`} (${it.servingLabel}: ${it.calories} kcal, ${it.protein}g P)`
        )
        .join(' + ')
    );

    if (!hasCustomBatchName) {
      const shortNames = batchItems
        .map((it) => (it.product?.name || it.name || `Item`).trim())
        .filter(Boolean);
      const shown = shortNames.slice(0, 4).join(' + ');
      const suffix = shortNames.length > 4 ? ` +${shortNames.length - 4} more` : '';
      const composed = `${shown}${suffix}`;
      setName(composed.length > 72 ? `${composed.slice(0, 69)}...` : composed);
    }
  }, [batchItems, hasCustomBatchName]);

  const handleScaleUnitChange = (nextUnit: 'servings' | 'grams') => {
    if (nextUnit === scaleUnit) return;
    triggerHaptic(8, hapticsEnabled);
    const baseGrams =
      product?.servingGrams && product.servingGrams > 0 ? product.servingGrams : 100;

    if (nextUnit === 'grams') {
      const nextGrams = Math.max(1, round1(servingsCount * baseGrams));
      setGramsCount(nextGrams);
      setPortionAmountDraft(String(nextGrams));
    } else {
      const nextServings = Math.max(0.1, Math.round((gramsCount / baseGrams) * 100) / 100);
      setServingsCount(nextServings);
      setPortionAmountDraft(String(nextServings));
    }
    setScaleUnit(nextUnit);
  };

  // Recalculate macros live whenever single barcode product / servings / grams change
  useEffect(() => {
    if (!product || batchItems.length > 0) return;
    const scaled = computeScaledProductMacros(product, scaleUnit, servingsCount, gramsCount);
    setCalories(scaled.calories);
    setProtein(scaled.protein);
    setCarbs(scaled.carbs);
    setFat(scaled.fat);
    setServingLabel(scaled.servingLabel);
  }, [product, batchItems.length, scaleUnit, servingsCount, gramsCount]);

  const buildBatchEntryFromProduct = (
    barcode: string,
    found: BarcodeProduct | null,
    count = 1,
    unitOverride?: 'servings' | 'grams',
    gramsOverride?: number
  ): BatchBarcodeEntry => {
    const id = `${barcode}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    if (!found || found.missingNutrition) {
      const fallbackName = found
        ? found.brand
          ? `${found.brand} ${found.name}`
          : found.name
        : '';
      return {
        id,
        barcode,
        name: fallbackName,
        product: null,
        scaleUnit: 'servings',
        servingsCount: count,
        gramsCount: 100,
        amountDraft: String(count),
        calories: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
        servingLabel: found?.servingSizeLabel || '1 serving',
        rememberCustom: true,
      };
    }

    const fullName = found.brand ? `${found.brand} ${found.name}` : found.name;
    const unit = unitOverride ?? 'servings';
    const baseGrams = found.servingGrams && found.servingGrams > 0 ? found.servingGrams : 100;
    const grams = gramsOverride ?? round1(baseGrams * count);
    const scaled = computeScaledProductMacros(found, unit, count, grams);

    return {
      id,
      barcode: found.barcode,
      name: fullName,
      product: found,
      scaleUnit: unit,
      servingsCount: count,
      gramsCount: grams,
      amountDraft: String(unit === 'servings' ? count : grams),
      calories: scaled.calories,
      protein: scaled.protein,
      carbs: scaled.carbs,
      fat: scaled.fat,
      servingLabel: scaled.servingLabel,
      rememberCustom: false,
    };
  };

  const applyScannedProductSingle = (digits: string, found: BarcodeProduct | null, initialCount = 1) => {
    setBatchItems([]);
    setHasCustomBatchName(false);

    if (!found) {
      setProduct(null);
      setActiveBarcode(digits);
      setRememberBarcode(true);
      setSource('barcode');
      setConfidence(null);
      setCalories(0);
      setProtein(0);
      setCarbs(0);
      setFat(0);
      setServingLabel('1 serving');
      setNotes(`Barcode ${digits}`);
      setCustomBarcodeNotice(
        `No nutrient data found for barcode ${digits}. Enter the nutrition facts below — LiftLog will save them for future scans.`
      );
      return;
    }

    const fullName = found.brand ? `${found.brand} ${found.name}` : found.name;

    if (found.missingNutrition) {
      setProduct(null);
      setActiveBarcode(found.barcode);
      setRememberBarcode(true);
      setName(fullName);
      setCalories(0);
      setProtein(0);
      setCarbs(0);
      setFat(0);
      setServingLabel(found.servingSizeLabel || '1 serving');
      setNotes(`Barcode ${found.barcode}`);
      setSource('barcode');
      setConfidence(null);
      setCustomBarcodeNotice(
        `Found "${fullName}", but its nutrient data is missing. Enter the nutrition facts below to save them to barcode ${found.barcode}.`
      );
      return;
    }

    setProduct(found);
    setActiveBarcode(found.barcode);
    setRememberBarcode(false);
    setName(fullName);
    setNotes(`Barcode ${found.barcode}`);
    setSource('barcode');
    setConfidence('high');
    if (found.perServing) {
      setScaleUnit('servings');
      setServingsCount(initialCount);
      setGramsCount(round1((found.servingGrams ?? 100) * initialCount));
      setPortionAmountDraft(String(initialCount));
    } else {
      setScaleUnit('grams');
      const initialGrams = round1((found.servingGrams ?? 100) * initialCount);
      setGramsCount(initialGrams);
      setPortionAmountDraft(String(initialGrams));
    }
  };

  const handleBatchComplete = (scannedList: ScannedBarcodeItem[]) => {
    setShowScanner(false);
    setErrorMsg(null);
    setCustomBarcodeNotice(null);
    if (scannedList.length === 0) return;

    // Single item with no existing batch: keep crisp single-product card (+ Scan Another option)
    if (batchItems.length === 0 && !product && scannedList.length === 1) {
      const only = scannedList[0];
      applyScannedProductSingle(only.barcode, only.product, only.count);
      triggerHaptic(20, hapticsEnabled);
      return;
    }

    // Multi-item continuous batch (or appending onto an already scanned item)
    setBatchItems((prev) => {
      const next = [...prev];
      if (next.length === 0 && product) {
        next.push(
          buildBatchEntryFromProduct(
            product.barcode,
            product,
            servingsCount,
            scaleUnit,
            gramsCount
          )
        );
      }

      for (const sc of scannedList) {
        const existingIdx = next.findIndex(
          (it) => it.barcode === sc.barcode && it.product !== null && it.scaleUnit === 'servings'
        );
        if (existingIdx >= 0 && next[existingIdx].product) {
          const cur = next[existingIdx];
          const nextServ = Math.round((cur.servingsCount + sc.count) * 100) / 100;
          const scaled = computeScaledProductMacros(
            cur.product!,
            'servings',
            nextServ,
            cur.gramsCount
          );
          next[existingIdx] = {
            ...cur,
            servingsCount: nextServ,
            amountDraft: String(nextServ),
            ...scaled,
          };
        } else {
          next.push(buildBatchEntryFromProduct(sc.barcode, sc.product, sc.count));
        }
      }
      return next;
    });

    setProduct(null);
    setActiveBarcode(null);
    setRememberBarcode(false);
    setSource('barcode');
    setConfidence('high');
    triggerHaptic(20, hapticsEnabled);
  };

  const handleUpdateBatchItemScale = (
    itemId: string,
    nextUnit: 'servings' | 'grams',
    nextAmount?: number,
    nextDraft?: string
  ) => {
    setBatchItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId || !it.product) return it;
        const baseGrams =
          it.product.servingGrams && it.product.servingGrams > 0 ? it.product.servingGrams : 100;

        let serv = it.servingsCount;
        let grams = it.gramsCount;
        let draft = nextDraft ?? it.amountDraft;

        if (nextUnit !== it.scaleUnit) {
          if (nextUnit === 'grams') {
            grams = Math.max(1, round1(it.servingsCount * baseGrams));
            draft = String(grams);
          } else {
            serv = Math.max(0.1, Math.round((it.gramsCount / baseGrams) * 100) / 100);
            draft = String(serv);
          }
        } else if (nextAmount !== undefined && Number.isFinite(nextAmount) && nextAmount > 0) {
          if (nextUnit === 'servings') {
            serv = Math.min(50, Math.round(nextAmount * 100) / 100);
          } else {
            grams = Math.min(5000, round1(nextAmount));
          }
        }

        const scaled = computeScaledProductMacros(it.product, nextUnit, serv, grams);
        return {
          ...it,
          scaleUnit: nextUnit,
          servingsCount: serv,
          gramsCount: grams,
          amountDraft: draft,
          ...scaled,
        };
      })
    );
  };

  if (!open) return null;

  const hasGeminiKey = geminiApiKey.trim().length > 0;

  const handlePhotoSelected = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    setIsBusy(true);
    try {
      const compressed = await compressFoodImage(file);
      setPhotoPreview(compressed.previewUrl);
      setPhotoData({ base64: compressed.base64, mimeType: compressed.mimeType });
      // Auto-analyze immediately if Gemini key is configured
      if (hasGeminiKey) {
        const est = await estimateNutritionFromPhoto(
          geminiApiKey,
          compressed.base64,
          compressed.mimeType,
          photoHint
        );
        setName(est.name);
        setCalories(est.calories);
        setProtein(est.protein);
        setCarbs(est.carbs);
        setFat(est.fat);
        setServingLabel(est.servingLabel);
        setNotes(est.notes);
        setConfidence(est.confidence);
        setSource('photo');
        setProduct(null);
        setActiveBarcode(null);
        setRememberBarcode(false);
        setCustomBarcodeNotice(null);
        triggerHaptic(20, hapticsEnabled);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not analyze food photo.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleReanalyzePhoto = async () => {
    if (!photoData) return;
    setErrorMsg(null);
    setIsBusy(true);
    try {
      const est = await estimateNutritionFromPhoto(
        geminiApiKey,
        photoData.base64,
        photoData.mimeType,
        photoHint
      );
      setName(est.name);
      setCalories(est.calories);
      setProtein(est.protein);
      setCarbs(est.carbs);
      setFat(est.fat);
      setServingLabel(est.servingLabel);
      setNotes(est.notes);
      setConfidence(est.confidence);
      setSource('photo');
      setProduct(null);
      triggerHaptic(20, hapticsEnabled);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Photo analysis failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleAnalyzeText = async () => {
    if (!mealDescription.trim()) return;
    setErrorMsg(null);
    setIsBusy(true);
    try {
      const est = await estimateNutritionFromText(geminiApiKey, mealDescription);
      setName(est.name);
      setCalories(est.calories);
      setProtein(est.protein);
      setCarbs(est.carbs);
      setFat(est.fat);
      setServingLabel(est.servingLabel);
      setNotes(est.notes);
      setConfidence(est.confidence);
      setSource('text');
      setProduct(null);
      setActiveBarcode(null);
      setRememberBarcode(false);
      setCustomBarcodeNotice(null);
      triggerHaptic(20, hapticsEnabled);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Meal estimation failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleLookupBarcode = async (code: string) => {
    setShowScanner(false);
    const digits = code.replace(/\D/g, '');
    setBarcodeInput(digits || code);
    setErrorMsg(null);
    setCustomBarcodeNotice(null);

    if (digits.length < 6) {
      setErrorMsg('Please enter or scan a valid barcode (at least 6 digits).');
      return;
    }

    setIsBusy(true);
    try {
      const found = await lookupBarcode(digits);

      if (batchItems.length > 0) {
        handleBatchComplete([
          {
            barcode: digits,
            count: 1,
            product: found,
            status: found && !found.missingNutrition ? 'found' : 'missing',
          },
        ]);
        setBarcodeInput('');
        return;
      }

      applyScannedProductSingle(digits, found, 1);
      triggerHaptic(20, hapticsEnabled);
    } catch (err) {
      // Even if offline or Open Food Facts fails, let the user enter and save custom barcode macros
      setProduct(null);
      setActiveBarcode(digits);
      setRememberBarcode(true);
      setSource('barcode');
      setConfidence(null);
      setNotes(`Barcode ${digits}`);
      setCustomBarcodeNotice(
        `Could not fetch online data for barcode ${digits} (${
          err instanceof Error ? err.message : 'lookup failed'
        }). Enter nutrition below to save it locally for future scans.`
      );
    } finally {
      setIsBusy(false);
    }
  };

  const resetTransientFields = () => {
    setName('');
    setCalories(0);
    setProtein(0);
    setCarbs(0);
    setFat(0);
    setServingLabel('1 serving');
    setNotes('');
    setMealDescription('');
    setPhotoPreview(null);
    setPhotoData(null);
    setPhotoHint('');
    setProduct(null);
    setBatchItems([]);
    setBatchLogMode('combined');
    setHasCustomBatchName(false);
    setActiveBarcode(null);
    setRememberBarcode(false);
    setCustomBarcodeNotice(null);
    setBarcodeInput('');
    setConfidence(null);
    setSaveToMemory(false);
  };

  const handleSaveOnly = () => {
    const cleanName = name.trim();
    if (!cleanName) return;

    const cleanCal = Math.max(0, Math.round(calories));
    const cleanPro = Math.max(0, round1(protein));
    const cleanCarbs = Math.max(0, round1(carbs));
    const cleanFat = Math.max(0, round1(fat));
    const cleanServing = servingLabel.trim() || '1 serving';
    const cleanNotes = notes.trim();

    const savingCustomBarcode = Boolean(activeBarcode && rememberBarcode);

    if (savingCustomBarcode && activeBarcode) {
      const customProd = buildCustomBarcodeProduct({
        barcode: activeBarcode,
        name: cleanName,
        servingLabel: cleanServing,
        calories: cleanCal,
        protein: cleanPro,
        carbs: cleanCarbs,
        fat: cleanFat,
      });
      onSaveCustomBarcode(customProd, !saveToMemory);
    }

    if (!savingCustomBarcode || saveToMemory) {
      onSaveMeal({
        name: cleanName,
        meal,
        calories: cleanCal,
        protein: cleanPro,
        carbs: cleanCarbs,
        fat: cleanFat,
        servingLabel: cleanServing,
        notes: cleanNotes,
      });
    }

    resetTransientFields();
    onClose();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) return;

    const cleanCal = Math.max(0, Math.round(calories));
    const cleanPro = Math.max(0, round1(protein));
    const cleanCarbs = Math.max(0, round1(carbs));
    const cleanFat = Math.max(0, round1(fat));
    const cleanServing = servingLabel.trim() || '1 serving';
    const cleanNotes = notes.trim();

    if (activeBarcode && rememberBarcode) {
      const customProd = buildCustomBarcodeProduct({
        barcode: activeBarcode,
        name: cleanName,
        servingLabel: cleanServing,
        calories: cleanCal,
        protein: cleanPro,
        carbs: cleanCarbs,
        fat: cleanFat,
      });
      onSaveCustomBarcode(customProd, false);
    }

    // Save any custom macros entered for unknown barcodes inside a multi-item batch
    if (batchItems.length > 0) {
      for (const item of batchItems) {
        if (
          !item.product &&
          item.rememberCustom &&
          item.name.trim() &&
          (item.calories > 0 || item.protein > 0 || item.carbs > 0 || item.fat > 0)
        ) {
          onSaveCustomBarcode(
            buildCustomBarcodeProduct({
              barcode: item.barcode,
              name: item.name.trim(),
              servingLabel: item.servingLabel.trim() || '1 serving',
              calories: item.calories,
              protein: item.protein,
              carbs: item.carbs,
              fat: item.fat,
            }),
            false
          );
        }
      }
    }

    if (saveToMemory) {
      onSaveMeal({
        name: cleanName,
        meal,
        calories: cleanCal,
        protein: cleanPro,
        carbs: cleanCarbs,
        fat: cleanFat,
        servingLabel: cleanServing,
        notes: cleanNotes,
      });
    }

    if (!editingEntry && batchItems.length > 1 && batchLogMode === 'separate') {
      const logDate = targetDate || getTodayISO();
      const logTime = getCurrentTimeLabel();
      for (const item of batchItems) {
        const itemName = item.name.trim() || `Packaged Food (${item.barcode})`;
        onLogMeal({
          type: 'nutrition',
          date: logDate,
          time: logTime,
          meal,
          name: itemName,
          calories: Math.max(0, Math.round(item.calories)),
          protein: Math.max(0, round1(item.protein)),
          carbs: Math.max(0, round1(item.carbs)),
          fat: Math.max(0, round1(item.fat)),
          servingLabel: item.servingLabel.trim() || '1 serving',
          source: 'barcode',
          barcode: item.barcode,
          notes: `Barcode ${item.barcode}`,
        });
      }
      resetTransientFields();
      onClose();
      return;
    }

    const payload: NutritionLogPayload = {
      type: 'nutrition',
      entryId: editingEntry?.payload.entryId ?? editingEntry?.localId,
      date: editingEntry ? editingEntry.payload.date : targetDate || getTodayISO(),
      time: editingEntry ? editingEntry.payload.time : getCurrentTimeLabel(),
      meal,
      name: cleanName,
      calories: cleanCal,
      protein: cleanPro,
      carbs: cleanCarbs,
      fat: cleanFat,
      servingLabel: cleanServing,
      source,
      barcode: activeBarcode ?? product?.barcode,
      notes: cleanNotes,
    };

    if (editingEntry) {
      onUpdateMeal(editingEntry.localId, payload);
    } else {
      onLogMeal(payload);
    }
    resetTransientFields();
    onClose();
  };

  const modeTabs: Array<{ id: AddMealInitialMode; label: string; icon: React.ReactNode }> = [
    { id: 'photo', label: 'Photo', icon: <Camera className="h-4 w-4" /> },
    { id: 'text', label: 'Describe', icon: <Sparkles className="h-4 w-4" /> },
    { id: 'barcode', label: 'Barcode', icon: <Barcode className="h-4 w-4" /> },
    { id: 'manual', label: 'Manual', icon: <PenLine className="h-4 w-4" /> },
    { id: 'saved', label: 'Saved', icon: <Bookmark className="h-4 w-4" /> },
  ];

  return (
    <>
      <div
        className="fixed inset-0 z-40 flex items-end justify-center bg-black/75 backdrop-blur-xs sm:items-center sm:p-4"
        onClick={onClose}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Log Meal"
          onClick={(e) => e.stopPropagation()}
          className="animate-sheet-up pb-safe flex max-h-[94dvh] w-full max-w-lg flex-col rounded-t-3xl border border-zinc-800 bg-zinc-900 shadow-2xl sm:rounded-3xl"
        >
          {/* Sheet Header */}
          <div className="shrink-0 border-b border-zinc-800/80 px-4 pb-3 pt-2.5">
            <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-zinc-700 sm:hidden" />
            <div className="flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-extrabold tracking-tight text-white">
                    {editingEntry ? 'Edit Logged Food' : 'Log Food'}
                  </h2>
                  {!editingEntry && targetDate && targetDate !== getTodayISO() && (
                    <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                      {targetDate}
                    </span>
                  )}
                </div>
                <p className="text-xs text-zinc-400">
                  {editingEntry
                    ? 'Adjust macros, meal category, or portion and save changes'
                    : 'AI photo scan, meal description, barcode, or manual entry'}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Log Food"
                className="flex h-[44px] w-[44px] items-center justify-center rounded-xl bg-zinc-800/80 text-zinc-300 transition hover:text-white active:scale-95"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Mode Switcher */}
            <div className="mt-3 grid grid-cols-5 gap-1.5">
              {modeTabs.map((t) => {
                const active = mode === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      triggerHaptic(10, hapticsEnabled);
                      setMode(t.id);
                      setErrorMsg(null);
                      if (t.id === 'manual') {
                        setSource('manual');
                        setProduct(null);
                        setBatchItems([]);
                        setHasCustomBatchName(false);
                        setActiveBarcode(null);
                        setRememberBarcode(false);
                        setCustomBarcodeNotice(null);
                      } else if (t.id === 'barcode') {
                        setSource('barcode');
                        if (!product && batchItems.length === 0) {
                          setShowScanner(true);
                        }
                      }
                    }}
                    className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl border text-[11px] font-bold transition active:scale-95 ${
                      active
                        ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-300'
                        : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {t.icon}
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scrollable Content */}
          <form noValidate onSubmit={handleSubmit} className="app-scroll flex-1 space-y-4 px-4 py-4">
            {/* Error Banner */}
            {errorMsg && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-200">
                {errorMsg}
              </div>
            )}

            {mode === 'saved' && (
              <div className="space-y-2.5">
                {savedMeals.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-950/60 p-6 text-center">
                    <Bookmark className="mx-auto mb-2 h-6 w-6 text-zinc-500" />
                    <p className="text-sm font-bold text-white">No saved meals yet</p>
                    <p className="mt-1 text-xs text-zinc-400">
                      Create a meal in Manual (or scan one) and tap Save to add it here for 1-click
                      logging.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('manual');
                        setSource('manual');
                      }}
                      className="mt-3 inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 text-xs font-extrabold text-zinc-950 active:scale-95"
                    >
                      <Plus className="h-4 w-4" />
                      <span>Create a Meal</span>
                    </button>
                  </div>
                ) : (
                  savedMeals.map((saved) => {
                    const mult = savedMultipliers[saved.id] ?? 1;
                    return (
                      <div
                        key={saved.id}
                        className="space-y-2 rounded-2xl border border-zinc-800 bg-zinc-950/80 p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[10px] font-bold text-zinc-300">
                                {saved.meal}
                              </span>
                              <span className="truncate text-[11px] text-zinc-500">
                                {mult !== 1 ? `${mult} × ${saved.servingLabel}` : saved.servingLabel}
                              </span>
                            </div>
                            <p className="mt-1 truncate text-sm font-bold text-white">
                              {saved.name}
                            </p>
                            <p className="mt-0.5 text-xs font-bold tabular-nums text-zinc-400">
                              {Math.round(saved.calories * mult)} kcal ·{' '}
                              <span className="text-emerald-300">
                                {Math.round(saved.protein * mult)}g P
                              </span>{' '}
                              ·{' '}
                              <span className="text-sky-300">
                                {Math.round(saved.carbs * mult)}g C
                              </span>{' '}
                              ·{' '}
                              <span className="text-amber-300">
                                {Math.round(saved.fat * mult)}g F
                              </span>
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onDeleteSavedMeal(saved.id)}
                              aria-label={`Delete ${saved.name}`}
                              className="flex h-10 w-10 items-center justify-center rounded-xl text-zinc-500 transition hover:bg-zinc-800 hover:text-rose-400"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onQuickLogSavedMeal(saved, mult);
                                onClose();
                              }}
                              className="flex min-h-[40px] items-center gap-1 rounded-xl bg-emerald-500 px-3 text-xs font-extrabold text-zinc-950 active:scale-95"
                            >
                              <Plus className="h-4 w-4" strokeWidth={3} />
                              <span>Add</span>
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-4 gap-1.5">
                          {SAVED_MULTIPLIERS.map((m) => {
                            const active = mult === m;
                            return (
                              <button
                                key={m}
                                type="button"
                                onClick={() => {
                                  triggerHaptic(6, hapticsEnabled);
                                  setSavedMultipliers((prev) => ({ ...prev, [saved.id]: m }));
                                }}
                                className={`rounded-lg py-1 text-[11px] font-extrabold tabular-nums transition ${
                                  active
                                    ? 'border border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                                    : 'border border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                                }`}
                              >
                                {m === 0.5 ? '½× Portion' : `${m}× Portion`}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {mode !== 'saved' && (
              <>

            {/* Mode-Specific Input Panel */}
            {mode === 'photo' && (
              <div className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-950/70 p-3.5">
                {!hasGeminiKey && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2.5">
                    <p className="text-xs text-amber-200">
                      Add a free Gemini API key in Settings to scan food photos.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenSettings();
                      }}
                      className="flex min-h-[38px] shrink-0 items-center gap-1 rounded-lg bg-amber-400 px-2.5 text-xs font-extrabold text-zinc-950"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      <span>Set Key</span>
                    </button>
                  </div>
                )}

                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    void handlePhotoSelected(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={galleryInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    void handlePhotoSelected(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />

                {photoPreview && (
                  <div className="relative overflow-hidden rounded-xl border border-zinc-800">
                    <img
                      src={photoPreview}
                      alt="Selected meal"
                      className="max-h-44 w-full object-cover"
                    />
                    {isBusy && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/65 backdrop-blur-xs">
                        <Loader2 className="h-7 w-7 animate-spin text-emerald-400" />
                        <span className="text-xs font-bold text-white">
                          Estimating calories &amp; macros...
                        </span>
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => cameraInputRef.current?.click()}
                    className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-emerald-500/20 border border-emerald-500/40 px-3 text-xs font-extrabold text-emerald-200 transition active:scale-95 disabled:opacity-50"
                  >
                    <Camera className="h-4 w-4" />
                    <span>Take Photo</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => galleryInputRef.current?.click()}
                    className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800 px-3 text-xs font-bold text-zinc-100 transition active:scale-95 disabled:opacity-50"
                  >
                    <ImagePlus className="h-4 w-4" />
                    <span>From Gallery</span>
                  </button>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={photoHint}
                    onChange={(e) => setPhotoHint(e.target.value)}
                    placeholder="Optional hint (e.g. 6oz chicken, light dressing)"
                    className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-xs text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                  />
                  {photoData && hasGeminiKey && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleReanalyzePhoto()}
                      className="flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl bg-emerald-500 px-3 text-xs font-extrabold text-zinc-950 active:scale-95 disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Re-Scan</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {mode === 'text' && (
              <div className="space-y-2.5 rounded-2xl border border-zinc-800 bg-zinc-950/70 p-3.5">
                {!hasGeminiKey && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2.5">
                    <p className="text-xs text-amber-200">
                      Add a free Gemini API key in Settings for AI meal estimates.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenSettings();
                      }}
                      className="flex min-h-[38px] shrink-0 items-center gap-1 rounded-lg bg-amber-400 px-2.5 text-xs font-extrabold text-zinc-950"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      <span>Set Key</span>
                    </button>
                  </div>
                )}

                <textarea
                  rows={3}
                  value={mealDescription}
                  onChange={(e) => setMealDescription(e.target.value)}
                  placeholder='Describe your meal (e.g. "2 scrambled eggs, 2 slices sourdough toast with butter, and a 42g Fairlife Core Power shake")'
                  className="w-full resize-none rounded-xl border border-zinc-700 bg-zinc-900 p-3 text-sm text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                />

                <button
                  type="button"
                  disabled={isBusy || !mealDescription.trim() || !hasGeminiKey}
                  onClick={() => void handleAnalyzeText()}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500/20 border border-emerald-500/40 px-4 text-sm font-extrabold text-emerald-200 transition active:scale-95 disabled:opacity-45"
                >
                  {isBusy ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Estimating Macros...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      <span>Estimate Calories &amp; Macros</span>
                    </>
                  )}
                </button>
              </div>
            )}

            {mode === 'barcode' && (
              <div className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-950/70 p-3.5">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setShowScanner(true)}
                  className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500/20 border border-emerald-500/40 px-4 text-sm font-extrabold text-emerald-200 transition active:scale-95 disabled:opacity-50"
                >
                  {isBusy ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Looking up product...</span>
                    </>
                  ) : (
                    <>
                      <Barcode className="h-5 w-5" />
                      <span>
                        {batchItems.length > 0 || product
                          ? 'Scan More Items (Continuous)'
                          : 'Scan Barcodes with Camera'}
                      </span>
                    </>
                  )}
                </button>

                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={barcodeInput}
                    onChange={(e) => setBarcodeInput(e.target.value)}
                    placeholder="Or enter UPC / EAN barcode..."
                    className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-sm tabular-nums text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={isBusy || barcodeInput.replace(/\D/g, '').length < 6}
                    onClick={() => void handleLookupBarcode(barcodeInput)}
                    className="min-h-[44px] shrink-0 rounded-xl border border-zinc-700 bg-zinc-800 px-3.5 text-xs font-bold text-zinc-100 active:scale-95 disabled:opacity-45"
                  >
                    Look Up
                  </button>
                </div>

                {/* Custom Barcode Prompt Banner when barcode has no nutrient data */}
                {customBarcodeNotice && (
                  <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2.5 text-xs leading-relaxed text-emerald-200">
                    {customBarcodeNotice}
                  </div>
                )}

                {/* Portion Scaler when a Barcode Product is Loaded */}
                {product && (
                  <div className="space-y-3 rounded-xl border border-emerald-500/30 bg-zinc-900/90 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-sm font-bold text-white">{product.name}</p>
                          {product.isCustom ? (
                            <span className="shrink-0 rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300">
                              Saved
                            </span>
                          ) : product.dataSource === 'usda' ? (
                            <span className="shrink-0 rounded-full border border-sky-500/35 bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-bold text-sky-300">
                              USDA
                            </span>
                          ) : product.dataSource === 'openfoodfacts' ? (
                            <span className="shrink-0 rounded-full bg-zinc-800 px-1.5 py-0.5 text-[9px] font-bold text-zinc-300">
                              OFF
                            </span>
                          ) : null}
                        </div>
                        <p className="text-[11px] text-zinc-400">
                          {product.brand ? `${product.brand} · ` : ''}1 serving ={' '}
                          {product.servingSizeLabel}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            const base = product.perServing ?? product.per100g;
                            setCalories(Math.round(base.calories));
                            setProtein(round1(base.protein));
                            setCarbs(round1(base.carbs));
                            setFat(round1(base.fat));
                            setServingLabel(product.servingSizeLabel || '1 serving');
                            setActiveBarcode(product.barcode);
                            setRememberBarcode(true);
                            setProduct(null);
                            setCustomBarcodeNotice(
                              `Editing saved nutrition for barcode ${product.barcode} (1 serving).`
                            );
                          }}
                          className="rounded-lg border border-zinc-700 bg-zinc-800 px-2 py-1 text-[10px] font-bold text-zinc-300 transition hover:text-white"
                        >
                          Edit
                        </button>
                        <select
                          aria-label="Barcode scale unit"
                          value={scaleUnit}
                          onChange={(e) =>
                            handleScaleUnitChange(e.target.value as 'servings' | 'grams')
                          }
                          className="h-7 rounded-lg border border-emerald-500/40 bg-zinc-950 px-2 text-[11px] font-bold text-emerald-300 outline-none focus:border-emerald-400"
                        >
                          <option value="servings" className="bg-zinc-900 text-white">
                            Servings
                          </option>
                          <option value="grams" className="bg-zinc-900 text-white">
                            Grams (g)
                          </option>
                        </select>
                      </div>
                    </div>

                    {scaleUnit === 'servings' ? (
                      <NumberStepper
                        label="Servings"
                        unit={product.servingSizeLabel}
                        value={servingsCount}
                        step={0.5}
                        min={0.1}
                        max={20}
                        allowDecimal
                        hapticsEnabled={hapticsEnabled}
                        onChange={setServingsCount}
                      />
                    ) : (
                      <NumberStepper
                        label="Weight"
                        unit="grams"
                        value={gramsCount}
                        step={10}
                        min={1}
                        max={3000}
                        allowDecimal
                        hapticsEnabled={hapticsEnabled}
                        onChange={setGramsCount}
                      />
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic(10, hapticsEnabled);
                        setShowScanner(true);
                      }}
                      className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 text-xs font-extrabold text-emerald-300 transition hover:bg-emerald-500/20 active:scale-95"
                    >
                      <Plus className="h-3.5 w-3.5" strokeWidth={2.8} />
                      <span>Scan Another Ingredient</span>
                    </button>
                  </div>
                )}

                {/* Multi-Item Continuous Barcode Tray */}
                {batchItems.length > 0 && (
                  <div className="space-y-2.5 rounded-xl border border-emerald-500/30 bg-zinc-900/90 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Layers className="h-4 w-4 text-emerald-400" />
                        <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-300">
                          Scanned Ingredients ({batchItems.length})
                        </span>
                      </div>

                      <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 p-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic(6, hapticsEnabled);
                            setBatchLogMode('combined');
                          }}
                          className={`rounded-md px-2 py-1 text-[10px] font-extrabold transition ${
                            batchLogMode === 'combined'
                              ? 'bg-emerald-500 text-zinc-950'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          1 Combined Meal
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic(6, hapticsEnabled);
                            setBatchLogMode('separate');
                          }}
                          className={`rounded-md px-2 py-1 text-[10px] font-extrabold transition ${
                            batchLogMode === 'separate'
                              ? 'bg-emerald-500 text-zinc-950'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          Separate ({batchItems.length})
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2">
                      {batchItems.map((item) => (
                        <div
                          key={item.id}
                          className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/90 p-2.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <p className="truncate text-xs font-bold text-white">
                                  {item.name || `Barcode ${item.barcode}`}
                                </p>
                                {item.product?.isCustom ? (
                                  <span className="shrink-0 rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300">
                                    Saved
                                  </span>
                                ) : item.product?.dataSource === 'usda' ? (
                                  <span className="shrink-0 rounded-full border border-sky-500/35 bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-bold text-sky-300">
                                    USDA
                                  </span>
                                ) : item.product?.dataSource === 'openfoodfacts' ? (
                                  <span className="shrink-0 rounded-full bg-zinc-800 px-1.5 py-0.5 text-[9px] font-bold text-zinc-300">
                                    OFF
                                  </span>
                                ) : null}
                              </div>
                              <p className="mt-0.5 text-[11px] font-bold tabular-nums text-zinc-400">
                                {item.calories} kcal ·{' '}
                                <span className="text-emerald-300">{item.protein}g P</span> ·{' '}
                                <span className="text-sky-300">{item.carbs}g C</span> ·{' '}
                                <span className="text-amber-300">{item.fat}g F</span>
                              </p>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic(8, hapticsEnabled);
                                setBatchItems((prev) => {
                                  const remaining = prev.filter((x) => x.id !== item.id);
                                  if (remaining.length === 0) {
                                    setHasCustomBatchName(false);
                                    setName('');
                                    setCalories(0);
                                    setProtein(0);
                                    setCarbs(0);
                                    setFat(0);
                                    setServingLabel('1 serving');
                                    setNotes('');
                                  }
                                  return remaining;
                                });
                              }}
                              aria-label={`Remove ${item.name || item.barcode}`}
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-800 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          {item.product ? (
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-[10px] text-zinc-500">
                                1 serving = {item.product.servingSizeLabel}
                              </span>
                              <div className="flex shrink-0 items-stretch overflow-hidden rounded-lg border border-zinc-700 bg-zinc-900 focus-within:border-emerald-500">
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  aria-label={`Portion for ${item.name}`}
                                  value={item.amountDraft}
                                  onFocus={(e) => e.currentTarget.select()}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    const parsed = Number(raw);
                                    if (
                                      raw.trim() !== '' &&
                                      raw !== '.' &&
                                      Number.isFinite(parsed) &&
                                      parsed > 0
                                    ) {
                                      handleUpdateBatchItemScale(
                                        item.id,
                                        item.scaleUnit,
                                        parsed,
                                        raw
                                      );
                                    } else {
                                      setBatchItems((prev) =>
                                        prev.map((x) =>
                                          x.id === item.id ? { ...x, amountDraft: raw } : x
                                        )
                                      );
                                    }
                                  }}
                                  onBlur={() => {
                                    const parsed = Number(item.amountDraft);
                                    const fallback =
                                      item.scaleUnit === 'servings'
                                        ? item.servingsCount
                                        : item.gramsCount;
                                    const valid =
                                      Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
                                    handleUpdateBatchItemScale(
                                      item.id,
                                      item.scaleUnit,
                                      valid,
                                      String(valid)
                                    );
                                  }}
                                  className="w-14 bg-transparent px-2 py-1 text-right text-xs font-extrabold tabular-nums text-white outline-none"
                                />
                                <select
                                  aria-label={`Unit for ${item.name}`}
                                  value={item.scaleUnit}
                                  onChange={(e) =>
                                    handleUpdateBatchItemScale(
                                      item.id,
                                      e.target.value as 'servings' | 'grams'
                                    )
                                  }
                                  className="border-l border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] font-bold text-emerald-300 outline-none"
                                >
                                  <option value="servings" className="bg-zinc-900 text-white">
                                    Servings
                                  </option>
                                  <option value="grams" className="bg-zinc-900 text-white">
                                    Grams
                                  </option>
                                </select>
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-1.5 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2">
                              <p className="text-[10px] font-semibold text-amber-300">
                                Unknown barcode {item.barcode} — enter macros (auto-saves code):
                              </p>
                              <input
                                type="text"
                                value={item.name}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setBatchItems((prev) =>
                                    prev.map((x) => (x.id === item.id ? { ...x, name: val } : x))
                                  );
                                }}
                                placeholder="Item name (e.g. Thick-Cut Bacon)"
                                className="h-8 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 text-xs text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                              />
                              <div className="grid grid-cols-4 gap-1.5">
                                <input
                                  type="number"
                                  inputMode="decimal"
                                  placeholder="kcal"
                                  value={item.calories || ''}
                                  onChange={(e) => {
                                    const v = Math.max(0, Number(e.target.value) || 0);
                                    setBatchItems((prev) =>
                                      prev.map((x) =>
                                        x.id === item.id ? { ...x, calories: v } : x
                                      )
                                    );
                                  }}
                                  className="h-8 rounded-lg border border-zinc-700 bg-zinc-950 px-2 text-xs font-bold tabular-nums text-white outline-none"
                                />
                                <input
                                  type="number"
                                  inputMode="decimal"
                                  placeholder="P (g)"
                                  value={item.protein || ''}
                                  onChange={(e) => {
                                    const v = Math.max(0, Number(e.target.value) || 0);
                                    setBatchItems((prev) =>
                                      prev.map((x) =>
                                        x.id === item.id ? { ...x, protein: v } : x
                                      )
                                    );
                                  }}
                                  className="h-8 rounded-lg border border-zinc-700 bg-zinc-950 px-2 text-xs font-bold tabular-nums text-emerald-300 outline-none"
                                />
                                <input
                                  type="number"
                                  inputMode="decimal"
                                  placeholder="C (g)"
                                  value={item.carbs || ''}
                                  onChange={(e) => {
                                    const v = Math.max(0, Number(e.target.value) || 0);
                                    setBatchItems((prev) =>
                                      prev.map((x) => (x.id === item.id ? { ...x, carbs: v } : x))
                                    );
                                  }}
                                  className="h-8 rounded-lg border border-zinc-700 bg-zinc-950 px-2 text-xs font-bold tabular-nums text-sky-300 outline-none"
                                />
                                <input
                                  type="number"
                                  inputMode="decimal"
                                  placeholder="F (g)"
                                  value={item.fat || ''}
                                  onChange={(e) => {
                                    const v = Math.max(0, Number(e.target.value) || 0);
                                    setBatchItems((prev) =>
                                      prev.map((x) => (x.id === item.id ? { ...x, fat: v } : x))
                                    );
                                  }}
                                  className="h-8 rounded-lg border border-zinc-700 bg-zinc-950 px-2 text-xs font-bold tabular-nums text-amber-300 outline-none"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic(10, hapticsEnabled);
                          setShowScanner(true);
                        }}
                        className="flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 text-xs font-extrabold text-emerald-300 transition hover:bg-emerald-500/20 active:scale-95"
                      >
                        <Plus className="h-3.5 w-3.5" strokeWidth={2.8} />
                        <span>Scan More Items</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic(8, hapticsEnabled);
                          setBatchItems([]);
                          setHasCustomBatchName(false);
                          setName('');
                          setCalories(0);
                          setProtein(0);
                          setCarbs(0);
                          setFat(0);
                          setServingLabel('1 serving');
                          setNotes('');
                        }}
                        className="min-h-[38px] rounded-xl border border-zinc-800 bg-zinc-950 px-3 text-xs font-bold text-zinc-400 transition hover:text-zinc-200"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Meal Category Selector */}
            <div>
              <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Meal
              </span>
              <div className="grid grid-cols-4 gap-1.5">
                {MEAL_CATEGORIES.map((cat) => {
                  const active = meal === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        triggerHaptic(8, hapticsEnabled);
                        setMeal(cat);
                      }}
                      className={`min-h-[42px] rounded-xl border text-xs font-bold transition active:scale-95 ${
                        active
                          ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-300'
                          : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Editable Nutrition Review Fields */}
            <div className="space-y-3">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label
                    htmlFor="food-name"
                    className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400"
                  >
                    Food / Meal Name
                  </label>
                  {confidence && (
                    <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[10px] font-semibold text-zinc-300">
                      {confidence === 'high'
                        ? 'High confidence'
                        : confidence === 'medium'
                          ? 'AI estimate'
                          : 'Rough estimate'}
                    </span>
                  )}
                </div>
                <input
                  id="food-name"
                  type="text"
                  value={name}
                  onChange={(e) => {
                    if (batchItems.length > 0) {
                      setHasCustomBatchName(e.target.value.trim().length > 0);
                    }
                    setName(e.target.value);
                  }}
                  placeholder={
                    batchItems.length > 0 ? 'e.g. Breakfast Sandwich' : 'e.g. Grilled Chicken Bowl'
                  }
                  className="min-h-[46px] w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 text-sm font-semibold text-white placeholder:font-normal placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              {/* Calories + Protein + Carbs + Fat Grid */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-2.5">
                  <label
                    htmlFor="macro-cal"
                    className="block text-[10px] font-bold uppercase tracking-wider text-zinc-400"
                  >
                    Calories (kcal)
                  </label>
                  <input
                    id="macro-cal"
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min={0}
                    max={9999}
                    value={calories}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setCalories(Math.max(0, Number(e.target.value) || 0))}
                    className="mt-0.5 w-full bg-transparent text-2xl font-extrabold tabular-nums text-white outline-none"
                  />
                </div>

                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-2.5">
                  <label
                    htmlFor="macro-pro"
                    className="block text-[10px] font-bold uppercase tracking-wider text-emerald-400"
                  >
                    Protein (g)
                  </label>
                  <input
                    id="macro-pro"
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min={0}
                    max={999}
                    value={protein}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setProtein(Math.max(0, Number(e.target.value) || 0))}
                    className="mt-0.5 w-full bg-transparent text-2xl font-extrabold tabular-nums text-emerald-300 outline-none"
                  />
                </div>

                <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-2.5">
                  <label
                    htmlFor="macro-carbs"
                    className="block text-[10px] font-bold uppercase tracking-wider text-sky-400"
                  >
                    Carbs (g)
                  </label>
                  <input
                    id="macro-carbs"
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min={0}
                    max={999}
                    value={carbs}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setCarbs(Math.max(0, Number(e.target.value) || 0))}
                    className="mt-0.5 w-full bg-transparent text-xl font-extrabold tabular-nums text-white outline-none"
                  />
                </div>

                <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-2.5">
                  <label
                    htmlFor="macro-fat"
                    className="block text-[10px] font-bold uppercase tracking-wider text-amber-400"
                  >
                    Fat (g)
                  </label>
                  <input
                    id="macro-fat"
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min={0}
                    max={999}
                    value={fat}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setFat(Math.max(0, Number(e.target.value) || 0))}
                    className="mt-0.5 w-full bg-transparent text-xl font-extrabold tabular-nums text-white outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor={product ? 'portion-amount-input' : 'serving-label'}
                    className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-zinc-400"
                  >
                    Portion
                  </label>
                  {product ? (
                    <div>
                      <div className="flex min-h-[44px] items-stretch overflow-hidden rounded-xl border border-zinc-700 bg-zinc-950 focus-within:border-emerald-500">
                        <input
                          id="portion-amount-input"
                          type="text"
                          inputMode="decimal"
                          value={portionAmountDraft}
                          onFocus={(e) => {
                            setIsPortionInputFocused(true);
                            e.currentTarget.select();
                          }}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setPortionAmountDraft(raw);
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
                            setIsPortionInputFocused(false);
                            const parsed = Number(portionAmountDraft);
                            if (!Number.isFinite(parsed) || parsed <= 0) {
                              setPortionAmountDraft(
                                String(scaleUnit === 'servings' ? servingsCount : gramsCount)
                              );
                            } else if (scaleUnit === 'servings') {
                              const clamped = Math.min(50, Math.max(0.05, Math.round(parsed * 100) / 100));
                              setServingsCount(clamped);
                              setPortionAmountDraft(String(clamped));
                            } else {
                              const clamped = Math.min(5000, Math.max(1, round1(parsed)));
                              setGramsCount(clamped);
                              setPortionAmountDraft(String(clamped));
                            }
                          }}
                          className="min-w-0 flex-1 bg-transparent px-3 text-xs font-bold tabular-nums text-white outline-none"
                        />
                        <select
                          aria-label="Portion unit"
                          value={scaleUnit}
                          onChange={(e) =>
                            handleScaleUnitChange(e.target.value as 'servings' | 'grams')
                          }
                          className="shrink-0 border-l border-zinc-800 bg-zinc-900 px-2.5 text-xs font-bold text-emerald-300 outline-none"
                        >
                          <option value="servings" className="bg-zinc-900 text-white">
                            Servings
                          </option>
                          <option value="grams" className="bg-zinc-900 text-white">
                            Grams
                          </option>
                        </select>
                      </div>
                      <p className="mt-1 truncate text-[10px] text-zinc-500">
                        {product.isCustom && product.servingGrams === null && scaleUnit === 'grams'
                          ? 'Base: 100g (tap Edit to add serving g)'
                          : servingLabel}
                      </p>
                    </div>
                  ) : (
                    <input
                      id="serving-label"
                      type="text"
                      value={servingLabel}
                      onChange={(e) => setServingLabel(e.target.value)}
                      placeholder="e.g. 1 bowl"
                      className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 text-xs text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                    />
                  )}
                </div>

                <div>
                  <label
                    htmlFor="food-notes"
                    className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-zinc-400"
                  >
                    Notes
                  </label>
                  <input
                    id="food-notes"
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Optional breakdown..."
                    className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 text-xs text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Save Custom Barcode Memory Toggle (shown when entering/editing custom barcode data) */}
            {activeBarcode && !product && (
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5">
                <div className="flex items-center gap-2">
                  <Barcode
                    className={`h-4 w-4 ${rememberBarcode ? 'text-emerald-400' : 'text-zinc-500'}`}
                  />
                  <div>
                    <p className="text-xs font-bold text-emerald-200">
                      Save to Barcode {activeBarcode}
                    </p>
                    <p className="text-[11px] text-emerald-200/75">
                      Auto-fill these nutrients next time you scan it
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={rememberBarcode}
                  onChange={(e) => {
                    triggerHaptic(8, hapticsEnabled);
                    setRememberBarcode(e.target.checked);
                  }}
                  className="h-5 w-5 accent-emerald-500"
                />
              </label>
            )}

            {/* Save to Quick Meals Toggle */}
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <Bookmark
                  className={`h-4 w-4 ${saveToMemory ? 'text-emerald-400' : 'text-zinc-500'}`}
                />
                <div>
                  <p className="text-xs font-bold text-zinc-200">Save to Quick Meals</p>
                  <p className="text-[11px] text-zinc-500">
                    Remember for 1-click logging next time
                  </p>
                </div>
              </div>
              <input
                type="checkbox"
                checked={saveToMemory}
                onChange={(e) => {
                  triggerHaptic(8, hapticsEnabled);
                  setSaveToMemory(e.target.checked);
                }}
                className="h-5 w-5 accent-emerald-500"
              />
            </label>

            <div className={editingEntry ? 'grid grid-cols-1' : 'grid grid-cols-3 gap-2'}>
              {!editingEntry && (
                <button
                  type="button"
                  disabled={!name.trim() || isBusy}
                  onClick={handleSaveOnly}
                  className="flex min-h-[54px] items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-3 text-xs font-extrabold text-zinc-100 transition hover:bg-zinc-700 active:scale-[0.98] disabled:opacity-45"
                >
                  {activeBarcode && rememberBarcode && !saveToMemory ? (
                    <>
                      <Barcode className="h-4 w-4 text-emerald-400" />
                      <span>Save Code</span>
                    </>
                  ) : (
                    <>
                      <Bookmark className="h-4 w-4 text-emerald-400" />
                      <span>Save Only</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="submit"
                disabled={!name.trim() || isBusy}
                className={`${
                  editingEntry ? '' : 'col-span-2'
                } flex min-h-[54px] items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-base font-extrabold text-zinc-950 shadow-md shadow-emerald-500/20 transition hover:bg-emerald-400 active:scale-[0.98] disabled:bg-zinc-800 disabled:text-zinc-500 disabled:shadow-none`}
              >
                <Check className="h-5 w-5" strokeWidth={3} />
                <span>
                  {editingEntry
                    ? 'Save Changes'
                    : batchItems.length > 1 && batchLogMode === 'separate'
                      ? `Log ${batchItems.length} Foods`
                      : 'Log Food'}
                </span>
              </button>
            </div>
              </>
            )}
          </form>
        </div>
      </div>

      {showScanner && (
        <Suspense fallback={null}>
          <LazyBarcodeScannerModal
            open={showScanner}
            soundEnabled={soundEnabled}
            hapticsEnabled={hapticsEnabled}
            existingBatchCount={batchItems.length > 0 ? batchItems.length : product ? 1 : 0}
            onClose={() => setShowScanner(false)}
            onDetected={(code) => void handleLookupBarcode(code)}
            onBatchComplete={handleBatchComplete}
          />
        </Suspense>
      )}
    </>
  );
};
