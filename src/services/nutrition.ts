import type { AiNutritionEstimate, BarcodeProduct } from '../types.ts';
import { round1 } from '../utils/date.ts';
import {
  loadBarcodeApiCache,
  loadCustomBarcodes,
  loadSettings,
  saveBarcodeApiCacheEntry,
} from '../utils/storage.ts';

export { round1 };

const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash'] as const;

const GEMINI_SEARCH_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash'] as const;

function isInvalidGeminiApiKey(status: number, detail: string): boolean {
  return (
    status === 401 ||
    ((status === 400 || status === 403) &&
      /api[_\s-]?key|unauthenticated|permission_denied/i.test(detail))
  );
}

async function readGeminiErrorDetail(res: Response): Promise<string> {
  let detail = `Gemini API error (HTTP ${res.status})`;
  try {
    const errJson = (await res.json()) as { error?: { message?: string } };
    if (errJson.error?.message) {
      detail = errJson.error.message;
    }
  } catch {
    // Ignore parse error
  }
  return detail;
}

function toNum(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function hasFiniteNonNeg(val: unknown): boolean {
  if (val === undefined || val === null || val === '') return false;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0;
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

  const upcA =
    d6 === '0' || d6 === '1' || d6 === '2'
      ? `${ns}${d1}${d2}${d6}0000${d3}${d4}${d5}${check}`
      : d6 === '3'
        ? `${ns}${d1}${d2}${d3}00000${d4}${d5}${check}`
        : d6 === '4'
          ? `${ns}${d1}${d2}${d3}${d4}00000${d5}${check}`
          : `${ns}${d1}${d2}${d3}${d4}${d5}0000${d6}${check}`;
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

  if (expandedUpcA) {
    // For 8-digit UPC-E, prioritize the true expanded 12-digit UPC-A and its 13/14-digit GTIN forms
    // rather than bogus zero-padded unexpanded 8-digit strings.
    set.add(expandedUpcA);
    set.add(expandedUpcA.padStart(13, '0'));
    set.add(expandedUpcA.padStart(14, '0'));
    const strippedUpcA = expandedUpcA.replace(/^0+/, '');
    if (strippedUpcA.length >= 6) {
      set.add(strippedUpcA);
    }
    const strippedUpcE = digits.replace(/^0+/, '');
    if (strippedUpcE.length >= 6) {
      set.add(strippedUpcE);
    }
    return Array.from(set);
  }

  const stripped = digits.replace(/^0+/, '');
  if (stripped.length > 0 && stripped.length <= 12) {
    set.add(stripped.padStart(12, '0'));
  }
  if (stripped.length > 0 && stripped.length <= 13) {
    set.add(stripped.padStart(13, '0'));
  }
  if (stripped.length > 0 && stripped.length <= 14) {
    set.add(stripped.padStart(14, '0'));
  }
  if (stripped.length >= 6) {
    set.add(stripped);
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

  // 3. Fallback to US fluid ounces or weight ounces (supports multi-pack strings like "12/12oz" or "24 12 fl oz cans")
  const multiPackOz = clean.match(
    /\b\d+\s*(?:\/|x|×|\s)\s*(\d+(?:\.\d+)?)\s*(?:fl\.?\s*oz\.?|oz\.?)\b/i
  );
  if (multiPackOz) {
    const singleOz = Number(multiPackOz[1]);
    if (singleOz > 0 && singleOz <= 64) {
      return round1(singleOz * 29.5735);
    }
  }

  const flOzMatch = clean.match(
    /(?:^|[\s(/])(\d+(?:\.\d+)?)\s*(?:fl\.?\s*oz\.?|fluid\s*ounces?|oza)\b/i
  );
  if (flOzMatch) {
    const val = Number(flOzMatch[1]);
    if (val > 0) return round1(val * 29.5735);
  }

  const ozMatch = clean.match(/(?:^|[\s(/])(\d+(?:\.\d+)?)\s*(?:oz\.?|ounces?|onz)\b/i);
  if (ozMatch) {
    const val = Number(ozMatch[1]);
    if (val > 0) return round1(val * 28.3495);
  }

  return null;
}

interface BrewerMacroSpec {
  pattern: RegExp;
  canonicalName?: string;
  calories12oz: number;
  protein12oz: number;
  carbs12oz: number;
  fat12oz: number;
}

// Official brewer / USDA SR Legacy specs per 12 fl oz (355 mL) for TTB-regulated US beers & seltzers
// (TTB beverages are excluded from USDA Branded barcode databases and rarely carry Nutrition Facts panels)
const KNOWN_BREWER_SPECS_12OZ: BrewerMacroSpec[] = [
  { pattern: /\bmichelob\s+ultra\b/i, canonicalName: 'Michelob Ultra', calories12oz: 95, protein12oz: 0.6, carbs12oz: 2.6, fat12oz: 0 },
  { pattern: /\bmiller\s+lite\b|\bmiller\b.*\bbeer\b/i, canonicalName: 'Miller Lite', calories12oz: 96, protein12oz: 0.5, carbs12oz: 3.2, fat12oz: 0 },
  { pattern: /\bcoors\s+light\b/i, canonicalName: 'Coors Light', calories12oz: 102, protein12oz: 0.7, carbs12oz: 5.0, fat12oz: 0 },
  { pattern: /\bcoors\s+banquet\b/i, canonicalName: 'Coors Banquet', calories12oz: 147, protein12oz: 1.2, carbs12oz: 11.7, fat12oz: 0 },
  { pattern: /\bbud\s+light\b/i, canonicalName: 'Bud Light', calories12oz: 110, protein12oz: 0.9, carbs12oz: 6.6, fat12oz: 0 },
  { pattern: /\bbudweiser\b/i, canonicalName: 'Budweiser', calories12oz: 145, protein12oz: 1.3, carbs12oz: 10.6, fat12oz: 0 },
  { pattern: /\bbusch\s+light\b/i, canonicalName: 'Busch Light', calories12oz: 95, protein12oz: 0.7, carbs12oz: 3.2, fat12oz: 0 },
  { pattern: /\bbusch\b/i, canonicalName: 'Busch Beer', calories12oz: 114, protein12oz: 0.9, carbs12oz: 6.9, fat12oz: 0 },
  { pattern: /\bmodelo\s+especial\b/i, canonicalName: 'Modelo Especial', calories12oz: 143, protein12oz: 1.1, carbs12oz: 13.6, fat12oz: 0 },
  { pattern: /\bmodelo\s+negra\b|\bnegra\s+modelo\b/i, canonicalName: 'Modelo Negra', calories12oz: 173, protein12oz: 1.5, carbs12oz: 15.8, fat12oz: 0 },
  { pattern: /\bmodelo\s+oro\b/i, canonicalName: 'Modelo Oro', calories12oz: 90, protein12oz: 0.6, carbs12oz: 3.0, fat12oz: 0 },
  { pattern: /\bcorona\s+premier\b/i, canonicalName: 'Corona Premier', calories12oz: 90, protein12oz: 0.7, carbs12oz: 2.6, fat12oz: 0 },
  { pattern: /\bcorona\s+light\b/i, canonicalName: 'Corona Light', calories12oz: 99, protein12oz: 0.8, carbs12oz: 5.0, fat12oz: 0 },
  { pattern: /\bcorona\b/i, canonicalName: 'Corona Extra', calories12oz: 148, protein12oz: 1.2, carbs12oz: 13.9, fat12oz: 0 },
  { pattern: /\bheineken\s+silver\b/i, canonicalName: 'Heineken Silver', calories12oz: 95, protein12oz: 0.6, carbs12oz: 3.2, fat12oz: 0 },
  { pattern: /\bheineken\s+0\.?0\b/i, canonicalName: 'Heineken 0.0', calories12oz: 69, protein12oz: 0, carbs12oz: 16.0, fat12oz: 0 },
  { pattern: /\bheineken\b/i, canonicalName: 'Heineken', calories12oz: 142, protein12oz: 1.5, carbs12oz: 11.0, fat12oz: 0 },
  { pattern: /\bstella\s+artois\b/i, canonicalName: 'Stella Artois', calories12oz: 141, protein12oz: 1.2, carbs12oz: 10.9, fat12oz: 0 },
  { pattern: /\bguinness\b/i, canonicalName: 'Guinness Draught', calories12oz: 125, protein12oz: 1.0, carbs12oz: 9.9, fat12oz: 0 },
  { pattern: /\bblue\s+moon\b/i, canonicalName: 'Blue Moon Belgian White', calories12oz: 168, protein12oz: 1.9, carbs12oz: 13.9, fat12oz: 0 },
  { pattern: /\byuengling\s+flight\b/i, canonicalName: 'Yuengling Flight', calories12oz: 95, protein12oz: 0.6, carbs12oz: 2.6, fat12oz: 0 },
  { pattern: /\byuengling\s+light\b/i, canonicalName: 'Yuengling Light Lager', calories12oz: 99, protein12oz: 0.9, carbs12oz: 8.5, fat12oz: 0 },
  { pattern: /\byuengling\b/i, canonicalName: 'Yuengling Traditional Lager', calories12oz: 141, protein12oz: 1.1, carbs12oz: 12.0, fat12oz: 0 },
  { pattern: /\bpabst|\bpbr\b/i, canonicalName: 'Pabst Blue Ribbon', calories12oz: 144, protein12oz: 1.0, carbs12oz: 12.0, fat12oz: 0 },
  { pattern: /\bdos\s+equis\b/i, canonicalName: 'Dos Equis Lager', calories12oz: 131, protein12oz: 1.0, carbs12oz: 11.0, fat12oz: 0 },
  { pattern: /\bpacifico\b/i, canonicalName: 'Pacifico Clara', calories12oz: 143, protein12oz: 1.2, carbs12oz: 13.2, fat12oz: 0 },
  { pattern: /\bwhite\s+claw\b|\btruly\s+hard\b|\bhigh\s+noon\b|\btopo\s+chico\s+hard\b/i, calories12oz: 100, protein12oz: 0, carbs12oz: 2.0, fat12oz: 0 },
  { pattern: /\bhazy\s+ipa\b|\bimperial\s+ipa\b|\bdouble\s+ipa\b/i, calories12oz: 220, protein12oz: 2.0, carbs12oz: 18.0, fat12oz: 0 },
  { pattern: /\bipa\b|\bindia\s+pale\s+ale\b/i, calories12oz: 190, protein12oz: 1.6, carbs12oz: 15.0, fat12oz: 0 },
  { pattern: /\blight\s+beer\b|\blight\s+lager\b/i, calories12oz: 103, protein12oz: 0.9, carbs12oz: 5.8, fat12oz: 0 },
];

export function hydrateKnownBeverageStub(stub: BarcodeProduct): BarcodeProduct | null {
  const isUnscaled100g = stub.servingSizeLabel === '100 g' || stub.servingSizeLabel === '100 mL';
  if (!stub.missingNutrition && !isUnscaled100g) return stub;
  const combined = `${stub.brand ?? ''} ${stub.name}`.trim();
  if (!combined || combined.startsWith('Packaged Food (')) return null;

  for (const spec of KNOWN_BREWER_SPECS_12OZ) {
    if (spec.pattern.test(combined)) {
      const servingMl =
        stub.servingGrams && stub.servingGrams >= 180 && stub.servingGrams <= 1000
          ? stub.servingGrams
          : 355;
      const ratio = servingMl / 355;
      const perServing = {
        calories: Math.round(spec.calories12oz * ratio),
        protein: round1(spec.protein12oz * ratio),
        carbs: round1(spec.carbs12oz * ratio),
        fat: round1(spec.fat12oz * ratio),
      };
      const per100g = {
        calories: round1((perServing.calories / servingMl) * 100),
        protein: round1((perServing.protein / servingMl) * 100),
        carbs: round1((perServing.carbs / servingMl) * 100),
        fat: round1((perServing.fat / servingMl) * 100),
      };
      const ozLabel = Math.round((servingMl / 29.5735) * 10) / 10;
      return {
        ...stub,
        name: spec.canonicalName ?? toCleanTitleCase(stub.name),
        servingGrams: servingMl,
        servingSizeLabel:
          servingMl === 355
            ? '1 can (12 fl oz / 355mL)'
            : `1 container (${ozLabel} fl oz / ${servingMl}mL)`,
        perServing,
        per100g,
        missingNutrition: false,
      };
    }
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
  nutrientName?: string;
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

function countUsdaMacroFields(nutrients: UsdaSearchFoodNutrient[] | undefined): number {
  if (!Array.isArray(nutrients) || nutrients.length === 0) return 0;
  let hasEnergy = 0;
  let hasProt = 0;
  let hasCarbs = 0;
  let hasFat = 0;
  for (const n of nutrients) {
    if (!hasFiniteNonNeg(n.value)) continue;
    const id = Number(n.nutrientId);
    const num = String(n.nutrientNumber || '');
    if (id === 1008 || num === '208' || id === 2047 || id === 2048 || id === 1062 || num === '268') {
      hasEnergy = 1;
    } else if (id === 1003 || num === '203') {
      hasProt = 1;
    } else if (id === 1005 || num === '205') {
      hasCarbs = 1;
    } else if (id === 1004 || num === '204') {
      hasFat = 1;
    }
  }
  return hasEnergy * 2 + hasProt + hasCarbs + hasFat;
}

async function lookupUsdaBarcode(
  barcode: string,
  usdaApiKey: string,
  signal: AbortSignal
): Promise<{ product: BarcodeProduct | null; rateLimited: boolean }> {
  const variants = expandBarcodeVariants(barcode);
  const targetKeys = normalizeGtinSet(barcode);
  const apiKey = usdaApiKey.trim() || 'DEMO_KEY';

  const url = `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: variants.join(' '),
      dataType: ['Branded'],
      pageSize: 25,
    }),
    signal,
  });

  if (res.status === 429) {
    return { product: null, rateLimited: true };
  }
  if (res.status === 404 || res.status === 403 || !res.ok) {
    return { product: null, rateLimited: false };
  }

  const data = (await res.json()) as { foods?: UsdaSearchFoodItem[] };
  if (!Array.isArray(data.foods) || data.foods.length === 0) {
    return { product: null, rateLimited: false };
  }

  // Strictly match on normalized GTIN/UPC so text search never returns an unrelated product
  const exactMatches = data.foods.filter((item) => {
    const itemDigits = String(item.gtinUpc || '').replace(/\D/g, '');
    if (!itemDigits) return false;
    const stripped = itemDigits.replace(/^0+/, '');
    return Boolean(stripped && targetKeys.has(stripped));
  });

  if (exactMatches.length === 0) {
    return { product: null, rateLimited: false };
  }

  // Pick the submission with the most complete macros (Energy + P/C/F), then newest publishedDate
  exactMatches.sort((a, b) => {
    const aScore = countUsdaMacroFields(a.foodNutrients);
    const bScore = countUsdaMacroFields(b.foodNutrients);
    if (bScore !== aScore) return bScore - aScore;
    const aServ = toNum(a.servingSize) > 0 ? 1 : 0;
    const bServ = toNum(b.servingSize) > 0 ? 1 : 0;
    if (bServ !== aServ) return bServ - aServ;
    return String(b.publishedDate || '').localeCompare(String(a.publishedDate || ''));
  });

  const best = exactMatches[0];
  const nutrients = best.foodNutrients ?? [];

  let kcal100: number | null = null;
  let kj100: number | null = null;
  let prot100 = 0;
  let carbs100 = 0;
  let fat100 = 0;
  let fiber100 = 0;
  let hasAnyMacro = false;

  for (const n of nutrients) {
    if (!hasFiniteNonNeg(n.value)) continue;
    const id = Number(n.nutrientId);
    const num = String(n.nutrientNumber || '');
    const nName = String(n.nutrientName || '').toLowerCase();
    const unit = String(n.unitName || '').toUpperCase();
    const val = toNum(n.value);

    if (id === 1008 || num === '208' || id === 2047 || id === 2048 || nName === 'energy') {
      hasAnyMacro = true;
      if (unit === 'KJ') {
        kj100 = val;
      } else {
        kcal100 = val;
      }
    } else if (id === 1062 || num === '268') {
      hasAnyMacro = true;
      kj100 = val;
    } else if (id === 1003 || num === '203' || nName === 'protein') {
      hasAnyMacro = true;
      prot100 = val;
    } else if (id === 1005 || num === '205' || nName.startsWith('carbohydrate')) {
      hasAnyMacro = true;
      carbs100 = val;
    } else if (id === 1004 || num === '204' || nName.startsWith('total lipid')) {
      hasAnyMacro = true;
      fat100 = val;
    } else if (id === 1079 || num === '291' || nName.startsWith('fiber')) {
      fiber100 = val;
    }
  }

  let resolvedKcal100 = kcal100 !== null ? kcal100 : kj100 !== null ? kj100 / 4.184 : 0;
  if (kcal100 === null && kj100 === null && (prot100 > 0 || carbs100 > 0 || fat100 > 0)) {
    resolvedKcal100 = prot100 * 4 + carbs100 * 4 + fat100 * 9;
  }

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

  let per100g: BarcodeProduct['per100g'] = {
    calories: Math.round(resolvedKcal100),
    protein: round1(prot100),
    carbs: round1(carbs100),
    fat: round1(fat100),
    ...(fiber100 > 0 ? { fiber: round1(fiber100) } : {}),
  };

  let perServing: BarcodeProduct['perServing'];
  if (servingGrams !== null && servingGrams > 0) {
    const factor = servingGrams / 100;
    const servFiber = fiber100 > 0 ? snapUsdaServingMacro(fiber100 * factor, fiber100, factor) : 0;
    perServing = {
      calories: snapUsdaServingCalories(resolvedKcal100 * factor, resolvedKcal100, factor),
      protein: snapUsdaServingMacro(prot100 * factor, prot100, factor),
      carbs: snapUsdaServingMacro(carbs100 * factor, carbs100, factor),
      fat: snapUsdaServingMacro(fat100 * factor, fat100, factor),
      ...(servFiber > 0 ? { fiber: servFiber } : {}),
    };
    per100g = {
      calories: round1((perServing.calories / servingGrams) * 100),
      protein: round1((perServing.protein / servingGrams) * 100),
      carbs: round1((perServing.carbs / servingGrams) * 100),
      fat: round1((perServing.fat / servingGrams) * 100),
      ...(servFiber > 0 ? { fiber: round1((servFiber / servingGrams) * 100) } : {}),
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
    product: {
      barcode,
      name,
      brand,
      servingSizeLabel,
      servingGrams,
      per100g,
      perServing,
      dataSource: 'usda',
      missingNutrition: !hasAnyMacro,
    },
    rateLimited: false,
  };
}

function readOffEnergyKcal(
  nutr: Record<string, unknown>,
  suffix: '_serving' | '_100g',
  allowBareFallback: boolean
): { has: boolean; kcal: number } {
  const kcalKey = `energy-kcal${suffix}`;
  const kjKey = `energy-kj${suffix}`;
  const genericKey = `energy${suffix}`;
  const energyUnit = String(nutr['energy_unit'] || '').trim().toLowerCase();
  const energyKcalUnit = String(nutr['energy-kcal_unit'] || '').trim().toLowerCase();

  if (hasFiniteNonNeg(nutr[kcalKey])) {
    const raw = toNum(nutr[kcalKey]);
    return { has: true, kcal: energyKcalUnit === 'kj' ? raw / 4.184 : raw };
  }
  if (hasFiniteNonNeg(nutr[kjKey])) {
    return { has: true, kcal: toNum(nutr[kjKey]) / 4.184 };
  }
  if (hasFiniteNonNeg(nutr[genericKey])) {
    const raw = toNum(nutr[genericKey]);
    return { has: true, kcal: energyUnit === 'kcal' ? raw : raw / 4.184 };
  }

  if (allowBareFallback) {
    if (hasFiniteNonNeg(nutr['energy-kcal_value'])) {
      const raw = toNum(nutr['energy-kcal_value']);
      return { has: true, kcal: energyKcalUnit === 'kj' ? raw / 4.184 : raw };
    }
    if (hasFiniteNonNeg(nutr['energy-kcal'])) {
      return { has: true, kcal: toNum(nutr['energy-kcal']) };
    }
    if (hasFiniteNonNeg(nutr['energy-kj_value'])) {
      return { has: true, kcal: toNum(nutr['energy-kj_value']) / 4.184 };
    }
    if (hasFiniteNonNeg(nutr['energy-kj'])) {
      return { has: true, kcal: toNum(nutr['energy-kj']) / 4.184 };
    }
    if (hasFiniteNonNeg(nutr['energy_value'])) {
      const raw = toNum(nutr['energy_value']);
      return { has: true, kcal: energyUnit === 'kcal' ? raw : raw / 4.184 };
    }
    if (hasFiniteNonNeg(nutr['energy'])) {
      const raw = toNum(nutr['energy']);
      return { has: true, kcal: energyUnit === 'kcal' ? raw : raw / 4.184 };
    }
  }

  return { has: false, kcal: 0 };
}

function readOffMacroGrams(
  nutr: Record<string, unknown>,
  baseName: 'proteins' | 'carbohydrates' | 'fat' | 'fiber',
  suffix: '_serving' | '_100g',
  allowBareFallback: boolean
): { has: boolean; grams: number } {
  const suffixedKey = `${baseName}${suffix}`;
  if (hasFiniteNonNeg(nutr[suffixedKey])) {
    return { has: true, grams: toNum(nutr[suffixedKey]) };
  }
  if (allowBareFallback) {
    const valKey = `${baseName}_value`;
    if (hasFiniteNonNeg(nutr[valKey])) {
      return { has: true, grams: toNum(nutr[valKey]) };
    }
    if (hasFiniteNonNeg(nutr[baseName])) {
      return { has: true, grams: toNum(nutr[baseName]) };
    }
  }
  return { has: false, grams: 0 };
}

async function lookupOpenFoodFactsBarcode(
  barcode: string,
  signal: AbortSignal
): Promise<BarcodeProduct | null> {
  const variants = expandBarcodeVariants(barcode);
  const orderedCandidates = Array.from(
    new Set([
      barcode,
      ...variants.filter((v) => v.length === 12 || v.length === 13 || v.length === 8),
      ...variants,
    ])
  ).slice(0, 5);

  let bestStub: BarcodeProduct | null = null;

  for (const candidate of orderedCandidates) {
    const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(
      candidate
    )}.json?fields=product_name,product_name_en,generic_name,generic_name_en,brands,categories_tags,quantity,nutrition_data_per,serving_size,serving_quantity,product_quantity,product_quantity_unit,nutriments`;

    const res = await fetch(url, { signal });
    if (res.status === 404 || !res.ok) {
      continue;
    }

    const data = (await res.json()) as {
      status?: number;
      product?: {
        product_name?: string;
        product_name_en?: string;
        generic_name?: string;
        generic_name_en?: string;
        brands?: string;
        categories_tags?: string[];
        quantity?: string;
        nutrition_data_per?: string;
        serving_size?: string;
        serving_quantity?: number | string;
        product_quantity?: number | string;
        product_quantity_unit?: string;
        nutriments?: Record<string, unknown>;
      };
    };

    if (data.status !== 1 || !data.product) {
      continue;
    }

    const p = data.product;
    const nutr = p.nutriments ?? {};
    const dataPerServing = String(p.nutrition_data_per || '').toLowerCase() === 'serving';
    const catTags = Array.isArray(p.categories_tags) ? p.categories_tags.join(' ') : '';
    const isBeverageOrBeer =
      /\b(beers?|lagers?|ales?|stouts?|ciders?|seltzers?|alcoholic-beverages|beverages|sodas|waters|energy-drinks)\b/i.test(
        `${catTags} ${p.product_name || ''} ${p.generic_name || ''}`
      );

    const parsedServingQty = toNum(p.serving_quantity);
    const labelServingGrams = p.serving_size ? parseServingGramsFromLabel(p.serving_size) : null;
    const qtySingleGrams = p.quantity ? parseServingGramsFromLabel(p.quantity) : null;
    const parsedProdQty = toNum(p.product_quantity);
    let servingGrams: number | null =
      parsedServingQty > 0
        ? round1(parsedServingQty)
        : labelServingGrams !== null
          ? labelServingGrams
          : qtySingleGrams !== null && qtySingleGrams >= 150 && qtySingleGrams <= 1000
            ? qtySingleGrams
            : dataPerServing && parsedProdQty > 0 && parsedProdQty <= 1000
              ? round1(parsedProdQty)
              : isBeverageOrBeer
                ? 355
                : null;

    const e100 = readOffEnergyKcal(nutr, '_100g', !dataPerServing);
    const p100 = readOffMacroGrams(nutr, 'proteins', '_100g', !dataPerServing);
    const c100 = readOffMacroGrams(nutr, 'carbohydrates', '_100g', !dataPerServing);
    const f100 = readOffMacroGrams(nutr, 'fat', '_100g', !dataPerServing);
    const fib100 = readOffMacroGrams(nutr, 'fiber', '_100g', !dataPerServing);
    const abv = toNum(nutr['alcohol_100g'] ?? nutr['alcohol_value'] ?? nutr['alcohol']);
    const alcoholKcalPer100Ml = abv > 0 && abv <= 80 ? abv * 0.789 * 7 : 0;

    const hasAny100 = e100.has || p100.has || c100.has || f100.has || alcoholKcalPer100Ml > 0;

    const allowServBare = dataPerServing || !hasAny100;
    const eServ = readOffEnergyKcal(nutr, '_serving', allowServBare);
    const pServ = readOffMacroGrams(nutr, 'proteins', '_serving', allowServBare);
    const cServ = readOffMacroGrams(nutr, 'carbohydrates', '_serving', allowServBare);
    const fServ = readOffMacroGrams(nutr, 'fat', '_serving', allowServBare);
    const fibServ = readOffMacroGrams(nutr, 'fiber', '_serving', allowServBare);

    const hasAnyServ = eServ.has || pServ.has || cServ.has || fServ.has;
    const hasAnyNutrientField = hasAny100 || hasAnyServ;

    const factor = servingGrams && servingGrams > 0 ? servingGrams / 100 : null;

    let perServing: BarcodeProduct['perServing'] = null;
    if (hasAnyServ || factor !== null) {
      const servProt = pServ.has ? round1(pServ.grams) : factor !== null ? round1(p100.grams * factor) : 0;
      const servCarbs = cServ.has ? round1(cServ.grams) : factor !== null ? round1(c100.grams * factor) : 0;
      const servFat = fServ.has ? round1(fServ.grams) : factor !== null ? round1(f100.grams * factor) : 0;
      const servFiber = fibServ.has ? round1(fibServ.grams) : factor !== null ? round1(fib100.grams * factor) : 0;
      let servCal = eServ.has
        ? Math.round(eServ.kcal)
        : factor !== null && e100.has
          ? Math.round(e100.kcal * factor)
          : 0;
      if (
        !eServ.has &&
        !(factor !== null && e100.has) &&
        (servProt > 0 || servCarbs > 0 || servFat > 0 || alcoholKcalPer100Ml > 0)
      ) {
        const alcServKcal = factor !== null ? alcoholKcalPer100Ml * factor : alcoholKcalPer100Ml;
        servCal = Math.round(servProt * 4 + servCarbs * 4 + servFat * 9 + alcServKcal);
      }

      perServing = {
        calories: servCal,
        protein: servProt,
        carbs: servCarbs,
        fat: servFat,
        ...(servFiber > 0 ? { fiber: servFiber } : {}),
      };
    }

    const per100Prot = p100.has ? round1(p100.grams) : perServing && factor ? round1(perServing.protein / factor) : 0;
    const per100Carbs = c100.has ? round1(c100.grams) : perServing && factor ? round1(perServing.carbs / factor) : 0;
    const per100Fat = f100.has ? round1(f100.grams) : perServing && factor ? round1(perServing.fat / factor) : 0;
    const per100Fiber = fib100.has
      ? round1(fib100.grams)
      : perServing?.fiber && factor
        ? round1(perServing.fiber / factor)
        : 0;
    const per100Cal = e100.has
      ? round1(e100.kcal)
      : perServing && factor
        ? round1(perServing.calories / factor)
        : per100Prot > 0 || per100Carbs > 0 || per100Fat > 0
          ? round1(per100Prot * 4 + per100Carbs * 4 + per100Fat * 9)
          : 0;

    let per100g: BarcodeProduct['per100g'] = {
      calories: per100Cal,
      protein: per100Prot,
      carbs: per100Carbs,
      fat: per100Fat,
      ...(per100Fiber > 0 ? { fiber: per100Fiber } : {}),
    };

    if (perServing && servingGrams && servingGrams > 0) {
      const servFib = perServing.fiber ?? 0;
      per100g = {
        calories: round1((perServing.calories / servingGrams) * 100),
        protein: round1((perServing.protein / servingGrams) * 100),
        carbs: round1((perServing.carbs / servingGrams) * 100),
        fat: round1((perServing.fat / servingGrams) * 100),
        ...(servFib > 0 ? { fiber: round1((servFib / servingGrams) * 100) } : {}),
      };
    } else if (!perServing) {
      perServing = {
        calories: Math.round(per100g.calories),
        protein: round1(per100g.protein),
        carbs: round1(per100g.carbs),
        fat: round1(per100g.fat),
        ...(per100g.fiber ? { fiber: round1(per100g.fiber) } : {}),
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

    const missingNutrition = !hasAnyNutrientField || (allZero && !e100.has && !eServ.has);

    const rawName = (
      p.product_name_en ||
      p.product_name ||
      p.generic_name_en ||
      p.generic_name ||
      ''
    ).trim();
    const name = rawName || `Packaged Food (${barcode})`;
    const brand = (p.brands || '').trim() || undefined;
    const servingSizeLabel =
      (p.serving_size || '').trim() ||
      (isBeverageOrBeer && servingGrams === 355
        ? '1 can (12 fl oz / 355mL)'
        : servingGrams
          ? `${servingGrams} ${isBeverageOrBeer ? 'mL' : 'g'}`
          : '1 serving');

    let built: BarcodeProduct = {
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

    if (built.missingNutrition || (!p.serving_size && built.servingGrams === 100)) {
      const hydrated = hydrateKnownBeverageStub(built);
      if (hydrated) {
        built = hydrated;
      }
    }

    if (!built.missingNutrition) {
      return built;
    }
    if (!bestStub || (rawName && bestStub.name.startsWith('Packaged Food ('))) {
      bestStub = built;
    }
  }

  return bestStub;
}

function extractFirstJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function lookupBarcodeWithGeminiSearch(
  barcode: string,
  apiKey: string,
  partialHint: BarcodeProduct | null
): Promise<BarcodeProduct | null> {
  const key = apiKey.trim();
  if (!key) return null;

  const variants = expandBarcodeVariants(barcode)
    .filter((v) => v.length === 12 || v.length === 13 || v.length === 8)
    .slice(0, 3);
  const hintText =
    partialHint && !partialHint.name.startsWith('Packaged Food (')
      ? `\nKnown product/brand hint for this barcode: "${
          partialHint.brand ? `${partialHint.brand} ` : ''
        }${partialHint.name}".`
      : '';

  const prompt = `Look up retail food or beverage barcode UPC/EAN "${barcode}" (variants: ${variants.join(
    ', '
  )}) using Google Search and return its nutrition facts per 1 single container/serving.${hintText}

Rules:
- Set "found": true if search results identify this barcode (or exact hinted product). Never invent an unrelated product.
- For packaged foods, return values matching the 1-serving Nutrition Facts panel.
- For beer, hard seltzer, wine, cider, or spirits (which often omit FDA Nutrition Facts panels), look up official brewer/manufacturer specs per 1 single can/bottle/glass (e.g. 12 fl oz / 355mL can or 16 fl oz / 473mL tallboy); if only ABV% and style are published, calculate accurate brewer calories, carbs, and protein for that exact beverage style, ABV, and container size.
- Include the gram or mL weight in servingSizeLabel when available (e.g. "1 can (355mL)" or "1 bar (60g)") and numeric servingGrams (e.g. 355 or 60, or null if unknown).
- Respond with ONLY a single raw JSON object (no markdown, no explanation):
{"found":true,"name":"Product Name","brand":"Brand Name","servingSizeLabel":"1 can (355mL)","servingGrams":355,"calories":143,"protein":1.1,"carbs":13.6,"fat":0,"fiber":0}`;

  for (let i = 0; i < GEMINI_SEARCH_MODELS.length; i++) {
    const modelName = GEMINI_SEARCH_MODELS[i];
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 14000);
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          tools: [{ google_search: {} }],
          generationConfig: {
            temperature: 0.1,
          },
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const detail = await readGeminiErrorDetail(res);
        if (isInvalidGeminiApiKey(res.status, detail)) {
          return null;
        }
        continue;
      }

      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const parts = data.candidates?.[0]?.content?.parts ?? [];
      const combinedText = parts
        .map((pt) => pt.text || '')
        .filter(Boolean)
        .join('\n');
      if (!combinedText) continue;

      const parsed = extractFirstJsonObject(combinedText);
      if (!parsed) continue;
      if (parsed.found !== true) {
        continue;
      }

      const prodName = String(parsed.name || '').trim();
      if (!prodName) return null;

      const brand = String(parsed.brand || '').trim() || partialHint?.brand;
      const rawServingLabel = String(parsed.servingSizeLabel || '').trim() || '1 serving';
      const parsedGramsFromNum = toNum(parsed.servingGrams);
      const parsedGramsFromLabel = parseServingGramsFromLabel(rawServingLabel);
      const servingGrams =
        parsedGramsFromNum > 0
          ? round1(parsedGramsFromNum)
          : parsedGramsFromLabel !== null
            ? parsedGramsFromLabel
            : null;

      const finalServingLabel =
        servingGrams && !/\b\d+(?:\.\d+)?\s*(?:g|ml)\b/i.test(rawServingLabel)
          ? `${rawServingLabel} (${servingGrams}g)`
          : rawServingLabel;

      const servFiber = round1(toNum(parsed.fiber));
      const perServing = {
        calories: Math.max(0, Math.round(toNum(parsed.calories))),
        protein: round1(toNum(parsed.protein)),
        carbs: round1(toNum(parsed.carbs)),
        fat: round1(toNum(parsed.fat)),
        ...(servFiber > 0 ? { fiber: servFiber } : {}),
      };

      const per100g =
        servingGrams && servingGrams > 0
          ? {
              calories: round1((perServing.calories / servingGrams) * 100),
              protein: round1((perServing.protein / servingGrams) * 100),
              carbs: round1((perServing.carbs / servingGrams) * 100),
              fat: round1((perServing.fat / servingGrams) * 100),
              ...(servFiber > 0 ? { fiber: round1((servFiber / servingGrams) * 100) } : {}),
            }
          : { ...perServing };

      return {
        barcode,
        name: prodName,
        brand,
        servingSizeLabel: finalServingLabel,
        servingGrams: servingGrams ?? 100,
        per100g,
        perServing,
        dataSource: 'ai_web',
        missingNutrition: false,
      };
    } catch {
      // Try next search-capable Gemini model
    } finally {
      window.clearTimeout(timeout);
    }
  }

  return null;
}

/**
 * Look up a food barcode (UPC / EAN):
 * 1. User-saved custom barcodes (instant, offline, matches across UPC-A / EAN-13 / UPC-E variants)
 * 2. Local API lookup cache (instant, offline, saves USDA & AI quota on repeat foods)
 * 3. Parallel USDA FoodData Central Branded Foods + World Open Food Facts v2 lookup
 * 4. Grounded Gemini Google Search fallback (when geminiApiKey is configured) for US store brands & new items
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

  // 2. Check cached USDA / Open Food Facts / Web AI lookups
  const apiCache = loadBarcodeApiCache();
  for (const v of variants) {
    if (apiCache[v] && !apiCache[v].missingNutrition) {
      return { ...apiCache[v], barcode };
    }
  }

  const settings = loadSettings();
  const usdaApiKey = settings.usdaApiKey ?? '';
  const geminiApiKey = settings.geminiApiKey ?? '';

  // 3. Query USDA Branded Foods and Open Food Facts in parallel with independent timeouts
  const usdaController = new AbortController();
  const offController = new AbortController();
  const usdaTimer = window.setTimeout(() => usdaController.abort(), 7500);
  const offTimer = window.setTimeout(() => offController.abort(), 8500);

  let usdaMatch: BarcodeProduct | null = null;
  let usdaRateLimited = false;
  let offMatch: BarcodeProduct | null = null;

  try {
    const [usdaRes, offRes] = await Promise.allSettled([
      lookupUsdaBarcode(barcode, usdaApiKey, usdaController.signal),
      lookupOpenFoodFactsBarcode(barcode, offController.signal),
    ]);

    if (usdaRes.status === 'fulfilled') {
      usdaMatch = usdaRes.value.product;
      usdaRateLimited = usdaRes.value.rateLimited;
    }
    if (offRes.status === 'fulfilled') {
      offMatch = offRes.value;
    }
  } finally {
    window.clearTimeout(usdaTimer);
    window.clearTimeout(offTimer);
  }

  if (usdaMatch && !usdaMatch.missingNutrition) {
    saveBarcodeApiCacheEntry(usdaMatch);
    return usdaMatch;
  }

  if (offMatch && !offMatch.missingNutrition) {
    saveBarcodeApiCacheEntry(offMatch);
    return offMatch;
  }

  const partialStub = usdaMatch ?? offMatch;

  // 4. Automatic grounded Google Search fallback via Gemini when USDA/OFF missed or returned an empty stub
  if (geminiApiKey.trim()) {
    const aiMatch = await lookupBarcodeWithGeminiSearch(barcode, geminiApiKey, partialStub);
    if (aiMatch && !aiMatch.missingNutrition) {
      saveBarcodeApiCacheEntry(aiMatch);
      return aiMatch;
    }
  }

  if (partialStub) {
    return usdaRateLimited ? { ...partialStub, usdaRateLimited: true } : partialStub;
  }

  if (usdaRateLimited) {
    return {
      barcode,
      name: '',
      servingSizeLabel: '1 serving (100g)',
      servingGrams: 100,
      per100g: { calories: 0, protein: 0, carbs: 0, fat: 0 },
      perServing: { calories: 0, protein: 0, carbs: 0, fat: 0 },
      missingNutrition: true,
      usdaRateLimited: true,
    };
  }

  return null;
}

export function buildCustomBarcodeProduct(params: {
  barcode: string;
  name: string;
  servingLabel: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
}): BarcodeProduct {
  const cleanServing = params.servingLabel.trim() || '1 serving';
  const servingGrams = parseServingGramsFromLabel(cleanServing);
  const cleanFiber = round1(Math.max(0, params.fiber ?? 0));

  const perServing = {
    calories: Math.max(0, Math.round(params.calories)),
    protein: round1(Math.max(0, params.protein)),
    carbs: round1(Math.max(0, params.carbs)),
    fat: round1(Math.max(0, params.fat)),
    ...(cleanFiber > 0 ? { fiber: cleanFiber } : {}),
  };

  const per100g =
    servingGrams && servingGrams > 0
      ? {
          calories: round1((perServing.calories / servingGrams) * 100),
          protein: round1((perServing.protein / servingGrams) * 100),
          carbs: round1((perServing.carbs / servingGrams) * 100),
          fat: round1((perServing.fat / servingGrams) * 100),
          ...(cleanFiber > 0 ? { fiber: round1((cleanFiber / servingGrams) * 100) } : {}),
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
    fiber: {
      type: 'NUMBER',
      description: 'Total estimated dietary fiber in grams',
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
  required: ['name', 'calories', 'protein', 'carbs', 'fat', 'fiber', 'servingLabel', 'confidence', 'notes'],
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
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`;

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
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
        const detail = await readGeminiErrorDetail(res);
        const isInvalidKey = isInvalidGeminiApiKey(res.status, detail);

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
      const estFiber = round1(toNum(parsed.fiber));
      return {
        name: String(parsed.name || 'Estimated Meal').trim(),
        calories: Math.round(toNum(parsed.calories)),
        protein: round1(toNum(parsed.protein)),
        carbs: round1(toNum(parsed.carbs)),
        fat: round1(toNum(parsed.fat)),
        ...(estFiber > 0 ? { fiber: estFiber } : {}),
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

export async function extractBarcodeDigitsFromPhoto(
  apiKey: string,
  file: File
): Promise<string | null> {
  const key = apiKey.trim();
  if (!key) return null;

  const compressed = await compressFoodImage(file);
  for (let i = 0; i < GEMINI_MODELS.length; i++) {
    const modelName = GEMINI_MODELS[i];
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: 'Read the numeric UPC or EAN retail barcode digits printed on this food package (usually 8, 12, or 13 digits printed directly below or beside the barcode bars, including any small leading and trailing digits). Return empty string if no barcode digits are visible.',
                },
                {
                  inline_data: {
                    mime_type: compressed.mimeType,
                    data: compressed.base64,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            responseSchema: {
              type: 'OBJECT',
              properties: {
                barcode: { type: 'STRING' },
              },
              required: ['barcode'],
            },
          },
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const detail = await readGeminiErrorDetail(res);
        if (isInvalidGeminiApiKey(res.status, detail)) {
          return null;
        }
        continue;
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) continue;
      const parsed = JSON.parse(rawText) as { barcode?: string };
      const digits = String(parsed.barcode || '').replace(/\D/g, '');
      if (digits.length >= 6 && digits.length <= 14) {
        return digits;
      }
      return null;
    } catch {
      // Try fallback model
    } finally {
      window.clearTimeout(timeout);
    }
  }

  return null;
}

export interface ExtractedNutritionLabel {
  name: string;
  servingSizeLabel: string;
  servingGrams: number | null;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
}

export async function extractNutritionLabelFromPhoto(
  apiKey: string,
  file: File,
  nameHint?: string
): Promise<ExtractedNutritionLabel> {
  const key = apiKey.trim();
  if (!key) {
    throw new Error('Add a free Gemini API key in Settings to scan Nutrition Facts labels.');
  }

  const compressed = await compressFoodImage(file);
  const hintClause = nameHint?.trim()
    ? ` Known product name hint: "${nameHint.trim()}".`
    : '';

  let lastErr: Error | null = null;
  for (let i = 0; i < GEMINI_MODELS.length; i++) {
    const modelName = GEMINI_MODELS[i];
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20000);
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `Read the 1-serving Nutrition Facts panel OR front-of-package beverage/alcohol label from this photo.${hintClause} If a Nutrition Facts panel is visible, extract exact 1-serving Calories, Total Carbohydrate (g), Total Fat (g), Protein (g), household serving label, and gram/mL weight. If this is a beer, hard seltzer, wine, or beverage can/bottle without a Nutrition Facts panel, identify the brand/style, container volume (e.g. 12 fl oz = 355 mL or 16 fl oz = 473 mL), and ABV%, and return accurate brewer/USDA 1-container nutrition values.`,
                },
                {
                  inline_data: {
                    mime_type: compressed.mimeType,
                    data: compressed.base64,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
            responseSchema: {
              type: 'OBJECT',
              properties: {
                name: { type: 'STRING' },
                servingSizeLabel: { type: 'STRING' },
                servingGrams: { type: 'NUMBER' },
                calories: { type: 'NUMBER' },
                protein: { type: 'NUMBER' },
                carbs: { type: 'NUMBER' },
                fat: { type: 'NUMBER' },
                fiber: { type: 'NUMBER' },
              },
              required: [
                'name',
                'servingSizeLabel',
                'servingGrams',
                'calories',
                'protein',
                'carbs',
                'fat',
              ],
            },
          },
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const detail = await readGeminiErrorDetail(res);
        lastErr = new Error(detail);
        if (isInvalidGeminiApiKey(res.status, detail)) {
          throw lastErr;
        }
        continue;
      }

      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) continue;
      const parsed = JSON.parse(rawText) as Partial<ExtractedNutritionLabel>;
      const rawLabel = String(parsed.servingSizeLabel || '1 serving').trim();
      const gramsNum = toNum(parsed.servingGrams);
      const gramsFromText = parseServingGramsFromLabel(rawLabel);
      const servingGrams =
        gramsNum > 0 ? round1(gramsNum) : gramsFromText !== null ? gramsFromText : null;

      const labelFiber = round1(toNum(parsed.fiber));
      return {
        name: String(parsed.name || nameHint || '').trim(),
        servingSizeLabel: rawLabel,
        servingGrams,
        calories: Math.max(0, Math.round(toNum(parsed.calories))),
        protein: round1(toNum(parsed.protein)),
        carbs: round1(toNum(parsed.carbs)),
        fat: round1(toNum(parsed.fat)),
        ...(labelFiber > 0 ? { fiber: labelFiber } : {}),
      };
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error('Could not read Nutrition Facts label.');
    } finally {
      window.clearTimeout(timeout);
    }
  }

  throw lastErr ?? new Error('Could not read Nutrition Facts label from photo.');
}

function readUsdaFoodNutrientsMap(nutrients: UsdaSearchFoodNutrient[] | undefined): {
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
} {
  let kcal = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  let fiber = 0;
  if (!Array.isArray(nutrients)) return { kcal, protein, carbs, fat, fiber };

  for (const n of nutrients) {
    if (!hasFiniteNonNeg(n.value)) continue;
    const val = Number(n.value);
    const id = Number(n.nutrientId);
    const num = String(n.nutrientNumber || '');
    const unit = String(n.unitName || '').toUpperCase();

    if ((id === 1008 || num === '208' || id === 2047 || id === 2048) && unit !== 'KJ') {
      if (kcal === 0) kcal = val;
    } else if ((id === 1062 || num === '268') && kcal === 0) {
      kcal = val / 4.184;
    } else if (id === 1003 || num === '203') {
      protein = val;
    } else if (id === 1005 || num === '205') {
      carbs = val;
    } else if (id === 1004 || num === '204') {
      fat = val;
    } else if (id === 1079 || num === '291') {
      fiber = val;
    }
  }

  return { kcal, protein, carbs, fat, fiber };
}

/**
 * Searches USDA FoodData Central (Foundation, SR Legacy, Survey/FNDDS, Branded) and Open Food Facts
 * by free-text food name (no barcode or Gemini API key required).
 */
export async function searchFoodDatabase(query: string): Promise<BarcodeProduct[]> {
  const cleanQuery = query.trim();
  if (cleanQuery.length < 2) return [];

  const usdaKey = (loadSettings().usdaApiKey || '').trim() || 'DEMO_KEY';
  const results: BarcodeProduct[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (prod: BarcodeProduct) => {
    const k = `${(prod.brand || '').toLowerCase()}|${prod.name.toLowerCase()}`;
    if (seenKeys.has(k)) return;
    seenKeys.add(k);
    results.push(prod);
  };

  // 1. USDA FoodData Central text search (generic whole foods + branded US foods)
  try {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 9000);
    try {
      const url = `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${encodeURIComponent(
        usdaKey
      )}&query=${encodeURIComponent(cleanQuery)}&pageSize=12&dataType=${encodeURIComponent(
        'Foundation,SR Legacy,Survey (FNDDS),Branded'
      )}`;
      const res = await fetch(url, { signal: controller.signal });
      if (res.ok) {
        const data = (await res.json()) as { foods?: UsdaSearchFoodItem[] };
        const foods = Array.isArray(data.foods) ? data.foods : [];
        for (const item of foods) {
          if (!item.description || countUsdaMacroFields(item.foodNutrients) === 0) continue;
          const nutr = readUsdaFoodNutrientsMap(item.foodNutrients);
          if (nutr.kcal === 0 && nutr.protein === 0 && nutr.carbs === 0 && nutr.fat === 0) continue;

          const { name, brand } = formatUsdaProductName(
            item.description,
            item.brandName || item.brandOwner
          );
          const rawServing = toNum(item.servingSize);
          const servingGrams = rawServing > 0 ? round1(rawServing) : 100;
          const factor = servingGrams / 100;
          const per100g = {
            calories: round1(nutr.kcal),
            protein: round1(nutr.protein),
            carbs: round1(nutr.carbs),
            fat: round1(nutr.fat),
            ...(nutr.fiber > 0 ? { fiber: round1(nutr.fiber) } : {}),
          };
          const servFiber =
            nutr.fiber > 0 ? snapUsdaServingMacro(nutr.fiber * factor, nutr.fiber, factor) : 0;
          const perServing = {
            calories: snapUsdaServingCalories(nutr.kcal * factor, nutr.kcal, factor),
            protein: snapUsdaServingMacro(nutr.protein * factor, nutr.protein, factor),
            carbs: snapUsdaServingMacro(nutr.carbs * factor, nutr.carbs, factor),
            fat: snapUsdaServingMacro(nutr.fat * factor, nutr.fat, factor),
            ...(servFiber > 0 ? { fiber: servFiber } : {}),
          };

          const servingSizeLabel = formatUsdaServingLabel(
            item.householdServingFullText,
            servingGrams,
            item.servingSizeUnit
          );

          pushUnique({
            barcode: item.gtinUpc?.replace(/\D/g, '') || `usda-${item.fdcId}`,
            name,
            brand,
            servingSizeLabel,
            servingGrams,
            per100g,
            perServing,
            dataSource: 'usda',
            missingNutrition: false,
          });
        }
      }
    } finally {
      window.clearTimeout(timeout);
    }
  } catch {
    // Continue to Open Food Facts fallback
  }

  // 2. Open Food Facts search fallback if USDA returned < 5 matches or was rate-limited
  if (results.length < 5) {
    try {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 8000);
      try {
        const offUrl = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(
          cleanQuery
        )}&search_simple=1&action=process&json=1&page_size=8&fields=code,product_name,product_name_en,brands,serving_size,serving_quantity,nutriments`;
        const res = await fetch(offUrl, { signal: controller.signal });
        if (res.ok) {
          const data = (await res.json()) as {
            products?: Array<{
              code?: string;
              product_name?: string;
              product_name_en?: string;
              brands?: string;
              serving_size?: string;
              serving_quantity?: number | string;
              nutriments?: Record<string, unknown>;
            }>;
          };
          for (const p of data.products ?? []) {
            const rawName = (p.product_name_en || p.product_name || '').trim();
            if (!rawName || !p.nutriments) continue;
            const kcal100 = toNum(p.nutriments['energy-kcal_100g'] ?? p.nutriments['energy-kcal']);
            const pro100 = toNum(p.nutriments['proteins_100g'] ?? p.nutriments['proteins']);
            const carb100 = toNum(
              p.nutriments['carbohydrates_100g'] ?? p.nutriments['carbohydrates']
            );
            const fat100 = toNum(p.nutriments['fat_100g'] ?? p.nutriments['fat']);
            const fiber100 = toNum(p.nutriments['fiber_100g'] ?? p.nutriments['fiber']);
            if (kcal100 === 0 && pro100 === 0 && carb100 === 0 && fat100 === 0) continue;

            const parsedServ = toNum(p.serving_quantity);
            const labelGrams = p.serving_size ? parseServingGramsFromLabel(p.serving_size) : null;
            const servingGrams = parsedServ > 0 ? round1(parsedServ) : (labelGrams ?? 100);
            const factor = servingGrams / 100;

            pushUnique({
              barcode: (p.code || '').replace(/\D/g, '') || `off-${results.length + 1}`,
              name: rawName,
              brand: (p.brands || '').trim() || undefined,
              servingSizeLabel: (p.serving_size || '').trim() || `${servingGrams} g`,
              servingGrams,
              per100g: {
                calories: round1(kcal100),
                protein: round1(pro100),
                carbs: round1(carb100),
                fat: round1(fat100),
                ...(fiber100 > 0 ? { fiber: round1(fiber100) } : {}),
              },
              perServing: {
                calories: Math.round(kcal100 * factor),
                protein: round1(pro100 * factor),
                carbs: round1(carb100 * factor),
                fat: round1(fat100 * factor),
                ...(fiber100 > 0 ? { fiber: round1(fiber100 * factor) } : {}),
              },
              dataSource: 'openfoodfacts',
              missingNutrition: false,
            });
          }
        }
      } finally {
        window.clearTimeout(timeout);
      }
    } catch {
      // Ignore OFF search error
    }
  }

  return results.slice(0, 12);
}
