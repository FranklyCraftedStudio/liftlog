import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  calculateStepCalories,
  estimateActivityCalories,
  inferMuscleGroup,
} from '../src/config.ts';
import {
  buildCustomBarcodeProduct,
  expandBarcodeVariants,
  hasValidGtinCheckDigit,
  hydrateKnownBeverageStub,
  isValidRetailBarcode,
  parseServingGramsFromLabel,
} from '../src/services/nutrition.ts';
import {
  buildWeekStripDates,
  round1,
  shiftIsoDate,
  toLocalISO,
} from '../src/utils/date.ts';
import {
  buildExercisePrRecords,
  buildLatestExerciseTargets,
  buildPayloadsFromCompletedSets,
  calculatePlatesPerSide,
  computeProgressiveOverloadNudge,
  estimateOneRepMax,
  evaluateExercisePr,
  getExerciseHistorySessions,
  kgToLb,
  lbToKg,
} from '../src/utils/pr.ts';
import { computeStreak } from '../src/utils/streak.ts';
import { calculateAdaptiveTdee, computeStarterTargets } from '../src/utils/tdee.ts';
import type { DailyNutritionStat, QueueItem, SessionLogEntry, WeightLogEntry } from '../src/types.ts';

describe('Barcode validation, UPC-E expansion & serving gram parsing', () => {
  it('validates Modulo-10 GTIN check digits accurately', () => {
    assert.equal(hasValidGtinCheckDigit('036000291452'), true); // 12-digit UPC-A
    assert.equal(hasValidGtinCheckDigit('036000291453'), false);
    assert.equal(hasValidGtinCheckDigit('4006381333931'), true); // 13-digit EAN-13
    assert.equal(hasValidGtinCheckDigit('12345'), false);
  });

  it('expands valid 8-digit UPC-E barcodes into 12-digit UPC-A variants', () => {
    const variants = expandBarcodeVariants('04252614');
    assert.equal(isValidRetailBarcode('04252614'), true);
    assert.ok(variants.includes('042100005264'));
    assert.ok(variants.includes('0042100005264'));
  });

  it('parses gram, mL, oz, and fl oz serving weights from labels', () => {
    assert.equal(parseServingGramsFromLabel('1 bar (60g)'), 60);
    assert.equal(parseServingGramsFromLabel('2 slices (45 g)'), 45);
    assert.equal(parseServingGramsFromLabel('11.5 fl oz (340 mL)'), 340);
    assert.equal(parseServingGramsFromLabel('2 oz'), 56.7);
    assert.equal(parseServingGramsFromLabel('1 scoop'), null);
  });

  it('builds custom barcode products with accurate per-100g normalization', () => {
    const prod = buildCustomBarcodeProduct({
      barcode: '856312002696',
      name: 'Fairlife Core Power 42g',
      servingLabel: '1 bottle (414mL)',
      calories: 230,
      protein: 42,
      carbs: 8,
      fat: 3.5,
    });
    assert.equal(prod.servingGrams, 414);
    assert.equal(prod.perServing?.protein, 42);
    assert.equal(prod.per100g.protein, 10.1);
  });

  it('hydrates TTB beer/seltzer stubs and parses multi-pack oz strings cleanly', () => {
    assert.equal(parseServingGramsFromLabel('24 12 fl oz cans'), 354.9);
    assert.equal(parseServingGramsFromLabel('12/12oz'), 354.9);

    const budLight = hydrateKnownBeverageStub({
      barcode: '018200530470',
      name: 'bud light',
      servingSizeLabel: '1 can (12 fl oz / 355mL)',
      servingGrams: 355,
      per100g: { calories: 0, protein: 0, carbs: 0, fat: 0 },
      perServing: { calories: 0, protein: 0, carbs: 0, fat: 0 },
      missingNutrition: true,
    });
    assert.ok(budLight);
    assert.equal(budLight.missingNutrition, false);
    assert.equal(budLight.name, 'Bud Light');
    assert.equal(budLight.perServing?.calories, 110);
    assert.equal(budLight.perServing?.carbs, 6.6);
  });
});

