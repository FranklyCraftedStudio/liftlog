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
import {
  buildWeeklyCheckIn,
  calculateAdaptiveTdee,
  computeStarterTargets,
} from '../src/utils/tdee.ts';
import { computeDoubleProgression } from '../src/utils/progression.ts';
import {
  calculateActiveLevelMg,
  buildMedicationReportText,
  computeMedicationLevelCurve,
  recommendNextInjectionSite,
  summarizeMedication,
} from '../src/utils/medication.ts';
import {
  isCorruptedLegacyTableImport,
  parseDoseMgFromText,
  parseWeeklyRetaDoseImports,
  purgeCorruptedLegacyMedicationEntries,
  resolveWeekLabelStart,
  sanitizeRemoteMedicationRows,
} from '../src/utils/medicationImport.ts';
import {
  mergeOrder,
  moveIdInOrder,
  replaceVisibleOrder,
} from '../src/utils/cardOrder.ts';
import {
  buildMealProteinChips,
  computeMusclePreservation,
  getHydrationStatus,
  getPerMealProteinTargets,
} from '../src/utils/bodycomp.ts';
import type {
  DailyNutritionStat,
  MedicationLogEntry,
  NutritionLogEntry,
  QueueItem,
  SessionLogEntry,
  WeightLogEntry,
} from '../src/types.ts';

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

    // Food logs also count toward the streak, and carryover starts the streak at 36 days
    const foodOnly = [
      { localId: 'f1', loggedAt: '2027-01-01T12:00:00', payload: { date: '2027-01-01' } },
    ] as never;
    const jan1 = new Date(2027, 0, 1, 18, 0, 0);
    assert.equal(
      computeStreak([], jan1, {
        nutritionLog: foodOnly,
        carryover: { endDate: '2026-12-31', days: 35 },
      }),
      36
    );

    const jan2 = new Date(2027, 0, 2, 18, 0, 0);
    const jan2Food = [
      { localId: 'f1', loggedAt: '2027-01-01T12:00:00', payload: { date: '2027-01-01' } },
      { localId: 'f2', loggedAt: '2027-01-02T09:00:00', payload: { date: '2027-01-02' } },
    ] as never;
    assert.equal(
      computeStreak([], jan2, {
        nutritionLog: jan2Food,
        carryover: { endDate: '2026-12-31', days: 35 },
      }),
      37
    );

    const jan4 = new Date(2027, 0, 4, 18, 0, 0);
    assert.equal(
      computeStreak([], jan4, {
        nutritionLog: jan2Food,
        carryover: { endDate: '2026-12-31', days: 35 },
      }),
      0
    );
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

