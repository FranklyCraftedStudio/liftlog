import type { AiNutritionEstimate, BarcodeProduct } from '../types';
import {
  loadBarcodeApiCache,
  loadCustomBarcodes,
  loadSettings,
  saveBarcodeApiCacheEntry,
} from '../utils/storage';

const GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-helium',
] as const;

function toNum(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function hasFiniteNonNeg(val: unknown): boolean {
  if (val === undefined || val === null || val === '') return false;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0;
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Validates standard Modulo-10 GTIN check digit for 8, 12, 13, or 14-digit barcodes.
 */
export function hasValidGtinCheckDigit(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  if (![8, 12, 13, 14].includes(digits.length)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length - 1; i++) {
    const d = Number(digits[i]);
    const posFromRight = digits.length - 1 - i;
    sum += posFromRight % 2 === 1 ? d * 3 : d;
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === Number(digits[digits.length - 1]);
}

/**
 * Expands an 8-digit UPC-E barcode into its equivalent 12-digit UPC-A code when valid.
 */
function expandUpcEToUpcA(upcE: string): string | null {
  if (upcE.length !== 8 || (upcE[0] !== '0' && upcE[0] !== '1')) return null;
  const ns = upcE[0];
  const d1 = upcE[1];
  const d2 = upcE[2];
  const d3 = upcE[3];
  const d4 = upcE[4];
  const d5 = upcE[5];
  const d6 = upcE[6];
  const check = upcE[7];

  let upcA = '';
  if (d6 === '0' || d6 === '1' || d6 === '2') {
    upcA = `${ns}${d1}${d2}${d6}0000${d3}${d4}${d5}${check}`;
  } else if (d6 === '3') {
    upcA = `${ns}${d1}${d2}${d3}00000${d4}${d5}${check}`;
  } else if (d6 === '4') {
    upcA = `${ns}${d1}${d2}${d3}${d4}00000${d5}${check}`;
  } else {
    upcA = `${ns}${d1}${d2}${d3}${d4}${d5}0000${d6}${check}`;
  }
  return hasValidGtinCheckDigit(upcA) ? upcA : null;
}

/**
 * Returns true if a barcode passes retail GTIN/UPC-E check-digit validation
 * (for 8, 12, 13, or 14-digit codes), or true for non-GTIN lengths (e.g. store CODE-128).
 */
export function isValidRetailBarcode(digits: string): boolean {
  if (digits.length === 8) {
    return hasValidGtinCheckDigit(digits) || expandUpcEToUpcA(digits) !== null;
  }
  if (digits.length === 12 || digits.length === 13 || digits.length === 14) {
    return hasValidGtinCheckDigit(digits);
  }
  return digits.length >= 6;
}
export function expandBarcodeVariants(rawDigits: string): string[] {
  const digits = rawDigits.replace(/\D/g, '');
  if (!digits) return [];

  const set = new Set<string>([digits]);
  const expandedUpcA = digits.length === 8 ? expandUpcEToUpcA(digits) : null;
  const seeds = expandedUpcA ? [digits, expandedUpcA] : [digits];

  for (const seed of seeds) {
    set.add(seed);
    const stripped = seed.replace(/^0+/, '');
    if (stripped.length >= 6) {
      set.add(stripped);
    }
    if (stripped.length > 0 && stripped.length <= 12) {
      set.add(stripped.padStart(12, '0'));
    }
    if (stripped.length > 0 && stripped.length <= 13) {
      set.add(stripped.padStart(13, '0'));
    }
    if (stripped.length > 0 && stripped.length <= 14) {
      set.add(stripped.padStart(14, '0'));
    }
  }

  return Array.from(set);
}

function normalizeGtinSet(digits: string): Set<string> {
  const keys = new Set<string>();
  for (const v of expandBarcodeVariants(digits)) {
    const stripped = v.replace(/^0+/, '');
    if (stripped) keys.add(stripped);
  }
  return keys;
}

/**
 * Extracts gram (or mL / oz / fl oz -> gram equivalent) weight from a serving size string
 * such as "1 bar (60g)", "2 tbsp (32 g)", "11.5 fl oz (340 mL)", or "2 oz".
 */
export function parseServingGramsFromLabel(label: string): number | null {
  const clean = label.trim();
  if (!clean) return null;

  // 1. Prefer parenthesized gram/mL weight first, e.g. "1 slice (45 g)"
  const parenMetric = clean.match(
    /\(\s*(\d+(?:\.\d+)?)\s*(?:g|grams?|grm|ml|milliliters?|mlt)\s*\)/i
  );
  if (parenMetric) {
    const val = Number(parenMetric[1]);
    if (val > 0) return round1(val);
  }

  // 2. Any explicit gram or mL number, e.g. "60 g" or "340ml"
  const directMetric = clean.match(
    /(?:^|[\s(])(\d+(?:\.\d+)?)\s*(?:g|grams?|grm|ml|milliliters?|mlt)\b/i
  );
  if (directMetric) {
    const val = Number(directMetric[1]);
    if (val > 0) return round1(val);
  }

  // 3. Fallback to US fluid ounces or weight ounces
  const flOzMatch = clean.match(
    /(?:^|[\s(])(\d+(?:\.\d+)?)\s*(?:fl\.?\s*oz\.?|fluid\s*ounces?|oza)\b/i
  );
  if (flOzMatch) {
    const val = Number(flOzMatch[1]);
    if (val > 0) return round1(val * 29.5735);
  }

  const ozMatch = clean.match(/(?:^|[\s(])(\d+(?:\.\d+)?)\s*(?:oz\.?|ounces?|onz)\b/i);
  if (ozMatch) {
    const val = Number(ozMatch[1]);
    if (val > 0) return round1(val * 28.3495);
  }

  return null;
}

function toCleanTitleCase(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const letters = trimmed.replace(/[^a-zA-Z]/g, '');
  const upperCount = letters.replace(/[^A-Z]/g, '').length;
  // Only re-case when the string is predominantly ALL CAPS (typical USDA FDC format)
  if (letters.length > 3 && upperCount / letters.length < 0.75) {
    return trimmed;
  }
  const smallWords = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
  return trimmed
    .toLowerCase()
    .split(/\s+/)
    .map((word, idx) => {
      const cleanWord = word.replace(/[^a-z]/g, '');
      if (idx > 0 && smallWords.has(cleanWord)) {
        return word;
      }
      return word.replace(/(^|[-(/])([a-z])/g, (_, p1: string, p2: string) => `${p1}${p2.toUpperCase()}`);
    })
    .join(' ');
}

function formatUsdaProductName(description: string, brandName?: string): { name: string; brand?: string } {
  const parts = description
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  // USDA descriptions often repeat the flavor at the end, e.g. "PROTEIN BAR, COOKIE DOUGH, COOKIE DOUGH"
  if (parts.length >= 2) {
    const lastLower = parts[parts.length - 1].toLowerCase();
    const earlierJoined = parts.slice(0, -1).join(' ').toLowerCase();
    if (earlierJoined.includes(lastLower)) {
      parts.pop();
    }
  }

  let cleanName = toCleanTitleCase(parts.join(', '));
  const cleanBrand = brandName ? toCleanTitleCase(brandName) : undefined;

  if (cleanBrand && cleanName.toLowerCase().startsWith(cleanBrand.toLowerCase())) {
    const stripped = cleanName.slice(cleanBrand.length).replace(/^[\s,\-–]+/, '').trim();
    if (stripped.length >= 3) {
      cleanName = stripped;
    }
  }

  return {
    name: cleanName || description.trim(),
    brand: cleanBrand,
  };
}

function formatUsdaServingLabel(
  householdText: string | undefined,
  servingGrams: number | null,
  servingUnitRaw: string | undefined
): string {
  const isMl = /^(ml|mlt|milliliters?)$/i.test((servingUnitRaw || '').trim());
  const metricUnit = isMl ? 'mL' : 'g';

  let cleanHousehold = (householdText || '')
    .trim()
    .replace(/\bOZA\b/gi, 'fl oz')
    .replace(/\bONZ\b/gi, 'oz')
    .replace(/\bGRM\b/gi, 'g')
    .replace(/\bMLT\b/gi, 'mL')
    .replace(/\bTBP\b/gi, 'tbsp')
    .replace(/\bTSP\b/gi, 'tsp')
    .replace(/\bCUP\b/gi, 'cup')
    .replace(/\s+/g, ' ');

  if (/^\d+(\.\d+)?\s*(g|mL)$/i.test(cleanHousehold)) {
    cleanHousehold = '';
  }

  if (cleanHousehold && servingGrams) {
    const hasMetricAlready = /\b\d+(?:\.\d+)?\s*(?:g|ml)\b/i.test(cleanHousehold);
    return hasMetricAlready
      ? cleanHousehold
      : `${cleanHousehold} (${servingGrams}${metricUnit})`;
  }
  if (cleanHousehold) return cleanHousehold;
  if (servingGrams) return `${servingGrams} ${metricUnit}`;
  return '100 g';
}

function snapUsdaServingCalories(rawCal: number, kcal100: number, factor: number): number {
  if (rawCal < 2.5) return 0;
  // USDA Branded foodNutrients store integer kcal/100g calculated from the FDA per-serving label.
  // Snap back to the FDA 5- or 10-kcal label increment when within integer quantization tolerance.
  const fdaStep = rawCal > 50 ? 10 : 5;
  const snapped = Math.round(rawCal / fdaStep) * fdaStep;
  const tol = Math.max(0.6, 0.55 * factor);
  if (Number.isInteger(kcal100) && Math.abs(rawCal - snapped) <= tol) {
    return snapped;
  }
  return Math.round(rawCal);
}

function snapUsdaServingMacro(rawMacro: number, per100Val: number, factor: number): number {
  if (rawMacro <= 0.05) return 0;
  const snappedHalf = Math.round(rawMacro * 2) / 2;
  const quantStep = per100Val >= 10 ? 0.055 : 0.01;
  const tol = quantStep * factor + 0.03;
  if (Math.abs(rawMacro - snappedHalf) <= tol) {
    return round1(snappedHalf);
  }
  return round1(rawMacro);
}

interface UsdaSearchFoodNutrient {
  nutrientId?: number;
  nutrientNumber?: string;
  unitName?: string;
  value?: number;
}

interface UsdaSearchFoodItem {
  fdcId: number;
  description?: string;
  brandName?: string;
  brandOwner?: string;
  gtinUpc?: string;
  servingSize?: number;
  servingSizeUnit?: string;
  householdServingFullText?: string;
  publishedDate?: string;
  foodNutrients?: UsdaSearchFoodNutrient[];
}

async function lookupUsdaBarcode(
  barcode: string,
  usdaApiKey: string,
  signal: AbortSignal
): Promise<BarcodeProduct | null> {
  const variants = expandBarcodeVariants(barcode);
  const targetKeys = normalizeGtinSet(barcode);
  const apiKey = usdaApiKey.trim() || 'DEMO_KEY';

  const query = encodeURIComponent(variants.join(' '));
  const url = `https://api.nal.usda.gov/fdc/v1/foods/search?query=${query}&dataType=Branded&pageSize=12&api_key=${encodeURIComponent(
    apiKey
  )}`;

  const res = await fetch(url, { signal });
  if (res.status === 404) return null;
  if (res.status === 429 || res.status === 403) {
    // Rate-limited or invalid key: return null so lookupBarcode seamlessly falls back to Open Food Facts
    return null;
  }
  if (!res.ok) {
    return null;
  }

  const data = (await res.json()) as { foods?: UsdaSearchFoodItem[] };
  if (!Array.isArray(data.foods) || data.foods.length === 0) {
    return null;
  }

  // Strictly match on normalized GTIN/UPC so text search never returns an unrelated product
  const exactMatches = data.foods.filter((item) => {
    const itemDigits = String(item.gtinUpc || '').replace(/\D/g, '');
    if (!itemDigits) return false;
    const stripped = itemDigits.replace(/^0+/, '');
    return Boolean(stripped && targetKeys.has(stripped));
  });

  if (exactMatches.length === 0) {
    return null;
  }

  // Pick the newest published formulation that includes macronutrients
  exactMatches.sort((a, b) => {
    const aHas = Array.isArray(a.foodNutrients) && a.foodNutrients.length > 0 ? 1 : 0;
    const bHas = Array.isArray(b.foodNutrients) && b.foodNutrients.length > 0 ? 1 : 0;
    if (bHas !== aHas) return bHas - aHas;
    return String(b.publishedDate || '').localeCompare(String(a.publishedDate || ''));
  });

  const best = exactMatches[0];
  const nutrients = best.foodNutrients ?? [];

  let kcal100: number | null = null;
  let kj100: number | null = null;
  let prot100 = 0;
  let carbs100 = 0;
  let fat100 = 0;
  let hasAnyMacro = false;

  for (const n of nutrients) {
    const id = Number(n.nutrientId);
    const num = String(n.nutrientNumber || '');
    const unit = String(n.unitName || '').toUpperCase();
    const val = toNum(n.value);

    if (id === 1008 || num === '208' || id === 2047 || id === 2048) {
      hasAnyMacro = true;
      if (unit === 'KJ') {
        kj100 = val;
      } else {
        kcal100 = val;
      }
    } else if (id === 1062 || num === '268') {
      hasAnyMacro = true;
      kj100 = val;
    } else if (id === 1003 || num === '203') {
      hasAnyMacro = true;
      prot100 = val;
    } else if (id === 1005 || num === '205') {
      hasAnyMacro = true;
      carbs100 = val;
    } else if (id === 1004 || num === '204') {
      hasAnyMacro = true;
      fat100 = val;
    }
  }

  const resolvedKcal100 = kcal100 !== null ? kcal100 : kj100 !== null ? kj100 / 4.184 : 0;

  const rawServingSize = toNum(best.servingSize);
  const servingUnit = String(best.servingSizeUnit || '').trim();
  let servingGrams: number | null = null;
  if (rawServingSize > 0) {
    if (/^(oz|onz|ounces?)$/i.test(servingUnit)) {
      servingGrams = round1(rawServingSize * 28.3495);
    } else if (/^(oza|fl\.?\s*oz\.?)$/i.test(servingUnit)) {
      servingGrams = round1(rawServingSize * 29.5735);
    } else {
      servingGrams = round1(rawServingSize);
    }
  } else if (best.householdServingFullText) {
    servingGrams = parseServingGramsFromLabel(best.householdServingFullText);
  }

  let per100g = {
    calories: Math.round(resolvedKcal100),
    protein: round1(prot100),
    carbs: round1(carbs100),
    fat: round1(fat100),
  };

  let perServing: BarcodeProduct['perServing'] = null;
  if (servingGrams !== null && servingGrams > 0) {
    const factor = servingGrams / 100;
    perServing = {
      calories: snapUsdaServingCalories(resolvedKcal100 * factor, resolvedKcal100, factor),
      protein: snapUsdaServingMacro(prot100 * factor, prot100, factor),
      carbs: snapUsdaServingMacro(carbs100 * factor, carbs100, factor),
      fat: snapUsdaServingMacro(fat100 * factor, fat100, factor),
    };
    // Keep per100g strictly consistent with the FDA serving values so swapping
    // between 1 serving (e.g. 60g) and 60 grams produces identical numbers
    per100g = {
      calories: round1((perServing.calories / servingGrams) * 100),
      protein: round1((perServing.protein / servingGrams) * 100),
      carbs: round1((perServing.carbs / servingGrams) * 100),
      fat: round1((perServing.fat / servingGrams) * 100),
    };
  } else {
    perServing = { ...per100g };
    servingGrams = 100;
  }

  const { name, brand } = formatUsdaProductName(
    best.description || `Packaged Food (${barcode})`,
    best.brandName || best.brandOwner
  );
  const servingSizeLabel = formatUsdaServingLabel(
    best.householdServingFullText,
    servingGrams,
    best.servingSizeUnit
  );

  return {
    barcode,
    name,
    brand,
    servingSizeLabel,
    servingGrams,
    per100g,
    perServing,
    dataSource: 'usda',
    missingNutrition: !hasAnyMacro,
  };
}

async function lookupOpenFoodFactsBarcode(
  barcode: string,
  signal: AbortSignal
): Promise<BarcodeProduct | null> {
  const variants = expandBarcodeVariants(barcode);
  // Try the exact scanned digits first, then 12-digit UPC-A / 13-digit EAN-13 fallbacks
  const orderedCandidates = [
    barcode,
    ...variants.filter((v) => v !== barcode && (v.length === 12 || v.length === 13)),
  ].slice(0, 3);

  for (const candidate of orderedCandidates) {
    const url = `https://us.openfoodfacts.org/api/v2/product/${encodeURIComponent(
      candidate
    )}.json?fields=product_name,product_name_en,brands,nutrition_data_per,serving_size,serving_quantity,nutriments`;

    const res = await fetch(url, { signal });
    if (res.status === 404) {
      continue;
    }
    if (!res.ok) {
      throw new Error(`Food database returned HTTP ${res.status}.`);
    }

    const data = (await res.json()) as {
      status?: number;
      product?: {
        product_name?: string;
        product_name_en?: string;
        brands?: string;
        nutrition_data_per?: string;
        serving_size?: string;
        serving_quantity?: number | string;
        nutriments?: Record<string, unknown>;
      };
    };

    if (data.status !== 1 || !data.product) {
      continue;
    }

    const p = data.product;
    const nutr = p.nutriments ?? {};
    const dataPerServing = String(p.nutrition_data_per || '').toLowerCase() === 'serving';

    const hasAnyNutrientField =
      hasFiniteNonNeg(nutr['energy-kcal_100g']) ||
      hasFiniteNonNeg(nutr['energy-kj_100g']) ||
      hasFiniteNonNeg(nutr['energy-kcal_serving']) ||
      hasFiniteNonNeg(nutr['energy-kj_serving']) ||
      hasFiniteNonNeg(nutr['energy-kcal']) ||
      hasFiniteNonNeg(nutr['proteins_100g']) ||
      hasFiniteNonNeg(nutr['proteins_serving']) ||
      hasFiniteNonNeg(nutr['carbohydrates_100g']) ||
      hasFiniteNonNeg(nutr['carbohydrates_serving']) ||
      hasFiniteNonNeg(nutr['fat_100g']) ||
      hasFiniteNonNeg(nutr['fat_serving']);

    const parsedServingQty = toNum(p.serving_quantity);
    const labelServingGrams = p.serving_size ? parseServingGramsFromLabel(p.serving_size) : null;
    let servingGrams: number | null =
      parsedServingQty > 0 ? round1(parsedServingQty) : labelServingGrams;

    const hasKcal100 =
      hasFiniteNonNeg(nutr['energy-kcal_100g']) ||
      hasFiniteNonNeg(nutr['energy-kj_100g']) ||
      (!dataPerServing && hasFiniteNonNeg(nutr['energy-kcal']));

    const rawKcal100 = hasFiniteNonNeg(nutr['energy-kcal_100g'])
      ? toNum(nutr['energy-kcal_100g'])
      : hasFiniteNonNeg(nutr['energy-kj_100g'])
        ? toNum(nutr['energy-kj_100g']) / 4.184
        : !dataPerServing && hasFiniteNonNeg(nutr['energy-kcal'])
          ? toNum(nutr['energy-kcal'])
          : 0;

    const hasKcalServing =
      hasFiniteNonNeg(nutr['energy-kcal_serving']) ||
      hasFiniteNonNeg(nutr['energy-kj_serving']) ||
      (dataPerServing && hasFiniteNonNeg(nutr['energy-kcal']));

    const rawKcalServing = hasFiniteNonNeg(nutr['energy-kcal_serving'])
      ? toNum(nutr['energy-kcal_serving'])
      : hasFiniteNonNeg(nutr['energy-kj_serving'])
        ? toNum(nutr['energy-kj_serving']) / 4.184
        : dataPerServing && hasFiniteNonNeg(nutr['energy-kcal'])
          ? toNum(nutr['energy-kcal'])
          : 0;

    const hasProt100 = hasFiniteNonNeg(nutr['proteins_100g']);
    const hasCarbs100 = hasFiniteNonNeg(nutr['carbohydrates_100g']);
    const hasFat100 = hasFiniteNonNeg(nutr['fat_100g']);

    const hasProtServ = hasFiniteNonNeg(nutr['proteins_serving']);
    const hasCarbsServ = hasFiniteNonNeg(nutr['carbohydrates_serving']);
    const hasFatServ = hasFiniteNonNeg(nutr['fat_serving']);

    const factor = servingGrams && servingGrams > 0 ? servingGrams / 100 : null;

    // Resolve per-serving first using explicit *_serving values and backfilling any missing field from *_100g
    let perServing: BarcodeProduct['perServing'] = null;
    if (hasKcalServing || hasProtServ || hasCarbsServ || hasFatServ || factor !== null) {
      const servCal = hasKcalServing
        ? Math.round(rawKcalServing)
        : factor !== null
          ? Math.round(rawKcal100 * factor)
          : 0;
      const servProt = hasProtServ
        ? round1(toNum(nutr['proteins_serving']))
        : factor !== null
          ? round1(toNum(nutr['proteins_100g']) * factor)
          : 0;
      const servCarbs = hasCarbsServ
        ? round1(toNum(nutr['carbohydrates_serving']))
        : factor !== null
          ? round1(toNum(nutr['carbohydrates_100g']) * factor)
          : 0;
      const servFat = hasFatServ
        ? round1(toNum(nutr['fat_serving']))
        : factor !== null
          ? round1(toNum(nutr['fat_100g']) * factor)
          : 0;

      perServing = {
        calories: servCal,
        protein: servProt,
        carbs: servCarbs,
        fat: servFat,
      };
    }

    // Resolve per-100g, backfilling from perServing if only serving macros were entered
    let per100g = {
      calories: hasKcal100
        ? round1(rawKcal100)
        : perServing && factor
          ? round1(perServing.calories / factor)
          : 0,
      protein: hasProt100
        ? round1(toNum(nutr['proteins_100g']))
        : perServing && factor
          ? round1(perServing.protein / factor)
          : 0,
      carbs: hasCarbs100
        ? round1(toNum(nutr['carbohydrates_100g']))
        : perServing && factor
          ? round1(perServing.carbs / factor)
          : 0,
      fat: hasFat100
        ? round1(toNum(nutr['fat_100g']))
        : perServing && factor
          ? round1(perServing.fat / factor)
          : 0,
    };

    if (perServing && servingGrams && servingGrams > 0) {
      // Align per100g to perServing so switching Servings <-> Grams at 1 serving matches 1:1
      per100g = {
        calories: round1((perServing.calories / servingGrams) * 100),
        protein: round1((perServing.protein / servingGrams) * 100),
        carbs: round1((perServing.carbs / servingGrams) * 100),
        fat: round1((perServing.fat / servingGrams) * 100),
      };
    } else if (!perServing) {
      perServing = {
        calories: Math.round(per100g.calories),
        protein: round1(per100g.protein),
        carbs: round1(per100g.carbs),
        fat: round1(per100g.fat),
      };
      servingGrams = 100;
    }

    const allZero =
      per100g.calories === 0 &&
      per100g.protein === 0 &&
      per100g.carbs === 0 &&
      per100g.fat === 0 &&
      perServing.calories === 0 &&
      perServing.protein === 0 &&
      perServing.carbs === 0 &&
      perServing.fat === 0;

    const missingNutrition =
      !hasAnyNutrientField ||
      (allZero && !hasKcal100 && !hasKcalServing);

    const name =
      (p.product_name_en || p.product_name || '').trim() || `Packaged Food (${barcode})`;
    const brand = (p.brands || '').trim() || undefined;
    const servingSizeLabel =
      (p.serving_size || '').trim() || (servingGrams ? `${servingGrams} g` : '100 g');

    return {
      barcode,
      name,
      brand,
      servingSizeLabel,
      servingGrams,
      per100g,
      perServing,
      dataSource: 'openfoodfacts',
      missingNutrition,
    };
  }

  return null;
}

/**
 * Look up a food barcode (UPC / EAN):
 * 1. User-saved custom barcodes (instant, offline, matches across UPC-A / EAN-13 variants)
 * 2. Local API lookup cache (instant, offline, saves USDA rate limits on repeat foods)
 * 3. USDA FoodData Central Branded Foods (authoritative US Nutrition Facts labels & Total Carbs)
 * 4. US Open Food Facts v2 fallback (with serving-size gram parser & per-field backfills)
 */
export async function lookupBarcode(rawBarcode: string): Promise<BarcodeProduct | null> {
  const barcode = rawBarcode.replace(/\D/g, '');
  if (barcode.length < 6) {
    throw new Error('Please enter or scan a valid barcode (at least 6 digits).');
  }

  const variants = expandBarcodeVariants(barcode);

  // 1. Check user-saved custom barcode memory first across all normalized UPC/EAN variants
  const customMap = loadCustomBarcodes();
  for (const v of variants) {
    if (customMap[v]) {
      return { ...customMap[v], barcode, dataSource: 'custom', isCustom: true };
    }
  }

  // 2. Check cached USDA / Open Food Facts lookups
  const apiCache = loadBarcodeApiCache();
  for (const v of variants) {
    if (apiCache[v] && !apiCache[v].missingNutrition) {
      return { ...apiCache[v], barcode };
    }
  }

  const usdaApiKey = loadSettings().usdaApiKey ?? '';
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12000);

  try {
    // 3. Primary US lookup: USDA FoodData Central Branded Foods
    let usdaPartial: BarcodeProduct | null = null;
    try {
      const usdaMatch = await lookupUsdaBarcode(barcode, usdaApiKey, controller.signal);
      if (usdaMatch && !usdaMatch.missingNutrition) {
        saveBarcodeApiCacheEntry(usdaMatch);
        return usdaMatch;
      }
      if (usdaMatch) {
        usdaPartial = usdaMatch;
      }
    } catch {
      // Fall through to Open Food Facts if USDA is unreachable or timed out
    }

    // 4. Secondary fallback: US Open Food Facts
    const offMatch = await lookupOpenFoodFactsBarcode(barcode, controller.signal);
    if (offMatch) {
      if (!offMatch.missingNutrition) {
        saveBarcodeApiCacheEntry(offMatch);
      }
      return offMatch;
    }

    return usdaPartial;
  } finally {
    window.clearTimeout(timeout);
  }
}

export function buildCustomBarcodeProduct(params: {
  barcode: string;
  name: string;
  servingLabel: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}): BarcodeProduct {
  const cleanServing = params.servingLabel.trim() || '1 serving';
  const servingGrams = parseServingGramsFromLabel(cleanServing);

  const perServing = {
    calories: Math.max(0, Math.round(params.calories)),
    protein: round1(Math.max(0, params.protein)),
    carbs: round1(Math.max(0, params.carbs)),
    fat: round1(Math.max(0, params.fat)),
  };

  const per100g =
    servingGrams && servingGrams > 0
      ? {
          calories: round1((perServing.calories / servingGrams) * 100),
          protein: round1((perServing.protein / servingGrams) * 100),
          carbs: round1((perServing.carbs / servingGrams) * 100),
          fat: round1((perServing.fat / servingGrams) * 100),
        }
      : { ...perServing };

  return {
    barcode: params.barcode,
    name: params.name.trim(),
    servingSizeLabel: cleanServing,
    servingGrams,
    per100g,
    perServing,
    dataSource: 'custom',
    isCustom: true,
  };
}

/**
 * Downscales and compresses phone camera images (max 1024px, JPEG 0.82)
 * so Gemini Vision analysis is fast even on gym LTE/5G.
 */
export async function compressFoodImage(
  file: File
): Promise<{ base64: string; mimeType: string; previewUrl: string }> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the selected photo.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not decode the selected photo.'));
    image.src = dataUrl;
  });

  const maxSide = 1024;
  let { width, height } = img;
  if (width > maxSide || height > maxSide) {
    if (width >= height) {
      height = Math.round((height * maxSide) / width);
      width = maxSide;
    } else {
      width = Math.round((width * maxSide) / height);
      height = maxSide;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Image processing is unavailable in this browser.');
  }
  ctx.drawImage(img, 0, 0, width, height);

  const compressedUrl = canvas.toDataURL('image/jpeg', 0.82);
  const base64 = compressedUrl.split(',')[1] || '';

  return {
    base64,
    mimeType: 'image/jpeg',
    previewUrl: compressedUrl,
  };
}

const NUTRITION_SCHEMA = {
  type: 'OBJECT',
  properties: {
    name: {
      type: 'STRING',
      description: 'Concise, clear meal or food name (max 60 chars)',
    },
    calories: {
      type: 'NUMBER',
      description: 'Total estimated calories in kcal (integer)',
    },
    protein: {
      type: 'NUMBER',
      description: 'Total estimated protein in grams',
    },
    carbs: {
      type: 'NUMBER',
      description: 'Total estimated carbohydrates in grams',
    },
    fat: {
      type: 'NUMBER',
      description: 'Total estimated fat in grams',
    },
    servingLabel: {
      type: 'STRING',
      description: 'Estimated portion size, e.g. "1 plate (~450g)" or "2 eggs + 2 toast"',
    },
    confidence: {
      type: 'STRING',
      enum: ['high', 'medium', 'low'],
    },
    notes: {
      type: 'STRING',
      description: 'Brief breakdown of items and assumptions (1 short sentence)',
    },
  },
  required: ['name', 'calories', 'protein', 'carbs', 'fat', 'servingLabel', 'confidence', 'notes'],
};

async function callGeminiNutrition(
  apiKey: string,
  parts: Array<Record<string, unknown>>
): Promise<AiNutritionEstimate> {
  const key = apiKey.trim();
  if (!key) {
    throw new Error('Add your free Gemini API key in Settings to use AI photo & meal scanning.');
  }

  let lastError: Error | null = null;

  for (let i = 0; i < GEMINI_MODELS.length; i++) {
    const modelName = GEMINI_MODELS[i];
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 25000);

    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(
        key
      )}`;

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
            responseSchema: NUTRITION_SCHEMA,
          },
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        let detail = `Gemini API error (HTTP ${res.status})`;
        try {
          const errJson = (await res.json()) as { error?: { message?: string } };
          if (errJson.error?.message) {
            detail = errJson.error.message;
          }
        } catch {
          // Ignore parse error
        }

        const isInvalidKey =
          res.status === 401 ||
          ((res.status === 400 || res.status === 403) &&
            /api[_\s-]?key|unauthenticated/i.test(detail));

        const shouldTryNextModel =
          !isInvalidKey &&
          (res.status === 404 ||
            res.status === 429 ||
            res.status === 500 ||
            res.status === 502 ||
            res.status === 503 ||
            res.status === 504 ||
            /no longer available|not found|not supported for generateContent|quota|rate limit|resource_exhausted|overloaded|unavailable/i.test(
              detail
            ));

        if (shouldTryNextModel && i < GEMINI_MODELS.length - 1) {
          lastError = new Error(detail);
          continue;
        }

        throw new Error(detail);
      }

      const data = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };

      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        throw new Error(
          'Gemini returned an empty response. Try again with a clearer description or photo.'
        );
      }

      const parsed = JSON.parse(rawText) as Partial<AiNutritionEstimate>;
      return {
        name: String(parsed.name || 'Estimated Meal').trim(),
        calories: Math.round(toNum(parsed.calories)),
        protein: Math.round(toNum(parsed.protein)),
        carbs: Math.round(toNum(parsed.carbs)),
        fat: Math.round(toNum(parsed.fat)),
        servingLabel: String(parsed.servingLabel || '1 serving').trim(),
        confidence:
          parsed.confidence === 'high' || parsed.confidence === 'low'
            ? parsed.confidence
            : 'medium',
        notes: String(parsed.notes || '').trim(),
      };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        const timeoutErr = new Error('AI request timed out — check signal and try again.');
        if (i < GEMINI_MODELS.length - 1) {
          lastError = timeoutErr;
          continue;
        }
        throw timeoutErr;
      }
      throw err;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  throw lastError ?? new Error('Could not reach Gemini API.');
}

export async function estimateNutritionFromText(
  apiKey: string,
  description: string
): Promise<AiNutritionEstimate> {
  const trimmed = description.trim();
  if (!trimmed) {
    throw new Error('Enter a meal description first.');
  }

  return callGeminiNutrition(apiKey, [
    {
      text: `You are a sports nutritionist estimating calories and macros for a gym athlete tracking protein and calories. Estimate realistic USDA-grounded nutrition for the following meal description. Be practical and accurate—don't undercount oils, sauces, or cheese if mentioned.\n\nMeal: "${trimmed}"`,
    },
  ]);
}

export async function estimateNutritionFromPhoto(
  apiKey: string,
  base64: string,
  mimeType: string,
  extraContext?: string
): Promise<AiNutritionEstimate> {
  const contextLine = extraContext?.trim()
    ? `\nAdditional user context: "${extraContext.trim()}"`
    : '';

  return callGeminiNutrition(apiKey, [
    {
      text: `You are a sports nutritionist estimating calories and macros from a food photo for a gym athlete. Identify every visible food item, estimate realistic portion weights, and return the combined calories, protein, carbs, and fat.${contextLine}`,
    },
    {
      inline_data: {
        mime_type: mimeType,
        data: base64,
      },
    },
  ]);
}