describe('PR detection, 1RM estimation, Plate Calculator & Multi-Set Volume', () => {
  it('computes Epley 1RM and detects Weight, Rep, and 1RM PRs', () => {
    assert.equal(estimateOneRepMax(200, 1), 200);
    assert.equal(estimateOneRepMax(200, 5), 233.3);

    const history: SessionLogEntry[] = [
      {
        localId: '1',
        loggedAt: '2026-12-28T15:00:00.000Z',
        status: 'synced',
        payload: {
          queueId: '',
          date: '2026-12-28',
          muscleGroup: 'Chest',
          exercise: 'Bench Press',
          sets: 3,
          reps: 5,
          weight: 200,
          rir: '1',
          notes: '',
        },
      },
    ];

    const records = buildExercisePrRecords(history);
    const benchRec = records.get('bench press');
    assert.ok(benchRec);

    // Same weight, more reps -> Rep PR + 1RM PR!
    const repPr = evaluateExercisePr(benchRec, 200, 8);
    assert.equal(repPr.isWeightPr, false);
    assert.equal(repPr.isRepPr, true);
    assert.equal(repPr.repDelta, 3);
    assert.equal(repPr.is1RmPr, true);

    // Heavier weight -> Weight PR!
    const wtPr = evaluateExercisePr(benchRec, 205, 3);
    assert.equal(wtPr.isWeightPr, true);
    assert.equal(wtPr.weightDelta, 5);
  });

  it('preserves exact volume on drop/pyramid sets and excludes warmup sets from working sets', () => {
    const queueItem: QueueItem = {
      id: 'Q-1',
      date: '2026-12-31',
      muscleGroup: 'Chest',
      exercise: 'Dumbbell Chest Press',
      sets: 3,
      reps: 8,
      weight: 200,
    };

    const payloads = buildPayloadsFromCompletedSets({
      item: queueItem,
      allSets: [
        { weight: 95, reps: 10, isWarmup: true },
        { weight: 200, reps: 6 },
        { weight: 160, reps: 10 },
        { weight: 140, reps: 12 },
      ],
      rir: '1',
      notes: 'Drop set',
      unit: 'lb',
      dateOverride: '2026-12-31',
    });

    // 3 distinct working weights -> 3 exact payloads, zero volume inflation!
    assert.equal(payloads.length, 3);
    const totalVolume = payloads.reduce((s, p) => s + p.sets * p.reps * p.weight, 0);
    assert.equal(totalVolume, 200 * 6 + 160 * 10 + 140 * 12); // Exact 4,480 lb!
    assert.ok(payloads[0].notes.includes('Warmup: 95lb×10'));
    assert.equal(payloads[2].queueId, 'Q-1');
  });

  it('calculates Olympic plate breakdowns accurately in lb and kg', () => {
    const lbLoad = calculatePlatesPerSide(225, 45, 'lb');
    assert.equal(lbLoad.achievedWeight, 225);
    assert.deepEqual(lbLoad.platesPerSide, [{ plate: 45, count: 2 }]);
    assert.equal(lbLoad.remainderTotal, 0);

    const oddLoad = calculatePlatesPerSide(188, 45, 'lb');
    assert.equal(oddLoad.achievedWeight, 185);
    assert.equal(oddLoad.remainderTotal, 3);
    assert.equal(oddLoad.nextLowerLoadable, 185);
    assert.equal(oddLoad.nextHigherLoadable, 190);

    const kgLoad = calculatePlatesPerSide(100, 20, 'kg');
    assert.deepEqual(kgLoad.platesPerSide, [
      { plate: 25, count: 1 },
      { plate: 15, count: 1 },
    ]);
  });

  it('converts between lb and kg cleanly without float precision artifacts', () => {
    assert.equal(kgToLb(100), 220.5);
    assert.equal(lbToKg(220.5), 100);
    assert.equal(round1(14.1 + 12.2), 26.3);
  });

  it('aggregates total working sets and top working weight across split drop/pyramid rows on the latest workout day', () => {
    const history: SessionLogEntry[] = [
      {
        localId: 'older',
        loggedAt: '2026-12-26T15:00:00.000Z',
        status: 'synced',
        payload: {
          queueId: '',
          date: '2026-12-26',
          muscleGroup: 'Chest',
          exercise: 'Incline DB Press',
          sets: 4,
          reps: 10,
          weight: 55,
          rir: '2',
          notes: '',
        },
      },
      {
        localId: 'drop-2',
        loggedAt: '2026-12-30T15:05:00.000Z',
        status: 'synced',
        payload: {
          queueId: '',
          date: '2026-12-30',
          muscleGroup: 'Chest',
          exercise: 'Incline DB Press',
          sets: 2,
          reps: 10,
          weight: 60,
          rir: '1',
          notes: '',
        },
      },
      {
        localId: 'top-1',
        loggedAt: '2026-12-30T15:02:00.000Z',
        status: 'synced',
        payload: {
          queueId: '',
          date: '2026-12-30',
          muscleGroup: 'Chest',
          exercise: 'Incline DB Press',
          sets: 1,
          reps: 8,
          weight: 70,
          rir: '1',
          notes: '',
        },
      },
    ];

    const latest = buildLatestExerciseTargets(history).get('incline db press');
    assert.ok(latest);
    assert.equal(latest.date, '2026-12-30');
    assert.equal(latest.sets, 3);
    assert.equal(latest.weight, 70);
    assert.equal(latest.reps, 8);
  });
});

