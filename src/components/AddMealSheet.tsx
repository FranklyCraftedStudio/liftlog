import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  Barcode,
  Bookmark,
  Camera,
  Check,
  Clock,
  ImagePlus,
  KeyRound,
  Loader2,
  Pencil,
  PenLine,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { getTodayISO, MEAL_CATEGORIES } from '../config';
import {
  compressFoodImage,
  estimateNutritionFromPhoto,
  estimateNutritionFromText,
  lookupBarcode,
  round1,
  searchFoodDatabase,
} from '../services/nutrition';
import type {
  BarcodeProduct,
  MealCategory,
  NutritionLogEntry,
  NutritionLogPayload,
  NutritionSource,
  SavedMeal,
  SavedMealIngredient,
} from '../types';
import { useModalBackHandler } from '../utils/backStack';
import { triggerHaptic } from '../utils/feedback';
import { BarcodePortionModal, type ScannedMealItem } from './BarcodePortionModal';
import { ErrorBoundary } from './ErrorBoundary';

const LazyBarcodeScannerModal = React.lazy(() =>
  import('./BarcodeScannerModal').then((m) => ({ default: m.BarcodeScannerModal }))
);

const SAVED_MULTIPLIERS = [0.5, 1, 1.5, 2] as const;

export type AddMealInitialMode = 'photo' | 'text' | 'barcode' | 'search' | 'manual' | 'saved';

interface AddMealSheetProps {
  open: boolean;
  initialMode: AddMealInitialMode;
  targetDate: string;
  editingEntry: NutritionLogEntry | null;
  savedMeals: SavedMeal[];
  nutritionHistory?: NutritionLogEntry[];
  geminiApiKey: string;
  soundEnabled?: boolean;
  hapticsEnabled: boolean;
  /** Optional text shared into the app via the PWA share target / shortcut. */
  initialSharedText?: string;
  onClose: () => void;
  onOpenSettings: () => void;
  onLogMeal: (payload: NutritionLogPayload) => void;
  onUpdateMeal: (localId: string, updatedPayload: NutritionLogPayload) => void;
  onSaveMeal: (mealData: Omit<SavedMeal, 'id' | 'createdAt' | 'useCount'>) => void;
  onSaveCustomBarcode: (product: BarcodeProduct, showToastNotification?: boolean) => void;
  onQuickLogSavedMeal: (saved: SavedMeal, multiplier?: number) => void;
  onDeleteSavedMeal: (id: string) => void;
}

interface ActivePortionPrompt {
  barcode: string;
  initialProduct: BarcodeProduct | null;
  existingItem: ScannedMealItem | null;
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
  nutritionHistory = [],
  geminiApiKey,
  soundEnabled = true,
  hapticsEnabled,
  initialSharedText,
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

  // Barcode scan & Database Search -> Portion Popup -> Multi-Item Meal Builder state
  const [showScanner, setShowScanner] = useState(false);
  const [barcodeInput, setBarcodeInput] = useState('');
  const [dbSearchQuery, setDbSearchQuery] = useState('');
  const [dbSearchResults, setDbSearchResults] = useState<BarcodeProduct[]>([]);
  const [isSearchingDb, setIsSearchingDb] = useState(false);
  const [scannedList, setScannedList] = useState<ScannedMealItem[]>([]);
  const [portionPrompt, setPortionPrompt] = useState<ActivePortionPrompt | null>(null);
  const [hasCustomListLabel, setHasCustomListLabel] = useState(false);

  // Shared editable nutrition fields (auto-summed when scannedList has items)
  const [name, setName] = useState('');
  const [calories, setCalories] = useState<number>(0);
  const [protein, setProtein] = useState<number>(0);
  const [carbs, setCarbs] = useState<number>(0);
  const [fat, setFat] = useState<number>(0);
  const [fiber, setFiber] = useState<number>(0);
  const [sodium, setSodium] = useState<number>(0);
  const [servingLabel, setServingLabel] = useState('1 serving');
  const [notes, setNotes] = useState('');
  const [source, setSource] = useState<NutritionSource>(
    initialMode === 'search' ? 'barcode' : initialMode
  );
  const [confidence, setConfidence] = useState<'high' | 'medium' | 'low' | null>(null);

  const [isBusy, setIsBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showFoodSuggestions, setShowFoodSuggestions] = useState(false);

  useModalBackHandler(open && !showScanner && !portionPrompt, onClose);

  // Build auto-indexed Frequent & Recent Foods from past meal logs + saved meals
  const indexedRecentFoods = useMemo(() => {
    const savedNames = new Set(savedMeals.map((m) => m.name.trim().toLowerCase()));
    const byKey = new Map<
      string,
      {
        key: string;
        name: string;
        meal: MealCategory;
        calories: number;
        protein: number;
        carbs: number;
        fat: number;
        servingLabel: string;
        notes: string;
        count: number;
        lastDate: string;
      }
    >();

    for (const entry of nutritionHistory) {
      const p = entry.payload;
      const clean = p.name.trim();
      const key = clean.toLowerCase();
      if (!key || key.startsWith('quick add')) continue;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, {
          key,
          name: clean,
          meal: p.meal,
          calories: p.calories,
          protein: p.protein,
          carbs: p.carbs,
          fat: p.fat,
          servingLabel: p.servingLabel || '1 serving',
          notes: p.notes || '',
          count: 1,
          lastDate: p.date,
        });
      } else {
        existing.count += 1;
        if (p.date >= existing.lastDate) {
          existing.lastDate = p.date;
          existing.calories = p.calories;
          existing.protein = p.protein;
          existing.carbs = p.carbs;
          existing.fat = p.fat;
          existing.servingLabel = p.servingLabel || existing.servingLabel;
        }
      }
    }