describe('Sprint 1 & 2: Adaptive TDEE edge cases, check-in, double progression & medication', () => {
  it('skips partial/incomplete calorie days in Adaptive TDEE and reports the count', () => {
    const dailyNutrition: DailyNutritionStat[] = [];
    const weightLog: WeightLogEntry[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = shiftIsoDate('2026-12-31', -i);
      const cals = i === 5 ? 250 : i === 0 ? 500 : 2000;
      dailyNutrition.push({
        date: d,
        calories: cals,
        protein: 160,
        carbs: 180,
        fat: 65,
        meals: cals >= 400 ? 3 : 1,
      });
      weightLog.push({
        date: d,
        weight: round1(190 - ((13 - i) / 13) * 2),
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
    assert.equal(res.loggedCalorieDays, 12);
    assert.equal(res.incompleteDaysSkipped, 2);
    assert.equal(res.avgDailyCalories, 2000);
    assert.ok(res.loggedDayCoveragePct >= 80);
  });

  it('builds a weekly check-in that suggests a calorie trim when cutting stalls', () => {
    const dailyNutrition: DailyNutritionStat[] = [];
    const weightLog: WeightLogEntry[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = shiftIsoDate('2026-12-31', -i);
      dailyNutrition.push({
        date: d,
        calories: 2000,
        protein: 140,
        carbs: 200,
        fat: 60,
        meals: 3,
      });
      weightLog.push({
        date: d,
        weight: 180,
        loggedAt: `${d}T07:00:00.000Z`,
        status: 'synced',
      });
    }
    const checkIn = buildWeeklyCheckIn({
      dailyNutrition,
      weightLog,
      proteinTarget: 150,
      calorieTarget: 2000,
      goal: 'cut',
      todayIso: '2026-12-31',
    });
    assert.equal(checkIn.loggedNutritionDays, 7);
    assert.equal(checkIn.status, 'stalled');
    assert.ok(checkIn.calorieAdjustment < 0);
    assert.ok(checkIn.suggestedCalorieTarget < 2000);
    assert.ok(checkIn.suggestedProteinTarget >= 150);
    assert.ok(checkIn.detail.length > 0);
  });

  it('runs double progression: add reps first, then add weight at the top of the range', () => {
    const item = { sets: 3, reps: 8, weight: 70 };
    const addReps = computeDoubleProgression(item, [
      { date: '2026-12-28', sets: 3, topWeight: 70, topReps: 8, volume: 1680, est1Rm: 88.7, rir: '2' },
    ]);
    assert.equal(addReps.action, 'add_reps');
    assert.equal(addReps.nextWeightLb, 70);
    assert.equal(addReps.nextReps, 9);
    assert.equal(addReps.repMin, 8);
    assert.equal(addReps.repMax, 10);

    const addWeight = computeDoubleProgression(item, [
      { date: '2026-12-28', sets: 3, topWeight: 70, topReps: 10, volume: 2100, est1Rm: 93.3, rir: '1' },
    ]);
    assert.equal(addWeight.action, 'increase_weight');
    assert.equal(addWeight.nextWeightLb, 72.5);
    assert.equal(addWeight.nextReps, 8);

    const hold = computeDoubleProgression(item, [
      { date: '2026-12-28', sets: 3, topWeight: 70, topReps: 10, volume: 2100, est1Rm: 93.3, rir: '0' },
    ]);
    assert.equal(hold.action, 'hold');
    assert.equal(hold.nextWeightLb, 70);
  });

  it('computes medication decay, site rotation, level curve and report text', () => {
    const entries: MedicationLogEntry[] = [
      {
        localId: 'm2',
        loggedAt: '2026-12-29T09:00:00.000Z',
        status: 'synced',
        payload: {
          type: 'medication',
          entryId: 'm2',
          date: '2026-12-29',
          time: '09:00',
          medication: 'Retatrutide',
          doseMg: 5,
          site: 'Left Abdomen',
          sideEffects: ['Nausea'],
          foodNoise: 3,
          notes: '',
        },
      },
      {
        localId: 'm1',
        loggedAt: '2026-12-22T09:00:00.000Z',
        status: 'synced',
        payload: {
          type: 'medication',
          entryId: 'm1',
          date: '2026-12-22',
          time: '09:00',
          medication: 'Retatrutide',
          doseMg: 5,
          site: 'Right Abdomen',
          sideEffects: [],
          foodNoise: 5,
          notes: '',
        },
      },
    ];

    // Two 5 mg doses with a 6-day half-life: 2 days ago (~3.97 mg) + 9 days ago (~1.77 mg)
    const active = calculateActiveLevelMg(entries, '2026-12-31', 6);
    assert.ok(active > 5.5 && active < 6.0);
    // Single-dose decay check: 2 days elapsed => 5 * 0.5^(2/6) ≈ 3.97 mg
    const single = calculateActiveLevelMg([entries[0]], '2026-12-31', 6);
    assert.ok(single > 3.8 && single < 4.1);
    assert.equal(recommendNextInjectionSite(entries), 'Left Thigh');

    const curve = computeMedicationLevelCurve(entries, {
      todayIso: '2026-12-31',
      halfLifeDays: 6,
      cadenceDays: 7,
      historyDays: 14,
      projectionDays: 7,
    });
    assert.equal(curve.nextDoseDate, '2027-01-05');
    assert.equal(curve.daysUntilNextDose, 5);
    assert.equal(curve.doseCount, 2);
    assert.ok(curve.series.some((p) => p.projected));

    const summary = summarizeMedication(entries, '2026-12-31', { cadenceDays: 7 });
    assert.equal(summary.isDue, false);
    assert.equal(summary.topSideEffects[0].name, 'Nausea');

    const report = buildMedicationReportText(entries, {
      todayIso: '2026-12-31',
      cadenceDays: 7,
    });
    assert.match(report, /LiftLog GLP-1 \/ Medication Report/);
    assert.match(report, /Last dose: Retatrutide 5 mg/);
  });

  it('splits protein targets per meal, hydrates and scores muscle preservation', () => {
    const split = getPerMealProteinTargets(160);
    assert.equal(split.Breakfast, 40);
    assert.equal(split.Lunch, 50);
    assert.equal(split.Dinner, 50);
    assert.equal(split.Snack, 25);

    const entries: NutritionLogEntry[] = [
      {
        localId: 'n1',
        loggedAt: '2026-12-31T08:00:00.000Z',
        status: 'synced',
        payload: {
          type: 'nutrition',
          entryId: 'n1',
          date: '2026-12-31',
          time: '8:00 AM',
          meal: 'Breakfast',
          name: 'Eggs & yogurt',
          calories: 450,
          protein: 42,
          carbs: 30,
          fat: 18,
          fiber: 5,
          sodium: 380,
          servingLabel: '1 plate',
          source: 'manual',
          notes: '',
        },
      },
    ];
    const chips = buildMealProteinChips(entries, '2026-12-31', 160);
    const breakfast = chips.find((c) => c.meal === 'Breakfast');
    assert.ok(breakfast);
    assert.equal(breakfast.protein, 42);
    assert.equal(breakfast.hit, true);

    const hydration = getHydrationStatus(48, 96);
    assert.equal(hydration.pct, 50);
    assert.equal(hydration.remainingOz, 48);

    const dailyNutrition: DailyNutritionStat[] = [];
    const weightLog: WeightLogEntry[] = [];
    const sessionLog: SessionLogEntry[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = shiftIsoDate('2026-12-31', -i);
      dailyNutrition.push({ date: d, calories: 2100, protein: 165, carbs: 190, fat: 65, meals: 4 });
      weightLog.push({ date: d, weight: 180, loggedAt: `${d}T07:00:00.000Z`, status: 'synced' });
    }
    for (const dayOffset of [0, 2, 4]) {
      const d = shiftIsoDate('2026-12-31', -dayOffset);
      for (const exercise of ['Back Squat', 'Bench Press']) {
        sessionLog.push({
          localId: `lift-${dayOffset}-${exercise}`,
          loggedAt: `${d}T17:00:00.000Z`,
          status: 'synced',
          payload: {
            queueId: '',
            date: d,
            muscleGroup: exercise === 'Back Squat' ? 'Legs' : 'Chest',
            exercise,
            sets: 3,
            reps: 8,
            weight: 135,
            rir: '2',
            notes: '',
          },
        });
      }
    }
    const score = computeMusclePreservation({
      weightLog,
      dailyNutrition,
      sessionLog,
      proteinTarget: 150,
      calorieTarget: 2100,
      todayIso: '2026-12-31',
    });
    assert.ok(score.score >= 75);
    assert.equal(score.status, 'strong');
    assert.ok(score.weeklyHardSets >= 10);
    assert.ok(score.muscleGroups.some((g) => g.group === 'Chest' && g.status === 'ok'));
    assert.ok(score.tips.length > 0);
  });

  it('imports legacy Reta doses from Dashboard weekly summaries', () => {
    assert.equal(parseDoseMgFromText('3.50 mg (+0.5 mg; taken Mon Dec 28)'), 3.5);
    assert.equal(parseDoseMgFromText('3.00 mg (+0.5 mg; planned 3.5 mg Dec 20)'), 3);
    assert.equal(parseDoseMgFromText('Pending'), null);
    assert.equal(resolveWeekLabelStart('Wk of Dec 27', '2027-01-01'), '2026-12-27');
    assert.equal(resolveWeekLabelStart('Wk of Nov 29', '2027-01-01'), '2026-11-29');
    assert.equal(resolveWeekLabelStart('Wk of Dec 27 2027', '2027-01-01'), '2027-12-27');

    const imported = parseWeeklyRetaDoseImports(
      [
        { week: 'Wk of Nov 29', retaDose: '1.50 mg (+1.0 mg)' },
        { week: 'Wk of Dec 6', retaDose: '2.50 mg (+1.0 mg)' },
        { week: 'Wk of Dec 13', retaDose: '3.00 mg (+0.5 mg; planned 3.5 mg Dec 20)' },
        { week: 'Wk of Dec 20', retaDose: '3.00 mg (held steady)' },
        { week: 'Wk of Dec 27', retaDose: '3.50 mg (+0.5 mg; taken Mon Dec 28)' },
        { week: 'Wk of Jan 3', retaDose: 'Pending' },
      ] as never,
      '2027-01-01',
      'Retatrutide'
    );
    assert.equal(imported.length, 5);
    assert.deepEqual(
      imported.map((r) => [r.date, r.doseMg]),
      [
        ['2026-11-29', 1.5],
        ['2026-12-06', 2.5],
        ['2026-12-13', 3],
        ['2026-12-20', 3],
        ['2026-12-28', 3.5],
      ]
    );
    assert.equal(imported[4].entryId, 'sheet-legacy-summary-2026-12-28-3.5');
    assert.equal(imported[0].medication, 'Retatrutide');
    assert.match(imported[0].notes, /Wk of Nov 29/);
  });

  it('purges corrupted Dose-# / future-dated legacy imports and ignores future doses in summaries', () => {
    const today = '2027-01-01';
    const corruptedRemote = [
      {
        entryId: 'sheet-legacy-2026-12-28-7',
        date: '2026-12-28',
        time: '',
        medication: 'Retatrutide',
        doseMg: 7,
        site: '',
        sideEffects: '',
        foodNoise: 0,
        notes: '',
      },
      {
        entryId: 'sheet-legacy-2027-10-25-49',
        date: '2027-10-25',
        time: '',
        medication: 'Retatrutide',
        doseMg: 49,
        site: '',
        sideEffects: '',
        foodNoise: 0,
        notes: '',
      },
      {
        entryId: 'sheet-legacy-2027-11-01-50',
        date: '2027-11-01',
        time: '',
        medication: 'Retatrutide',
        doseMg: 50,
        site: '',
        sideEffects: '',
        foodNoise: 0,
        notes: '',
      },
      {
        entryId: 'sheet-legacy-summary-2026-12-28-3.5',
        date: '2026-12-28',
        time: '12:00',
        medication: 'Retatrutide',
        doseMg: 3.5,
        site: '',
        sideEffects: '',
        foodNoise: 0,
        notes: 'Imported from sheet',
      },
    ];

    assert.equal(isCorruptedLegacyTableImport(corruptedRemote, today), true);
    const sanitized = sanitizeRemoteMedicationRows(corruptedRemote, today);
    assert.equal(sanitized.droppedCorruptedTable, true);
    assert.deepEqual(
      sanitized.rows.map((r) => r.entryId),
      ['sheet-legacy-summary-2026-12-28-3.5']
    );

    const cachedEntries = corruptedRemote.map((r) => ({
      localId: r.entryId,
      loggedAt: `${r.date}T12:00:00.000Z`,
      status: 'synced' as const,
      payload: {
        type: 'medication' as const,
        entryId: r.entryId,
        date: r.date,
        time: r.time,
        medication: r.medication,
        doseMg: r.doseMg,
        site: r.site,
        sideEffects: [],
        foodNoise: 0,
        notes: r.notes,
      },
    }));

    const cleaned = purgeCorruptedLegacyMedicationEntries(cachedEntries, today);
    assert.deepEqual(
      cleaned.map((e) => e.localId),
      ['sheet-legacy-summary-2026-12-28-3.5']
    );

    // Even if a future entry exists, summarizeMedication & curve must anchor on taken doses <= today.
    const summary = summarizeMedication(cachedEntries, today, { cadenceDays: 7 });
    assert.equal(summary.lastDose?.payload.date, '2026-12-28');
    assert.equal(summary.nextDoseDate, '2027-01-04');
    assert.equal(summary.daysUntilNextDose, 3);
  });

  it('merges and reorders saved card layouts while preserving hidden slots', () => {
    assert.deepEqual(mergeOrder(['a', 'b', 'c'], []), ['a', 'b', 'c']);
    assert.deepEqual(mergeOrder(['a', 'b', 'c'], ['c', 'a']), ['c', 'b', 'a']);
    assert.deepEqual(mergeOrder(['a', 'b', 'c'], ['x', 'c', 'b']), ['a', 'c', 'b']);
    assert.deepEqual(mergeOrder(['a', 'b', 'c'], ['b', 'a', 'c']), ['b', 'a', 'c']);

    // Reorder visible items only; hidden 'h' must keep its slot.
    const full = ['a', 'h', 'b', 'c'];
    assert.deepEqual(
      replaceVisibleOrder(full, ['a', 'b', 'c'], ['c', 'a', 'b']),
      ['c', 'h', 'a', 'b']
    );
    assert.deepEqual(replaceVisibleOrder(['a', 'b'], ['a', 'b', 'new'], ['b', 'new', 'a']), [
      'b',
      'new',
      'a',
    ]);
    assert.deepEqual(moveIdInOrder(['a', 'b', 'c'], 'b', 'up'), ['b', 'a', 'c']);
    assert.deepEqual(moveIdInOrder(['a', 'b', 'c'], 'c', 'down'), ['a', 'b', 'c']);
    assert.deepEqual(moveIdInOrder(['a', 'b', 'c'], 'a', 'down'), ['b', 'a', 'c']);
  });

  it('fixes maintain-goal check-in sign, 2-weigh-in trends, NaN guards, and rep-nudge branch', () => {
    const today = '2027-01-14';
    const dailyNutrition: DailyNutritionStat[] = [];
    for (let i = 0; i < 7; i++) {
      dailyNutrition.push({
        date: shiftIsoDate(today, -i),
        calories: 2200,
        protein: 160,
        carbs: 200,
        fat: 70,
        meals: 3,
      });
    }
    // Only 2 weigh-ins (7 days apart) dropping 1.2 lb/wk -> must NOT be 0 and must recommend +kcal for maintain!
    const twoWeights: WeightLogEntry[] = [
      { date: '2027-01-07', weight: 181.2, loggedAt: '2027-01-07T08:00:00Z', status: 'mock' },
      { date: '2027-01-14', weight: 180.0, loggedAt: '2027-01-14T08:00:00Z', status: 'mock' },
    ];
    const checkIn = buildWeeklyCheckIn({
      dailyNutrition,
      weightLog: twoWeights,
      calorieTarget: 2200,
      proteinTarget: 150,
      goal: 'maintain',
      todayIso: today,
    });
    assert.equal(checkIn.status, 'losing_fast');
    assert.ok(checkIn.weeklyWeightChangeLb !== null && checkIn.weeklyWeightChangeLb < -1.0);
    assert.ok(
      checkIn.suggestedCalorieTarget > 2200,
      `Expected positive calorie adjustment when losing on maintain, got ${checkIn.suggestedCalorieTarget}`
    );

    // NaN safety
    assert.equal(calculateStepCalories(Number.NaN, 180), 0);
    assert.equal(estimateActivityCalories('Running', Number.NaN, 'Moderate', 180), 0);
    const nanPlates = calculatePlatesPerSide(Number.NaN, 45);
    assert.equal(nanPlates.targetWeight, 45);
    assert.equal(nanPlates.remainderTotal, 0);

    // Progressive overload rep-nudge branch when hitting exact sets/reps/weight at RIR 1
    const nudge = computeProgressiveOverloadNudge(
      {
        id: 'q1',
        date: '2027-01-14',
        muscleGroup: 'Chest',
        exercise: 'Bench Press',
        sets: 3,
        reps: 8,
        weight: 185,
      },
      [
        {
          date: '2027-01-10',
          sets: 3,
          topWeight: 185,
          topReps: 8,
          rir: '1',
          volume: 3 * 8 * 185,
          est1Rm: 234,
        },
      ]
    );
    assert.ok(nudge);
    assert.equal(nudge?.suggestedReps, 9);
    assert.equal(nudge?.suggestedWeightLb, undefined);
  });
});
