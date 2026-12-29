import type { AiNutritionEstimate, BarcodeProduct } from '../types';
import { loadCustomBarcodes } from '../utils/storage';

const GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-helium',
] as const;

function toNum(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Look up a food barcode (UPC / EAN) checking user-saved custom barcodes first,
 * then falling back to the free Open Food Facts v2 API.
 * Returns `null` when the barcode is not found so the user can enter and save custom macros.
 */
export async function lookupBarcode(rawBarcode: string): Promise<BarcodeProduct | null> {
  const barcode = rawBarcode.replace(/\D/g, '');
  if (barcode.length < 6) {
    throw new Error('Please enter or scan a valid barcode (at least 6 digits).');
  }

  // 1. Check user-saved custom barcode memory first (instant & offline-capable)
  const customSaved = loadCustomBarcodes()[barcode];
  if (customSaved) {
    return customSaved;
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12000);

  try {
    const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(
      barcode
    )}.json?fields=product_name,brands,serving_size,serving_quantity,nutriments`;

    const res = await fetch(url, { signal: controller.signal });
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      throw new Error(`Food database returned HTTP ${res.status}.`);
    }

    const data = (await res.json()) as {
      status?: number;
      product?: {
        product_name?: string;
        brands?: string;
        serving_size?: string;
        serving_quantity?: number | string;
        nutriments?: Record<string, unknown>;
      };
    };

    if (data.status !== 1 || !data.product) {
      return null;
    }

    const p = data.product;
    const nutr = p.nutriments ?? {};

    const hasAnyNutrientField =
      nutr['energy-kcal_100g'] !== undefined ||
      nutr['energy-kj_100g'] !== undefined ||
      nutr['energy-kcal'] !== undefined ||
      nutr['energy-kcal_serving'] !== undefined ||
      nutr['proteins_100g'] !== undefined ||
      nutr['proteins_serving'] !== undefined ||
      nutr['carbohydrates_100g'] !== undefined ||
      nutr['carbohydrates_serving'] !== undefined ||
      nutr['fat_100g'] !== undefined ||
      nutr['fat_serving'] !== undefined;

    const kcal100 =
      toNum(nutr['energy-kcal_100g']) ||
      (toNum(nutr['energy-kj_100g']) > 0 ? toNum(nutr['energy-kj_100g']) / 4.184 : 0) ||
      toNum(nutr['energy-kcal']);

    const per100g = {
      calories: Math.round(kcal100),
      protein: round1(toNum(nutr['proteins_100g'])),
      carbs: round1(toNum(nutr['carbohydrates_100g'])),
      fat: round1(toNum(nutr['fat_100g'])),
    };

    const parsedServingG = toNum(p.serving_quantity);
    const servingGrams = parsedServingG > 0 ? round1(parsedServingG) : null;

    const kcalServing = toNum(nutr['energy-kcal_serving']);
    const protServing = toNum(nutr['proteins_serving']);
    const carbsServing = toNum(nutr['carbohydrates_serving']);
    const fatServing = toNum(nutr['fat_serving']);

    let perServing: BarcodeProduct['perServing'] = null;
    if (kcalServing > 0 || protServing > 0 || carbsServing > 0 || fatServing > 0) {
      perServing = {
        calories: Math.round(kcalServing),
        protein: round1(protServing),
        carbs: round1(carbsServing),
        fat: round1(fatServing),
      };
    } else if (servingGrams !== null) {
      const factor = servingGrams / 100;
      perServing = {
        calories: Math.round(per100g.calories * factor),
        protein: round1(per100g.protein * factor),
        carbs: round1(per100g.carbs * factor),
        fat: round1(per100g.fat * factor),
      };
    }

    const allZero =
      per100g.calories === 0 &&
      per100g.protein === 0 &&
      per100g.carbs === 0 &&
      per100g.fat === 0 &&
      (!perServing ||
        (perServing.calories === 0 &&
          perServing.protein === 0 &&
          perServing.carbs === 0 &&
          perServing.fat === 0));

    const missingNutrition = !hasAnyNutrientField || (allZero && nutr['energy-kcal_100g'] === undefined && nutr['energy-kcal_serving'] === undefined);

    const name = (p.product_name || '').trim() || `Packaged Food (${barcode})`;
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
      missingNutrition,
    };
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
  const gramMatch = cleanServing.match(/(\d+(?:\.\d+)?)\s*g\b/i);
  const parsedGrams = gramMatch ? Number(gramMatch[1]) : 0;
  const servingGrams = parsedGrams > 0 ? round1(parsedGrams) : null;

  const perServing = {
    calories: Math.max(0, Math.round(params.calories)),
    protein: round1(Math.max(0, params.protein)),
    carbs: round1(Math.max(0, params.carbs)),
    fat: round1(Math.max(0, params.fat)),
  };

  const per100g =
    servingGrams && servingGrams > 0
      ? {
          calories: Math.round((perServing.calories / servingGrams) * 100),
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