    const allSorted = Array.from(byKey.values()).sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return b.lastDate.localeCompare(a.lastDate);
    });

    return {
      all: allSorted,
      unsavedOnly: allSorted.filter((item) => !savedNames.has(item.key)).slice(0, 10),
    };
  }, [nutritionHistory, savedMeals]);

  const matchingFoodSuggestions = useMemo(() => {
    if (editingEntry || scannedList.length > 0) return [];
    const q = name.trim().toLowerCase();
    if (q.length < 2) return [];

    const results: Array<{
      id: string;
      name: string;
      meal: MealCategory;
      calories: number;
      protein: number;
      carbs: number;
      fat: number;
      servingLabel: string;
      notes: string;
      badge: string;
    }> = [];
    const seen = new Set<string>();

    for (const s of savedMeals) {
      const k = s.name.trim().toLowerCase();
      if (k.includes(q) && k !== q && !seen.has(k)) {
        seen.add(k);
        results.push({
          id: `saved-${s.id}`,
          name: s.name,
          meal: s.meal,
          calories: s.calories,
          protein: s.protein,
          carbs: s.carbs,
          fat: s.fat,
          servingLabel: s.servingLabel,
          notes: s.notes,
          badge: 'Saved',
        });
      }
    }

    for (const r of indexedRecentFoods.all) {
      if (r.key.includes(q) && r.key !== q && !seen.has(r.key)) {
        seen.add(r.key);
        results.push({
          id: `recent-${r.key}`,
          name: r.name,
          meal: r.meal,
          calories: r.calories,
          protein: r.protein,
          carbs: r.carbs,
          fat: r.fat,
          servingLabel: r.servingLabel,
          notes: r.notes,
          badge: r.count > 1 ? `${r.count}× logged` : 'Recent',
        });
      }
      if (results.length >= 6) break;
    }

    return results.slice(0, 6);
  }, [editingEntry, indexedRecentFoods.all, name, savedMeals, scannedList.length]);

  // Reset transient state cleanly on every fresh open so cancelled drafts never leak
  useEffect(() => {
    if (open) {
      setErrorMsg(null);
      setSaveToMemory(false);
      setPortionPrompt(null);
      setShowFoodSuggestions(false);
      setPhotoPreview(null);
      setPhotoData(null);
      setPhotoHint('');
      setMealDescription('');
      setBarcodeInput('');
      setDbSearchQuery('');
      setDbSearchResults([]);

      if (editingEntry) {
        const p = editingEntry.payload;
        setMode('manual');
        setSource(p.source);
        setMeal(p.meal);
        setName(p.name);
        setCalories(p.calories);
        setProtein(p.protein);
        setCarbs(p.carbs);
        setFat(p.fat);
        setFiber(p.fiber ?? 0);
        setSodium(p.sodium ?? 0);
        setServingLabel(p.servingLabel);
        setNotes(p.notes);
        setScannedList([]);
        setHasCustomListLabel(false);
        setConfidence(null);
        setShowScanner(false);
      } else {
        setName('');
        setCalories(0);
        setProtein(0);
        setCarbs(0);
        setFat(0);
        setFiber(0);
        setSodium(0);
        setServingLabel('1 serving');
        setNotes('');
        setScannedList([]);
        setHasCustomListLabel(false);
        setConfidence(null);
        setMode(initialMode);
        setSource(
          initialMode === 'saved'
            ? 'saved'
            : initialMode === 'search'
              ? 'barcode'
              : initialMode
        );
        setMeal(getDefaultMealByHour());
        setShowScanner(initialMode === 'barcode');
      }
    } else {
      setShowScanner(false);
      setPortionPrompt(null);
      setShowFoodSuggestions(false);
    }
  }, [open, initialMode, editingEntry]);

  // PWA share-target / shortcut text: open in Describe mode prefilled with the shared text
  useEffect(() => {
    if (open && initialSharedText && initialSharedText.trim() && !editingEntry) {
      setMode('text');
      setSource('text');
      setMealDescription(initialSharedText.trim());
      setShowScanner(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialSharedText]);

  // Keep combined meal totals, portion summary, notes, and default meal label synced with scannedList
  useEffect(() => {
    if (scannedList.length === 0) return;

    const totalCal = Math.round(scannedList.reduce((sum, item) => sum + item.calories, 0));
    const totalPro = round1(scannedList.reduce((sum, item) => sum + item.protein, 0));
    const totalCarbs = round1(scannedList.reduce((sum, item) => sum + item.carbs, 0));
    const totalFat = round1(scannedList.reduce((sum, item) => sum + item.fat, 0));
    const totalFiber = round1(scannedList.reduce((sum, item) => sum + (item.fiber ?? 0), 0));
    const totalApproxGrams = round1(scannedList.reduce((sum, item) => sum + item.approxGrams, 0));

    setCalories(totalCal);
    setProtein(totalPro);
    setCarbs(totalCarbs);
    setFat(totalFat);
    setFiber(totalFiber);
    setSource('barcode');
    setConfidence('high');

    if (scannedList.length === 1) {
      setServingLabel(scannedList[0].servingLabel);
      setNotes(`Barcode ${scannedList[0].barcode}`);
    } else {
      setServingLabel(`${scannedList.length} items (≈ ${totalApproxGrams} g)`);
      setNotes(
        scannedList
          .map(
            (it) =>
              `${it.name} (${it.servingLabel}: ${it.calories} kcal, ${it.protein}g P)`
          )
          .join(' + ')
      );
    }

    if (!hasCustomListLabel) {
      if (scannedList.length === 1) {
        setName(scannedList[0].name);
      } else {
        const shortNames = scannedList.map((it) => (it.product.name || it.name).trim());
        const shown = shortNames.slice(0, 4).join(' + ');
        const suffix = shortNames.length > 4 ? ` +${shortNames.length - 4} more` : '';
        const composed = `${shown}${suffix}`;
        setName(composed.length > 72 ? `${composed.slice(0, 69)}...` : composed);
      }
    }
  }, [scannedList, hasCustomListLabel]);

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
      if (hasGeminiKey) {
        const est = await estimateNutritionFromPhoto(
          geminiApiKey,
          compressed.base64,
          compressed.mimeType,
          photoHint
        );
        setScannedList([]);
        setHasCustomListLabel(false);
        setName(est.name);
        setCalories(est.calories);
        setProtein(est.protein);
        setCarbs(est.carbs);
        setFat(est.fat);
        setFiber(est.fiber ?? 0);
        setServingLabel(est.servingLabel);
        setNotes(est.notes);
        setConfidence(est.confidence);
        setSource('photo');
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
      setScannedList([]);
      setHasCustomListLabel(false);
      setName(est.name);
      setCalories(est.calories);
      setProtein(est.protein);
      setCarbs(est.carbs);
      setFat(est.fat);
      setServingLabel(est.servingLabel);
      setNotes(est.notes);
      setConfidence(est.confidence);
      setSource('photo');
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
      setScannedList([]);
      setHasCustomListLabel(false);
      setName(est.name);
      setCalories(est.calories);
      setProtein(est.protein);
      setCarbs(est.carbs);
      setFat(est.fat);
      setServingLabel(est.servingLabel);
      setNotes(est.notes);
      setConfidence(est.confidence);
      setSource('text');
      triggerHaptic(20, hapticsEnabled);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Meal estimation failed.');
    } finally {
      setIsBusy(false);
    }
  };

  // Single-item scan or manual barcode lookup -> pops up the Servings / Grams Portion Sheet
  const handleLookupBarcode = async (code: string) => {
    setShowScanner(false);
    const digits = code.replace(/\D/g, '');
    setBarcodeInput('');
    setErrorMsg(null);

    if (digits.length < 6) {
      setErrorMsg('Please enter or scan a valid barcode (at least 6 digits).');
      return;
    }

    setIsBusy(true);
    try {
      const found = await lookupBarcode(digits);
      setPortionPrompt({
        barcode: found?.barcode ?? digits,
        initialProduct: found,
        existingItem: null,
      });
      triggerHaptic(18, hapticsEnabled);
    } catch {
      // Offline or lookup error -> still pop up the Portion Sheet so they can enter & save it
      setPortionPrompt({
        barcode: digits,
        initialProduct: null,
        existingItem: null,
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmPortionItem = (confirmedItem: ScannedMealItem) => {
    setScannedList((prev) => {
      const existingIdx = prev.findIndex((x) => x.id === confirmedItem.id);
      if (existingIdx >= 0) {
        const updated = [...prev];
        updated[existingIdx] = confirmedItem;
        return updated;
      }
      return [...prev, confirmedItem];
    });
    setPortionPrompt(null);
  };

  const handleRemoveScannedItem = (id: string) => {
    triggerHaptic(10, hapticsEnabled);
    setScannedList((prev) => {
      const remaining = prev.filter((x) => x.id !== id);
      if (remaining.length === 0) {
        setHasCustomListLabel(false);
        setName('');
        setCalories(0);
        setProtein(0);
        setCarbs(0);
        setFat(0);
        setServingLabel('1 serving');
        setNotes('');
        setConfidence(null);
      }
      return remaining;
    });
  };

  const handleClearScannedList = () => {
    triggerHaptic(10, hapticsEnabled);
    setScannedList([]);
    setHasCustomListLabel(false);
    setName('');
    setCalories(0);
    setProtein(0);
    setCarbs(0);
    setFat(0);
    setServingLabel('1 serving');
    setNotes('');
    setConfidence(null);
  };

  const resetTransientFields = () => {
    setName('');
    setCalories(0);
    setProtein(0);
    setCarbs(0);
    setFat(0);
    setFiber(0);
    setSodium(0);
    setServingLabel('1 serving');
    setNotes('');
    setMealDescription('');
    setPhotoPreview(null);
    setPhotoData(null);
    setPhotoHint('');
    setScannedList([]);
    setPortionPrompt(null);
    setHasCustomListLabel(false);
    setBarcodeInput('');
    setDbSearchQuery('');
    setDbSearchResults([]);
    setConfidence(null);
    setSaveToMemory(false);
  };

  const handleDbSearch = async () => {
    const q = dbSearchQuery.trim();
    if (q.length < 2) return;
    setErrorMsg(null);
    setIsSearchingDb(true);
    try {
      const hits = await searchFoodDatabase(q);
      setDbSearchResults(hits);
      if (hits.length === 0) {
        setErrorMsg(`No database matches for "${q}". Try simpler words or Describe / Manual.`);
      }
    } catch {
      setErrorMsg('Could not search food database — check connection.');
    } finally {
      setIsSearchingDb(false);
    }
  };

  const buildIngredientsSnapshot = (): SavedMealIngredient[] | undefined => {
    if (scannedList.length === 0) return undefined;
    return scannedList.map((it) => ({
      id: it.id,
      name: it.name,
      barcode: it.barcode,
      scaleUnit: it.scaleUnit,
      servingsCount: it.servingsCount,
      gramsCount: it.gramsCount,
      calories: it.calories,
      protein: it.protein,
      carbs: it.carbs,
      fat: it.fat,
      servingLabel: it.servingLabel,
      approxGrams: it.approxGrams,
      product: it.product,
    }));
  };

  const handleLoadSavedMealIntoBuilder = (saved: SavedMeal) => {
    if (!saved.ingredients || saved.ingredients.length === 0) return;
    triggerHaptic(10, hapticsEnabled);
    const hydrated: ScannedMealItem[] = saved.ingredients.map((ing, idx) => {
      const fallbackProd: BarcodeProduct = ing.product ?? {
        barcode: ing.barcode || `saved-ing-${idx}`,
        name: ing.name,
        servingSizeLabel: ing.servingLabel,
        servingGrams: ing.approxGrams > 0 ? ing.approxGrams : 100,
        perServing: {
          calories: ing.calories,
          protein: ing.protein,
          carbs: ing.carbs,
          fat: ing.fat,
        },
        per100g: {
          calories: ing.approxGrams > 0 ? round1((ing.calories / ing.approxGrams) * 100) : ing.calories,
          protein: ing.approxGrams > 0 ? round1((ing.protein / ing.approxGrams) * 100) : ing.protein,
          carbs: ing.approxGrams > 0 ? round1((ing.carbs / ing.approxGrams) * 100) : ing.carbs,
          fat: ing.approxGrams > 0 ? round1((ing.fat / ing.approxGrams) * 100) : ing.fat,
        },
      };
      return {
        id: ing.id || `${Date.now()}-${idx}`,
        barcode: ing.barcode || fallbackProd.barcode,
        name: ing.name,
        product: fallbackProd,
        scaleUnit: ing.scaleUnit,
        servingsCount: ing.servingsCount,
        gramsCount: ing.gramsCount,
        calories: ing.calories,
        protein: ing.protein,
        carbs: ing.carbs,
        fat: ing.fat,
        servingLabel: ing.servingLabel,
        approxGrams: ing.approxGrams,
      };
    });
    setScannedList(hydrated);
    setMeal(saved.meal);
    setName(saved.name);
    setHasCustomListLabel(true);
    setSaveToMemory(true);
    setMode('search');
  };

  const handleSaveOnly = () => {
    const cleanName = name.trim();
    if (!cleanName) return;

    const cleanCal = Math.max(0, Math.round(calories));
    const cleanPro = Math.max(0, round1(protein));
    const cleanCarbs = Math.max(0, round1(carbs));
    const cleanFat = Math.max(0, round1(fat));
    const cleanFiber = Math.max(0, round1(fiber));
    const cleanServing = servingLabel.trim() || '1 serving';
    const cleanNotes = notes.trim();

    onSaveMeal({
      name: cleanName,
      meal,
      calories: cleanCal,
      protein: cleanPro,
      carbs: cleanCarbs,
      fat: cleanFat,
      ...(cleanFiber > 0 ? { fiber: cleanFiber } : {}),
      servingLabel: cleanServing,
      notes: cleanNotes,
      ingredients: buildIngredientsSnapshot(),
    });

    resetTransientFields();
    onClose();
  };

  const canQuickLogMacros =
    !editingEntry && mode === 'manual' && !name.trim() && (calories > 0 || protein > 0);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim() || (canQuickLogMacros ? `Quick Add (${meal})` : '');
    if (!cleanName) return;

    const cleanCal = Math.max(0, Math.round(calories));
    const cleanPro = Math.max(0, round1(protein));
    const cleanCarbs = Math.max(0, round1(carbs));
    const cleanFat = Math.max(0, round1(fat));
    const cleanServing = servingLabel.trim() || '1 serving';
    const cleanNotes = notes.trim();

    const cleanFiber = Math.max(0, round1(fiber));
    if (saveToMemory && name.trim()) {
      onSaveMeal({
        name: cleanName,
        meal,
        calories: cleanCal,
        protein: cleanPro,
        carbs: cleanCarbs,
        fat: cleanFat,
        ...(cleanFiber > 0 ? { fiber: cleanFiber } : {}),
        servingLabel: cleanServing,
        notes: cleanNotes,
        ingredients: buildIngredientsSnapshot(),
      });
    }

    const cleanSodium = Math.max(0, Math.round(sodium));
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
      ...(cleanFiber > 0 ? { fiber: cleanFiber } : {}),
      ...(cleanSodium > 0 ? { sodium: cleanSodium } : {}),
      servingLabel: cleanServing,
      source,
      barcode: scannedList.length === 1 ? scannedList[0].barcode : editingEntry?.payload.barcode,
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
    { id: 'photo', label: 'Photo', icon: <Camera className="h-3.5 w-3.5" /> },
    { id: 'text', label: 'Describe', icon: <Sparkles className="h-3.5 w-3.5" /> },
    { id: 'barcode', label: 'Barcode', icon: <Barcode className="h-3.5 w-3.5" /> },
    { id: 'search', label: 'Search', icon: <Search className="h-3.5 w-3.5" /> },
    { id: 'manual', label: 'Manual', icon: <PenLine className="h-3.5 w-3.5" /> },
    { id: 'saved', label: 'Saved', icon: <Bookmark className="h-3.5 w-3.5" /> },
  ];

  const matchedPromptSavedMeal = portionPrompt
    ? savedMeals.find((m) => {
        const candidateName =
          portionPrompt.existingItem?.name ||
          (portionPrompt.initialProduct
            ? portionPrompt.initialProduct.brand &&
              !portionPrompt.initialProduct.name
                .toLowerCase()
                .startsWith(portionPrompt.initialProduct.brand.toLowerCase())
              ? `${portionPrompt.initialProduct.brand} ${portionPrompt.initialProduct.name}`
              : portionPrompt.initialProduct.name
            : '');
        return Boolean(
          candidateName && m.name.trim().toLowerCase() === candidateName.trim().toLowerCase()
        );
      }) ?? null
    : null;
  const isPromptItemBookmarked = Boolean(matchedPromptSavedMeal);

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
                    : 'Scan items into a meal list, snap a photo, describe, or enter manually'}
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

            {/* Mode Switcher (hidden while editing an existing meal to avoid accidental duplicates) */}
            {!editingEntry && (
            <div className="mt-3 grid grid-cols-6 gap-1">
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
                        setScannedList([]);
                        setHasCustomListLabel(false);
                      } else if (t.id === 'barcode') {
                        setSource('barcode');
                        if (scannedList.length === 0) {
                          setShowScanner(true);
                        }
                      } else if (t.id === 'search') {
                        setSource('barcode');
                      }
                    }}
                    className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl border text-[10px] font-bold transition active:scale-95 ${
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
            )}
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
                      Scan items into a list (or enter manually), label your meal, and tap Save
                      Meal for 1-click logging.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('barcode');
                        setSource('barcode');
                        setShowScanner(true);
                      }}
                      className="mt-3 inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 text-xs font-extrabold text-zinc-950 active:scale-95"
                    >
                      <Barcode className="h-4 w-4" />
                      <span>Scan a Meal</span>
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
                                {round1(saved.protein * mult)}g P
                              </span>{' '}
                              ·{' '}
                              <span className="text-sky-300">
                                {round1(saved.carbs * mult)}g C
                              </span>{' '}
                              ·{' '}
                              <span className="text-amber-300">
                                {round1(saved.fat * mult)}g F
                              </span>
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {saved.ingredients && saved.ingredients.length > 0 && (
                              <button
                                type="button"
                                onClick={() => handleLoadSavedMealIntoBuilder(saved)}
                                title="Edit individual ingredients in Meal Builder"
                                className="flex h-10 items-center gap-1 rounded-xl border border-zinc-700 bg-zinc-800 px-2.5 text-[11px] font-bold text-sky-300 transition hover:bg-zinc-700 active:scale-95"
                              >
                                <Pencil className="h-3 w-3" />
                                <span>Tweak</span>
                              </button>
                            )}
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

                {/* Frequent & Recent Foods Auto-Indexed from Past Logs */}
                {indexedRecentFoods.unsavedOnly.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <div className="flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5 text-sky-400" />
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-zinc-400">
                        Recent &amp; Frequent Foods
                      </span>
                    </div>

                    {indexedRecentFoods.unsavedOnly.map((item) => {
                      const multKey = `rec-${item.key}`;
                      const mult = savedMultipliers[multKey] ?? 1;
                      return (
                        <div
                          key={multKey}
                          className="space-y-2 rounded-2xl border border-zinc-800/80 bg-zinc-950/65 p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[10px] font-bold text-zinc-300">
                                  {item.meal}
                                </span>
                                <span className="text-[10px] font-semibold text-sky-300/90">
                                  {item.count > 1 ? `Logged ${item.count}×` : item.lastDate}
                                </span>
                              </div>
                              <p className="mt-1 truncate text-sm font-bold text-white">
                                {item.name}
                              </p>
                              <p className="mt-0.5 text-xs font-bold tabular-nums text-zinc-400">
                                {Math.round(item.calories * mult)} kcal ·{' '}
                                <span className="text-emerald-300">
                                  {round1(item.protein * mult)}g P
                                </span>{' '}
                                ·{' '}
                                <span className="text-sky-300">
                                  {round1(item.carbs * mult)}g C
                                </span>{' '}
                                ·{' '}
                                <span className="text-amber-300">
                                  {round1(item.fat * mult)}g F
                                </span>
                              </p>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic(12, hapticsEnabled);
                                onLogMeal({
                                  type: 'nutrition',
                                  date: targetDate || getTodayISO(),
                                  time: getCurrentTimeLabel(),
                                  meal: item.meal,
                                  name: item.name,
                                  calories: Math.round(item.calories * mult),
                                  protein: round1(item.protein * mult),
                                  carbs: round1(item.carbs * mult),
                                  fat: round1(item.fat * mult),
                                  servingLabel:
                                    mult !== 1
                                      ? `${mult} × ${item.servingLabel}`
                                      : item.servingLabel,
                                  source: 'saved',
                                  notes: item.notes,
                                });
                                onClose();
                              }}
                              className="flex min-h-[40px] shrink-0 items-center gap-1 rounded-xl bg-emerald-500 px-3 text-xs font-extrabold text-zinc-950 active:scale-95"
                            >
                              <Plus className="h-4 w-4" strokeWidth={3} />
                              <span>Add</span>
                            </button>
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
                                    setSavedMultipliers((prev) => ({ ...prev, [multKey]: m }));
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
                    })}
                  </div>
                )}
              </div>
            )}

            {mode !== 'saved' && (
              <>
                {/* Photo AI Panel */}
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
                        className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/20 px-3 text-xs font-extrabold text-emerald-200 transition active:scale-95 disabled:opacity-50"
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

                {/* Describe Meal AI Panel */}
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
                      className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/20 px-4 text-sm font-extrabold text-emerald-200 transition active:scale-95 disabled:opacity-45"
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

                {/* USDA / Open Food Facts Database Search + Multi-Item Meal Builder */}
                {mode === 'search' && (
                  <div className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-950/70 p-3.5">
                    <div className="flex gap-2">
                      <div className="relative min-w-0 flex-1">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                        <input
                          type="text"
                          value={dbSearchQuery}
                          onChange={(e) => setDbSearchQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && dbSearchQuery.trim().length >= 2 && !isSearchingDb) {
                              e.preventDefault();
                              void handleDbSearch();
                            }
                          }}
                          placeholder="Search USDA foods (e.g. chicken breast, banana, greek yogurt)"
                          className="min-h-[46px] w-full rounded-xl border border-zinc-700 bg-zinc-900 pl-9 pr-3 text-sm text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={isSearchingDb || dbSearchQuery.trim().length < 2}
                        onClick={() => void handleDbSearch()}
                        className="flex min-h-[46px] shrink-0 items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 text-xs font-extrabold text-zinc-950 transition active:scale-95 disabled:opacity-45"
                      >
                        {isSearchingDb ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <span>Search</span>
                        )}
                      </button>
                    </div>

                    {dbSearchResults.length > 0 && (
                      <div className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
                        {dbSearchResults.map((prod, idx) => {
                          const disp = prod.perServing ?? prod.per100g;
                          return (
                            <button
                              key={`${prod.barcode}-${idx}`}
                              type="button"
                              onClick={() => {
                                triggerHaptic(10, hapticsEnabled);
                                setPortionPrompt({
                                  barcode: prod.barcode,
                                  initialProduct: prod,
                                  existingItem: null,
                                });
                              }}
                              className="flex w-full items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900/90 px-3 py-2 text-left transition hover:border-emerald-500/40 active:scale-[0.99]"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <p className="truncate text-xs font-bold text-white">
                                    {prod.brand ? `${prod.brand} · ${prod.name}` : prod.name}
                                  </p>
                                  <span className="shrink-0 rounded-full border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[9px] font-bold text-sky-300">
                                    {prod.dataSource === 'usda' ? 'USDA' : 'OFF'}
                                  </span>
                                </div>
                                <p className="mt-0.5 truncate text-[11px] tabular-nums text-zinc-400">
                                  {prod.servingSizeLabel} · {disp.calories} kcal ·{' '}
                                  <span className="text-emerald-300">{disp.protein}g P</span> ·{' '}
                                  {disp.carbs}g C · {disp.fat}g F
                                </p>
                              </div>
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-300">
                                <Plus className="h-4 w-4" strokeWidth={2.8} />
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {dbSearchResults.length === 0 && !isSearchingDb && scannedList.length === 0 && (
                      <p className="text-center text-xs text-zinc-500">
                        Free USDA + Open Food Facts search — no barcode or Gemini key needed. Tap
                        results to add multiple ingredients into one meal.
                      </p>
                    )}

                    {scannedList.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowScanner(true)}
                        className="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 text-xs font-bold text-emerald-300 transition active:scale-95"
                      >
                        <Barcode className="h-4 w-4" />
                        <span>Also Scan a Barcode into This Meal</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Barcode One-at-a-Time Meal List Builder */}
                {mode === 'barcode' && (
                  <div className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-950/70 p-3.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setShowScanner(true)}
                      className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/20 px-4 text-sm font-extrabold text-emerald-200 transition active:scale-95 disabled:opacity-50"
                    >
                      {isBusy ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>Looking up product...</span>
                        </>
                      ) : scannedList.length > 0 ? (
                        <>
                          <Plus className="h-5 w-5 text-emerald-300" strokeWidth={2.8} />
                          <span>Scan Next Item</span>
                        </>
                      ) : (
                        <>
                          <Barcode className="h-5 w-5" />
                          <span>Scan Food Barcode</span>
                        </>
                      )}
                    </button>

                    <div className="flex gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        value={barcodeInput}
                        onChange={(e) => setBarcodeInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (
                            e.key === 'Enter' &&
                            barcodeInput.replace(/\D/g, '').length >= 6 &&
                            !isBusy
                          ) {
                            e.preventDefault();
                            void handleLookupBarcode(barcodeInput);
                          }
                        }}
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

                    {scannedList.length === 0 && (
                      <p className="text-center text-xs text-zinc-500">
                        Scan items one at a time — set Servings or Grams for each, or mix with
                        Search foods to build a saved Quick Meal.
                      </p>
                    )}
                  </div>
                )}

                {/* Shared Multi-Item Meal Builder List (works across Barcode + Database Search) */}
                {(mode === 'barcode' || mode === 'search') && scannedList.length > 0 && (
                  <div className="space-y-2 rounded-2xl border border-emerald-500/30 bg-zinc-900/90 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-300">
                        Meal Ingredients ({scannedList.length})
                      </span>
                      {scannedList.length > 1 && (
                        <button
                          type="button"
                          onClick={handleClearScannedList}
                          className="text-[11px] font-bold text-zinc-400 transition hover:text-rose-400"
                        >
                          Clear All
                        </button>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      {scannedList.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/90 p-2.5 transition hover:border-zinc-700"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic(8, hapticsEnabled);
                              setPortionPrompt({
                                barcode: item.barcode,
                                initialProduct: item.product,
                                existingItem: item,
                              });
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-center gap-1.5">
                              <p className="truncate text-xs font-bold text-white">{item.name}</p>
                              {item.product.isCustom ? (
                                <span className="shrink-0 rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300">
                                  Saved
                                </span>
                              ) : item.product.dataSource === 'usda' ? (
                                <span className="shrink-0 rounded-full border border-sky-500/35 bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-bold text-sky-300">
                                  USDA
                                </span>
                              ) : item.product.dataSource === 'ai_web' ? (
                                <span className="shrink-0 rounded-full border border-violet-500/35 bg-violet-500/15 px-1.5 py-0.5 text-[9px] font-bold text-violet-300">
                                  Web AI
                                </span>
                              ) : null}
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-bold text-emerald-300">
                                <Pencil className="h-2.5 w-2.5" />
                                <span>
                                  {item.scaleUnit === 'servings'
                                    ? `${item.servingsCount} ${
                                        item.servingsCount === 1 ? 'serving' : 'servings'
                                      } (≈ ${item.approxGrams} g)`
                                    : `${item.gramsCount} g`}
                                </span>
                              </span>
                              <span className="font-bold tabular-nums text-zinc-400">
                                {item.calories} kcal ·{' '}
                                <span className="text-emerald-300">{item.protein}g P</span> ·{' '}
                                <span className="text-amber-300">{item.carbs}g C</span> ·{' '}
                                <span className="text-sky-300">{item.fat}g F</span>
                              </span>
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleRemoveScannedItem(item.id)}
                            aria-label={`Remove ${item.name}`}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-800 hover:text-rose-400"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                    <p className="text-[11px] text-zinc-500">
                      Tap any ingredient to adjust Servings / Grams, or toggle Save to Quick Meals
                      below to keep this recipe editable forever.
                    </p>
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

                {/* Meal Label & Combined Macro Summary */}
                <div className="space-y-3">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <label
                        htmlFor="food-name"
                        className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400"
                      >
                        {scannedList.length > 1 ? 'Meal Label / Name' : 'Food / Meal Name'}
                      </label>
                      {confidence && (
                        <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[10px] font-semibold text-zinc-300">
                          {scannedList.length > 1
                            ? `${scannedList.length} items combined`
                            : confidence === 'high'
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
                      autoComplete="off"
                      value={name}
                      onFocus={() => setShowFoodSuggestions(true)}
                      onChange={(e) => {
                        if (scannedList.length > 0) {
                          setHasCustomListLabel(e.target.value.trim().length > 0);
                        }
                        setName(e.target.value);
                        setShowFoodSuggestions(true);
                      }}
                      placeholder={
                        scannedList.length > 0
                          ? 'Label this meal (e.g. Breakfast Sandwich)'
                          : mode === 'manual'
                            ? 'Search recent food or leave blank for Quick Add...'
                            : 'e.g. Grilled Chicken Bowl'
                      }
                      className="min-h-[46px] w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 text-sm font-semibold text-white placeholder:font-normal placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                    />

                    {/* Instant Recent/Saved Food Autocomplete */}
                    {showFoodSuggestions && matchingFoodSuggestions.length > 0 && (
                      <div className="mt-1.5 max-h-44 overflow-y-auto rounded-xl border border-zinc-700/90 bg-zinc-950 p-1 shadow-xl">
                        {matchingFoodSuggestions.map((sug) => (
                          <button
                            key={sug.id}
                            type="button"
                            onClick={() => {
                              triggerHaptic(10, hapticsEnabled);
                              setName(sug.name);
                              setMeal(sug.meal);
                              setCalories(sug.calories);
                              setProtein(sug.protein);
                              setCarbs(sug.carbs);
                              setFat(sug.fat);
                              setServingLabel(sug.servingLabel || '1 serving');
                              setNotes(sug.notes || '');
                              setShowFoodSuggestions(false);
                            }}
                            className="flex min-h-[42px] w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition hover:bg-zinc-800"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-bold text-white">{sug.name}</p>
                              <p className="text-[10px] text-zinc-400">
                                {sug.calories} kcal · {sug.protein}g P · {sug.servingLabel}
                              </p>
                            </div>
                            <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold text-emerald-300">
                              {sug.badge}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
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

                  {/* Optional micronutrients for hydration / fiber / sodium tracking */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-2.5">
                      <label
                        htmlFor="macro-fiber"
                        className="block text-[10px] font-bold uppercase tracking-wider text-lime-400"
                      >
                        Fiber (g) <span className="font-semibold text-zinc-500">optional</span>
                      </label>
                      <input
                        id="macro-fiber"
                        type="number"
                        inputMode="decimal"
                        step="any"
                        min={0}
                        max={300}
                        value={fiber || ''}
                        placeholder="0"
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => setFiber(Math.max(0, Number(e.target.value) || 0))}
                        className="mt-0.5 w-full bg-transparent text-base font-bold tabular-nums text-lime-200 outline-none placeholder:text-zinc-600"
                      />
                    </div>
                    <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-2.5">
                      <label
                        htmlFor="macro-sodium"
                        className="block text-[10px] font-bold uppercase tracking-wider text-rose-300"
                      >
                        Sodium (mg) <span className="font-semibold text-zinc-500">optional</span>
                      </label>
                      <input
                        id="macro-sodium"
                        type="number"
                        inputMode="numeric"
                        step="10"
                        min={0}
                        max={20000}
                        value={sodium || ''}
                        placeholder="0"
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => setSodium(Math.max(0, Number(e.target.value) || 0))}
                        className="mt-0.5 w-full bg-transparent text-base font-bold tabular-nums text-rose-200 outline-none placeholder:text-zinc-600"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="serving-label"
                        className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-zinc-400"
                      >
                        Portion
                      </label>
                      <input
                        id="serving-label"
                        type="text"
                        value={servingLabel}
                        onChange={(e) => setServingLabel(e.target.value)}
                        placeholder="e.g. 1 bowl"
                        className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 text-xs text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                      />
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

                {/* Save as a Meal Toggle */}
                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3.5 py-2.5">
                  <div className="flex items-center gap-2">
                    <Bookmark
                      className={`h-4 w-4 ${saveToMemory ? 'text-emerald-400' : 'text-zinc-500'}`}
                    />
                    <div>
                      <p className="text-xs font-bold text-zinc-200">
                        {scannedList.length > 1 ? 'Save List as a Quick Meal' : 'Save to Quick Meals'}
                      </p>
                      <p className="text-[11px] text-zinc-500">
                        Remember this labeled meal for 1-click logging anytime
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
                      <Bookmark className="h-4 w-4 text-emerald-400" />
                      <span>Save Meal</span>
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={(!name.trim() && !canQuickLogMacros) || isBusy}
                    className={`${
                      editingEntry ? '' : 'col-span-2'
                    } flex min-h-[54px] items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-base font-extrabold text-zinc-950 shadow-md shadow-emerald-500/20 transition hover:bg-emerald-400 active:scale-[0.98] disabled:bg-zinc-800 disabled:text-zinc-500 disabled:shadow-none`}
                  >
                    <Check className="h-5 w-5" strokeWidth={3} />
                    <span>
                      {editingEntry
                        ? 'Save Changes'
                        : canQuickLogMacros
                          ? 'Quick Log Macros'
                          : scannedList.length > 1
                            ? 'Log Meal'
                            : 'Log Food'}
                    </span>
                  </button>
                </div>
              </>
            )}
          </form>
        </div>
      </div>

      {/* Single-Item Barcode Camera Modal (Wrapped in ErrorBoundary for offline safety) */}
      {showScanner && (
        <ErrorBoundary
          fallbackMode="modal"
          onDismissModal={() => setShowScanner(false)}
        >
          <Suspense
            fallback={
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs">
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900 px-5 py-4 text-xs font-bold text-zinc-200 shadow-xl">
                  Loading barcode scanner…
                </div>
              </div>
            }
          >
            <LazyBarcodeScannerModal
              open={showScanner}
              geminiApiKey={geminiApiKey}
              soundEnabled={soundEnabled}
              hapticsEnabled={hapticsEnabled}
              onClose={() => setShowScanner(false)}
              onDetected={(code) => void handleLookupBarcode(code)}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Per-Food Servings / Grams Portion Popup */}
      {portionPrompt && (
        <BarcodePortionModal
          open={Boolean(portionPrompt)}
          barcode={portionPrompt.barcode}
          initialProduct={portionPrompt.initialProduct}
          existingItem={portionPrompt.existingItem}
          isBookmarked={isPromptItemBookmarked}
          geminiApiKey={geminiApiKey}
          hapticsEnabled={hapticsEnabled}
          onClose={() => setPortionPrompt(null)}
          onOpenSettings={() => {
            setPortionPrompt(null);
            onClose();
            onOpenSettings();
          }}
          onDiscard={() => {
            if (portionPrompt.existingItem) {
              handleRemoveScannedItem(portionPrompt.existingItem.id);
            }
            setPortionPrompt(null);
          }}
          onToggleBookmark={(snap) => {
            if (matchedPromptSavedMeal) {
              onDeleteSavedMeal(matchedPromptSavedMeal.id);
            } else {
              onSaveMeal({
                name: snap.name,
                meal,
                calories: snap.calories,
                protein: snap.protein,
                carbs: snap.carbs,
                fat: snap.fat,
                ...(snap.fiber && snap.fiber > 0 ? { fiber: snap.fiber } : {}),
                servingLabel: snap.servingLabel,
                notes: `Barcode ${portionPrompt.barcode}`,
              });
            }
          }}
          onSaveCustomBarcode={onSaveCustomBarcode}
          onConfirm={handleConfirmPortionItem}
        />
      )}
    </>
  );
};