describe('Date utilities, Workout Streak & Energy Expenditure', () => {
  it('computes consecutive workout streaks across days including yesterday grace period', () => {
    const makeEntry = (date: string): SessionLogEntry => ({
      localId: date,
      loggedAt: `${date}T16:00:00.000Z`,
      status: 'synced',
      payload: {
        queueId: '',
        date,
        muscleGroup: 'Back',
        exercise: 'Pullups',
        sets: 3,
        reps: 10,
        weight: 0,
        rir: '',
        notes: '',
      },
    });

    const now = new Date(2026, 11, 31, 10, 0, 0); // Dec 31, 2026
    const entries = [makeEntry('2026-12-30'), makeEntry('2026-12-29'), makeEntry('2026-12-28')];
    assert.equal(computeStreak(entries, now), 3);

    entries.push(makeEntry('2026-12-31'));
    assert.equal(computeStreak(entries, now), 4);
  });

  it('shifts ISO dates across month and year boundaries cleanly', () => {
    assert.equal(shiftIsoDate('2026-12-31', 1), '2027-01-01');
    assert.equal(shiftIsoDate('2027-01-01', -1), '2026-12-31');
    assert.equal(toLocalISO(new Date(2026, 0, 5)), '2026-01-05');
    const strip = buildWeekStripDates('2026-12-31', '2026-12-31');
    assert.equal(strip.length, 7);
    assert.equal(strip[6], '2026-12-31');
  });

  it('calculates step & workout calories and infers muscle groups', () => {
    assert.equal(calculateStepCalories(10000, 180), 396);
    assert.ok(estimateActivityCalories('Running', 30, 'Moderate', 180) > 350);
    assert.equal(inferMuscleGroup('Seated Leg Curl'), 'Hamstrings');
    assert.equal(inferMuscleGroup('Face-Away Bayesian Curl'), 'Biceps');
  });
});

describe('Adaptive TDEE, Onboarding Targets & Progressive Overload', () => {
  it('calculates Adaptive TDEE accurately from weight loss trend and daily intake', () => {
    // Eating 2000 kcal/day for 14 days while losing 2.0 lb (~1 lb/wk = 500 kcal/day deficit) => ~2500 kcal TDEE
    const dailyNutrition: DailyNutritionStat[] = [];
    const weightLog: WeightLogEntry[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = shiftIsoDate('2026-12-31', -i);
      dailyNutrition.push({
        date: d,
        calories: 2000,
        protein: 165,
        carbs: 180,
        fat: 65,
        meals: 3,
      });
      // Linear drop from 190.0 down to 188.0 over 13 days
      const wt = round1(190.0 - ((13 - i) / 13) * 2.0);
      weightLog.push({
        date: d,
        weight: wt,
        loggedAt: `${d}T07:00:00.000Z`,
        status: 'synced',
      });
    }

    const res = calculateAdaptiveTdee({
      dailyNutrition,
      weightLog,
      windowDays: 14,
      todayIso: '2026-12-31',
    });
    assert.ok(res);
    assert.equal(res.confidence, 'high');
    assert.equal(res.avgDailyCalories, 2000);
    assert.ok(res.estimatedTdee >= 2350 && res.estimatedTdee <= 2650);
    assert.ok(res.weeklyWeightChangeLb < 0);
    assert.ok(res.recommendedCalories.cut < res.recommendedCalories.maintain);
    assert.ok(res.recommendedCalories.bulk > res.recommendedCalories.maintain);
  });

  it('computes sensible starter targets for cut, maintain, and bulk goals', () => {
    const cut = computeStarterTargets(180, 'cut');
    const maint = computeStarterTargets(180, 'maintain');
    const bulk = computeStarterTargets(180, 'bulk');
    assert.ok(cut.calorieTarget < maint.calorieTarget);
    assert.ok(bulk.calorieTarget > maint.calorieTarget);
    assert.ok(cut.proteinTarget >= 150);
  });

  it('summarizes exercise history sessions and recommends progressive overload when targets are met', () => {
    const history: SessionLogEntry[] = [
      {
        localId: 's1',
        loggedAt: '2026-12-29T16:00:00.000Z',
        status: 'synced',
        payload: {
          queueId: '',
          date: '2026-12-29',
          muscleGroup: 'Chest',
          exercise: 'Dumbbell Chest Press',
          sets: 3,
          reps: 10,
          weight: 70,
          rir: '2',
          notes: '',
        },
      },
      {
        localId: 's0',
        loggedAt: '2026-12-22T16:00:00.000Z',
        status: 'synced',
        payload: {
          queueId: '',
          date: '2026-12-22',
          muscleGroup: 'Chest',
          exercise: 'Dumbbell Chest Press',
          sets: 3,
          reps: 9,
          weight: 65,
          rir: '1',
          notes: '',
        },
      },
    ];

    const sessions = getExerciseHistorySessions(history, 'Dumbbell Chest Press', 5);
    assert.equal(sessions.length, 2);
    assert.equal(sessions[0].date, '2026-12-29');

    const nudge = computeProgressiveOverloadNudge(
      { sets: 3, reps: 10, weight: 70 },
      sessions
    );
    assert.ok(nudge);
    assert.equal(nudge.suggestedWeightLb, 72.5);
  });
});
