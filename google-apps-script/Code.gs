/**
 * LiftLog <-> Master Workout & Retatrutide Tracker
 * Google Apps Script Web App API (doGet & doPost) + Sunday Morning Nutrition & Stats Recap Email
 *
 * Tabs used:
 * - Active_Queue: Cols A:H -> ID | Date | Muscle Group | Exercise | Target Sets | Target Reps | Target Weight | Notes
 * - Wk of MMM D (e.g. "Wk of Dec 27", or "Wk of Dec 27 2027" when disambiguating across years):
 *     Row 8 headers (B:J): Date | Muscle Group | Exercise | Sets | Reps | Weight (lb) | Volume (lb) | RIR / Effort | Notes
 *     Rows 9..45: Lifting Log entries (Col H already holds Volume formula — preserved!)
 *     Row 46: Total row
 * - Dashboard & PRs: Weekly Overview (B12:J24), KPIs (B6/E6/H6/B8), PRs (B38:G51)
 * - Lift History: Col A unique exercises
 * - Nutrition_Log: Auto-created on first sync/meal log (Cols A:L)
 * - Activity_Log: Auto-created on first sync/activity log (Cols A:J)
 * - Saved_Library: Cloud-synced Quick Meals, custom barcodes & daily targets
 *
 * OPTIONAL API SECRET AUTHENTICATION:
 * In Project Settings -> Script Properties, add property `LIFTLOG_API_SECRET` with your chosen secret,
 * then enter the same secret in LiftLog -> Settings -> API Secret. Leave unset if not needed.
 */

const QUEUE_SHEET_NAME = 'Active_Queue';
const LIFT_HISTORY_SHEET_NAME = 'Lift History';
const DASHBOARD_SHEET_NAME = 'Dashboard & PRs';
const NUTRITION_SHEET_NAME = 'Nutrition_Log';
const ACTIVITY_SHEET_NAME = 'Activity_Log';
const MEDICATION_SHEET_NAME = 'Medication_Log';
const SAVED_LIBRARY_SHEET_NAME = 'Saved_Library';
const DEFAULT_CALORIE_TARGET = 2200;
const DEFAULT_PROTEIN_TARGET = 150;
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEK_CACHE_VERSION = 'v3';

/**
 * Optional 1-click helper in the Apps Script editor:
 * Select "setupLiftLogTabs" in the top dropdown and click Run to immediately
 * create Active_Queue, Nutrition_Log, Activity_Log, and Saved_Library in your Google Sheet.
 */
function setupLiftLogTabs() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  getOrCreateQueueSheet_(ss);
  getOrCreateNutritionSheet_(ss);
  getOrCreateActivitySheet_(ss);
  getOrCreateMedicationSheet_(ss);
  getOrCreateSavedLibrarySheet_(ss);
  SpreadsheetApp.flush();
}

function verifyApiSecret_(providedToken) {
  const expected = String(
    PropertiesService.getScriptProperties().getProperty('LIFTLOG_API_SECRET') || ''
  ).trim();
  if (!expected) return true;
  const candidate = String(providedToken || '').trim();
  if (candidate.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ candidate.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Prevents Google Sheets formula injection / accidental #ERROR! cells when text
 * starts with '=', '+', '-', '@', tab, or carriage return (e.g. "+20g Protein Shake").
 */
function sanitizeCellText_(val) {
  const str = String(val === undefined || val === null ? '' : val).trim();
  if (!str) return '';
  if (/^[=+\-@\t\r\n]/.test(str)) {
    return "'" + str;
  }
  return str;
}

function escapeHtml_(val) {
  return String(val === undefined || val === null ? '' : val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function round1_(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

/**
 * Builds the full sync payload shared by GET and POST { action: 'fetch' }.
 * POST fetch keeps the API secret out of URLs and logs.
 */
function buildSyncPayload_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();

  // Only acquire ScriptLock on first-run sheet creation so routine syncs stay fast & race-free
  if (
    !ss.getSheetByName(NUTRITION_SHEET_NAME) ||
    !ss.getSheetByName(ACTIVITY_SHEET_NAME) ||
    !ss.getSheetByName(MEDICATION_SHEET_NAME)
  ) {
    const initLock = LockService.getScriptLock();
    if (initLock.tryLock(10000)) {
      try {
        getOrCreateNutritionSheet_(ss);
        getOrCreateActivitySheet_(ss);
        getOrCreateMedicationSheet_(ss);
        SpreadsheetApp.flush();
      } finally {
        initLock.releaseLock();
      }
    }
  }

  const queue = readActiveQueue_(ss, tz);
  const weekScan = scanWorkbookWeeks_(ss, tz);
  const exercises = mergeExercises_(ss, queue, weekScan.exercises);
  const library = readSavedLibrary_(ss);
  const stats = readWeeklyStats_(ss, tz, weekScan.latestWeight, library.targets);
  const history = readMultiDayHistory_(ss, tz, weekScan);
  return {
    schemaVersion: 4,
    queue: queue,
    exercises: exercises,
    stats: stats,
    savedMeals: library.savedMeals,
    customBarcodes: library.customBarcodes,
    targets: library.targets,
    history: history,
    medications: history.medications,
  };
}

function doGet(e) {
  try {
    const queryToken = e && e.parameter ? e.parameter.token : '';
    if (!verifyApiSecret_(queryToken)) {
      return jsonResponse_({
        ok: false,
        error: 'Unauthorized: invalid or missing API secret',
        queue: [],
        exercises: [],
      });
    }
    return jsonResponse_(buildSyncPayload_());
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: err && err.message ? err.message : String(err),
      queue: [],
      exercises: [],
    });
  }
}

function doPost(e) {
  let payload = {};
  try {
    const rawBody = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    payload = JSON.parse(rawBody);
  } catch (err) {
    return jsonResponse_({ ok: false, error: 'Invalid JSON body' });
  }

  const queryToken = e && e.parameter ? e.parameter.token : '';
  if (!verifyApiSecret_(payload.token || queryToken)) {
    return jsonResponse_({
      ok: false,
      error: 'Unauthorized: invalid or missing API secret',
    });
  }

  // Read-only sync fetch via POST: no script lock needed, token stays in the body.
  const action = String(payload.action || '').toLowerCase();
  if (action === 'fetch') {
    try {
      return jsonResponse_(buildSyncPayload_());
    } catch (err) {
      return jsonResponse_({
        ok: false,
        error: err && err.message ? err.message : String(err),
        queue: [],
        exercises: [],
      });
    }
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    return jsonResponse_({ ok: false, error: 'Server busy, please retry' });
  }

  try {
    // Route Nutrition, Weight, Steps, Set Edits/Deletes, Queue Sync, Medication and Workout Burn logs
    const payloadType = String(payload.type || '').toLowerCase();
    if (payloadType === 'nutrition') {
      return handleNutritionPost_(payload);
    }
    if (payloadType === 'update_nutrition') {
      return handleNutritionUpdate_(payload);
    }
    if (payloadType === 'delete_nutrition') {
      return handleNutritionDelete_(payload);
    }
    if (payloadType === 'weight') {
      return handleWeightPost_(payload);
    }
    if (payloadType === 'steps') {
      return handleStepsPost_(payload);
    }
    if (payloadType === 'activity') {
      return handleActivityPost_(payload);
    }
    if (payloadType === 'delete_activity') {
      return handleActivityDelete_(payload);
    }
    if (payloadType === 'medication') {
      return handleMedicationPost_(payload);
    }
    if (payloadType === 'delete_medication') {
      return handleMedicationDelete_(payload);
    }
    if (payloadType === 'update_set') {
      return handleLiftUpdate_(payload);
    }
    if (payloadType === 'delete_set') {
      return handleLiftDelete_(payload);
    }
    if (payloadType === 'sync_library') {
      return handleSyncLibraryPost_(payload);
    }
    if (payloadType === 'sync_queue') {
      return handleSyncQueuePost_(payload);
    }

    const exercise = String(payload.exercise || '').trim();
    if (!exercise) {
      return jsonResponse_({ ok: false, error: 'Missing required field: exercise' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const tz = ss.getSpreadsheetTimeZone();
    const dateStr =
      String(payload.date || '').trim() || Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
    const dateObj = parseIsoDateLocal_(dateStr);

    const muscleGroup = String(payload.muscleGroup || 'Other').trim();
    const sets = Number(payload.sets) || 0;
    const reps = Number(payload.reps) || 0;
    const weight = Number(payload.weight) || 0;
    const rir =
      payload.rir !== undefined && payload.rir !== null ? String(payload.rir).trim() : '';
    const notes =
      payload.notes !== undefined && payload.notes !== null ? String(payload.notes).trim() : '';
    const queueId = String(payload.queueId || '').trim();
    const isRetry = payload.isRetry === true;

    const weekSheet = getOrCreateWeeklySheet_(ss, tz, dateObj);
    const tabName = weekSheet.getName();

    if (isRetry) {
      const existingRow = findLiftRow_(weekSheet, tz, {
        date: dateStr,
        exercise: exercise,
        sets: sets,
        reps: reps,
        weight: weight,
        rir: rir,
        notes: notes,
        requireExact: true,
      });
      if (existingRow >= 9) {
        if (queueId) {
          removeQueueItemById_(ss, queueId);
        }
        SpreadsheetApp.flush();
        return jsonResponse_({ ok: true, tab: tabName, row: existingRow, deduplicated: true });
      }
    }

    const targetRow = writeLiftRow_(
      weekSheet,
      dateObj,
      muscleGroup,
      exercise,
      sets,
      reps,
      weight,
      rir,
      notes
    );
    invalidateWeekCache_(tabName);

    if (queueId) {
      removeQueueItemById_(ss, queueId);
    }

    SpreadsheetApp.flush();
    return jsonResponse_({ ok: true, tab: tabName, row: targetRow });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: err && err.message ? err.message : String(err),
    });
  } finally {
    lock.releaseLock();
  }
}

/* ==================== Sunday Morning Automated Recap Email ==================== */

function installSundayRecapTrigger() {
  const existing = ScriptApp.getProjectTriggers();
  for (let i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === 'sendSundayNutritionRecap') {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }

  ScriptApp.newTrigger('sendSundayNutritionRecap')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.SUNDAY)
    .atHour(8)
    .create();

  Logger.log('Installed Sunday 8 AM Nutrition & Stats Recap trigger.');
}

function sendSundayNutritionRecap() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
  const recipient = Session.getEffectiveUser().getEmail() || Session.getActiveUser().getEmail();
  if (!recipient) {
    throw new Error('Could not determine recipient email address.');
  }

  const today = parseIsoDateLocal_(Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'));
  const thisSunday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - today.getDay());
  const startSunday = new Date(thisSunday.getFullYear(), thisSunday.getMonth(), thisSunday.getDate() - 7);
  const endSaturday = new Date(thisSunday.getFullYear(), thisSunday.getMonth(), thisSunday.getDate() - 1);

  const weekTabName = resolveWeeklySheetName_(ss, tz, startSunday);
  const rangeLabel =
    MONTHS_SHORT[startSunday.getMonth()] +
    ' ' +
    startSunday.getDate() +
    ' – ' +
    MONTHS_SHORT[endSaturday.getMonth()] +
    ' ' +
    endSaturday.getDate();

  const syncedTargets = readSyncedTargets_(ss);
  const calorieTarget = syncedTargets.calorieTarget;
  const proteinTarget = syncedTargets.proteinTarget;

  const stats = readWeeklyStats_(ss, tz, null, syncedTargets);
  const dailyMap = {};
  for (let i = 0; i < stats.dailyNutrition.length; i++) {
    dailyMap[stats.dailyNutrition[i].date] = stats.dailyNutrition[i];
  }

  const days = [];
  let loggedDays = 0;
  let sumCal = 0;
  let sumPro = 0;
  let sumCarb = 0;
  let sumFat = 0;
  let proteinHitDays = 0;

  for (let d = 0; d < 7; d++) {
    const dt = new Date(startSunday.getFullYear(), startSunday.getMonth(), startSunday.getDate() + d);
    const iso = Utilities.formatDate(dt, tz, 'yyyy-MM-dd');
    const dayLabel = Utilities.formatDate(dt, tz, 'EEE, MMM d');
    const row = dailyMap[iso] || { date: iso, calories: 0, protein: 0, carbs: 0, fat: 0, meals: 0 };
    days.push({ label: dayLabel, stat: row });
    if (row.meals > 0 || row.calories > 0) {
      loggedDays++;
      sumCal += row.calories;
      sumPro += row.protein;
      sumCarb += row.carbs;
      sumFat += row.fat;
      if (row.protein >= proteinTarget) proteinHitDays++;
    }
  }

  const avgCal = loggedDays > 0 ? Math.round(sumCal / loggedDays) : 0;
  const avgPro = loggedDays > 0 ? Math.round(sumPro / loggedDays) : 0;
  const avgCarb = loggedDays > 0 ? Math.round(sumCarb / loggedDays) : 0;
  const avgFat = loggedDays > 0 ? Math.round(sumFat / loggedDays) : 0;

  let weekRow = null;
  for (let w = 0; w < stats.weeks.length; w++) {
    if (stats.weeks[w].week === weekTabName) {
      weekRow = stats.weeks[w];
      break;
    }
  }
  if (!weekRow && stats.weeks.length > 0) {
    weekRow = stats.weeks[stats.weeks.length - 1];
  }

  const dayRowsHtml = days
    .map(function (item) {
      const s = item.stat;
      const hitBadge =
        s.protein >= proteinTarget
          ? '<span style="color:#10b981;font-weight:700;">✓</span>'
          : '<span style="color:#71717a;">—</span>';
      return (
        '<tr>' +
        '<td style="padding:8px 10px;border-bottom:1px solid #27272a;color:#e4e4e7;">' +
        item.label +
        '</td>' +
        '<td style="padding:8px 10px;border-bottom:1px solid #27272a;text-align:right;color:#ffffff;font-weight:700;">' +
        (s.calories > 0 ? s.calories.toLocaleString() + ' kcal' : '—') +
        '</td>' +
        '<td style="padding:8px 10px;border-bottom:1px solid #27272a;text-align:right;color:#34d399;font-weight:700;">' +
        (s.protein > 0 ? s.protein + 'g' : '—') +
        ' ' +
        hitBadge +
        '</td>' +
        '<td style="padding:8px 10px;border-bottom:1px solid #27272a;text-align:right;color:#a1a1aa;">' +
        (s.carbs > 0 || s.fat > 0 ? s.carbs + 'g C / ' + s.fat + 'g F' : '—') +
        '</td>' +
        '</tr>'
      );
    })
    .join('');

  const trainingHtml = weekRow
    ? '<div style="margin-top:18px;padding:16px;background:#18181b;border:1px solid #27272a;border-radius:12px;">' +
      '<div style="font-size:12px;text-transform:uppercase;letter-spacing:1px;color:#34d399;font-weight:700;margin-bottom:8px;">Weekly Training · ' +
      escapeHtml_(weekRow.week) +
      '</div>' +
      '<div style="font-size:14px;color:#f4f4f5;line-height:1.7;">' +
      '<strong>Lifting:</strong> ' +
      weekRow.liftingDays +
      ' days · ' +
      weekRow.totalSets +
      ' sets · ' +
      Math.round(weekRow.totalVolume).toLocaleString() +
      ' lb volume<br>' +
      '<strong>Running:</strong> ' +
      weekRow.runningSessions +
      ' sessions · ' +
      Number(weekRow.totalMiles || 0).toFixed(2) +
      ' miles<br>' +
      '<strong>7-Day Avg Weight:</strong> ' +
      escapeHtml_(weekRow.avgWeight || '—') +
      ' &nbsp;|&nbsp; <strong>Retatrutide:</strong> ' +
      escapeHtml_(weekRow.retaDose || stats.totals.currentRetaDose || '—') +
      '</div></div>'
    : '';

  const htmlBody =
    '<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;background:#09090b;color:#fafafa;padding:24px;border-radius:16px;">' +
    '<div style="font-size:12px;text-transform:uppercase;letter-spacing:1.2px;color:#fbbf24;font-weight:700;">☀️ LiftLog Sunday Morning Recap</div>' +
    '<h1 style="margin:6px 0 4px;font-size:22px;color:#ffffff;">Weekly Nutrition &amp; Stats (' +
    rangeLabel +
    ')</h1>' +
    '<p style="margin:0 0 18px;font-size:13px;color:#a1a1aa;">Master Workout &amp; Retatrutide Tracker</p>' +
    '<table style="width:100%;border-collapse:separate;border-spacing:8px 0;margin:0 -8px;"><tr>' +
    '<td style="background:#18181b;border:1px solid #27272a;border-radius:12px;padding:12px;width:50%;">' +
    '<div style="font-size:11px;color:#a1a1aa;text-transform:uppercase;font-weight:700;">Avg Daily Calories</div>' +
    '<div style="font-size:22px;font-weight:800;color:#ffffff;margin-top:4px;">' +
    (loggedDays > 0 ? avgCal.toLocaleString() : '—') +
    ' <span style="font-size:12px;color:#71717a;">/ ' +
    calorieTarget.toLocaleString() +
    '</span></div></td>' +
    '<td style="background:#18181b;border:1px solid #065f46;border-radius:12px;padding:12px;width:50%;">' +
    '<div style="font-size:11px;color:#34d399;text-transform:uppercase;font-weight:700;">Avg Daily Protein</div>' +
    '<div style="font-size:22px;font-weight:800;color:#34d399;margin-top:4px;">' +
    (loggedDays > 0 ? avgPro + 'g' : '—') +
    ' <span style="font-size:12px;color:#71717a;">/ ' +
    proteinTarget +
    'g</span></div></td>' +
    '</tr></table>' +
    '<div style="margin-top:10px;font-size:13px;color:#d4d4d8;">' +
    'Days Logged: <strong>' +
    loggedDays +
    '/7</strong> &nbsp;·&nbsp; Protein Target Hit: <strong style="color:#34d399;">' +
    proteinHitDays +
    '/' +
    (loggedDays || 7) +
    '</strong> &nbsp;·&nbsp; Avg Macros: <strong>' +
    avgCarb +
    'g C / ' +
    avgFat +
    'g F</strong></div>' +
    '<table style="width:100%;border-collapse:collapse;margin-top:16px;font-size:13px;">' +
    '<thead><tr>' +
    '<th style="text-align:left;padding:8px 10px;border-bottom:1px solid #3f3f46;color:#a1a1aa;font-size:11px;text-transform:uppercase;">Day</th>' +
    '<th style="text-align:right;padding:8px 10px;border-bottom:1px solid #3f3f46;color:#a1a1aa;font-size:11px;text-transform:uppercase;">Calories</th>' +
    '<th style="text-align:right;padding:8px 10px;border-bottom:1px solid #3f3f46;color:#a1a1aa;font-size:11px;text-transform:uppercase;">Protein</th>' +
    '<th style="text-align:right;padding:8px 10px;border-bottom:1px solid #3f3f46;color:#a1a1aa;font-size:11px;text-transform:uppercase;">Carbs / Fat</th>' +
    '</tr></thead><tbody>' +
    dayRowsHtml +
    '</tbody></table>' +
    trainingHtml +
    '<p style="margin:20px 0 0;font-size:12px;color:#71717a;">Open LiftLog → Stats tab anytime to inspect charts or copy your recap for Gemini.</p>' +
    '</div>';

  const subject =
    '☀️ LiftLog Sunday Recap (' +
    rangeLabel +
    '): ' +
    (loggedDays > 0 ? avgCal + ' kcal · ' + avgPro + 'g P' : 'Weekly Training Stats');
  MailApp.sendEmail({
    to: recipient,
    subject: subject,
    body:
      'LiftLog Sunday Recap (' +
      rangeLabel +
      ')\nAvg Calories: ' +
      avgCal +
      ' kcal | Avg Protein: ' +
      avgPro +
      'g (' +
      proteinHitDays +
      '/' +
      (loggedDays || 7) +
      ' days hit)',
    htmlBody: htmlBody,
  });
}

/* ==================== Stats Readers ==================== */

function readWeeklyStats_(ss, tz, precomputedLatestWeight, precomputedTargets) {
  const dash = ss.getSheetByName(DASHBOARD_SHEET_NAME);
  const todayInTz = parseIsoDateLocal_(Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'));
  const currentWeekTab = resolveWeeklySheetName_(ss, tz, todayInTz);
  const resolvedTargets = precomputedTargets || readSyncedTargets_(ss);

  const totals = {
    exercisesLogged: 0,
    liftingDays: 0,
    cardioSessions: 0,
    currentRetaDose: '—',
    proteinTarget: resolvedTargets.proteinTarget,
  };
  const weeks = [];
  const prs = [];

  if (dash) {
    totals.exercisesLogged = Number(dash.getRange('B6').getValue()) || 0;
    totals.liftingDays = Number(dash.getRange('E6').getValue()) || 0;
    totals.cardioSessions = Number(dash.getRange('H6').getValue()) || 0;
    const doseDisplay = String(dash.getRange('B8').getDisplayValue() || '').trim();
    if (doseDisplay && doseDisplay.indexOf('#') !== 0 && doseDisplay.indexOf('Err') !== 0) {
      totals.currentRetaDose = doseDisplay;
    }

    const weekRows = dash.getRange('B12:J24').getDisplayValues();
    const weekRaw = dash.getRange('B12:J24').getValues();
    for (let i = 0; i < weekRows.length; i++) {
      const label = String(weekRows[i][0] || '').trim();
      if (!label || label.toLowerCase() === 'total') continue;

      const liftingDays = Number(weekRaw[i][3]) || 0;
      const totalSets = Number(weekRaw[i][4]) || 0;
      const totalVolume = Number(weekRaw[i][5]) || 0;
      const runningSessions = Number(weekRaw[i][6]) || 0;
      const totalMiles = Number(weekRaw[i][7]) || 0;
      const retaDose = String(weekRows[i][1] || '').trim();
      const avgWeight = String(weekRows[i][2] || '').trim();
      const notes = String(weekRows[i][8] || '').trim();

      const hasActivity =
        liftingDays > 0 ||
        totalSets > 0 ||
        runningSessions > 0 ||
        label === currentWeekTab ||
        (retaDose && retaDose.toLowerCase() !== 'pending');
      if (!hasActivity) continue;

      weeks.push({
        week: label,
        retaDose: retaDose,
        avgWeight: avgWeight,
        liftingDays: liftingDays,
        totalSets: totalSets,
        totalVolume: totalVolume,
        runningSessions: runningSessions,
        totalMiles: totalMiles,
        notes: notes === '0' ? '' : notes,
      });
    }

    const prRows = dash.getRange('B38:G51').getDisplayValues();
    for (let p = 0; p < prRows.length; p++) {
      const ex = String(prRows[p][0] || '').trim();
      if (!ex) continue;
      prs.push({
        exercise: ex,
        muscleGroup: String(prRows[p][1] || 'Other').trim(),
        bestWeight: String(prRows[p][2] || '').trim(),
        setsReps: String(prRows[p][3] || '').trim(),
        dateAchieved: String(prRows[p][4] || '').trim(),
      });
    }
  }

  const dailyNutrition = readDailyNutrition_(ss, tz, 28);
  const latestWeight =
    precomputedLatestWeight !== undefined ? precomputedLatestWeight : readLatestWeight_(ss, tz);
  const activityToday = readTodayActivity_(ss, tz);

  return {
    generatedAt: new Date().toISOString(),
    currentWeekTab: currentWeekTab,
    totals: totals,
    weeks: weeks,
    prs: prs,
    dailyNutrition: dailyNutrition,
    latestWeight: latestWeight,
    todaySteps: activityToday.todaySteps,
    todayActivities: activityToday.todayActivities,
  };
}

function readDailyNutrition_(ss, tz, maxDays) {
  const sheet = ss.getSheetByName(NUTRITION_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) return [];

  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 8).getValues();
  const byDate = {};

  for (let i = 0; i < rows.length; i++) {
    const rawDate = rows[i][0];
    let iso = '';
    if (rawDate instanceof Date && !isNaN(rawDate.getTime())) {
      iso = Utilities.formatDate(rawDate, tz, 'yyyy-MM-dd');
    } else {
      iso = String(rawDate || '').trim();
    }
    if (!iso) continue;

    if (!byDate[iso]) {
      byDate[iso] = { date: iso, calories: 0, protein: 0, carbs: 0, fat: 0, meals: 0 };
    }
    byDate[iso].calories += Number(rows[i][4]) || 0;
    byDate[iso].protein += Number(rows[i][5]) || 0;
    byDate[iso].carbs += Number(rows[i][6]) || 0;
    byDate[iso].fat += Number(rows[i][7]) || 0;
    byDate[iso].meals += 1;
  }

  return Object.keys(byDate)
    .sort()
    .slice(-maxDays)
    .map(function (k) {
      const d = byDate[k];
      return {
        date: d.date,
        calories: Math.round(d.calories),
        protein: round1_(d.protein),
        carbs: round1_(d.carbs),
        fat: round1_(d.fat),
        meals: d.meals,
      };
    });
}

/* ==================== Queue & Exercise Helpers ==================== */

function getOrCreateQueueSheet_(ss) {
  let sheet = ss.getSheetByName(QUEUE_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(QUEUE_SHEET_NAME);
    const headers = [
      'ID',
      'Date',
      'Muscle Group',
      'Exercise',
      'Target Sets',
      'Target Reps',
      'Target Weight',
      'Notes',
    ];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet
      .getRange(1, 1, 1, headers.length)
      .setFontWeight('bold')
      .setBackground('#3c5e8f')
      .setFontColor('#ffffff');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function readActiveQueue_(ss, tz) {
  const sheet = ss.getSheetByName(QUEUE_SHEET_NAME);
  if (!sheet) return [];

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  const values = sheet.getRange(2, 1, lastRow - 1, 8).getValues();
  const queue = [];

  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    const exercise = String(row[3] || '').trim();
    if (!exercise) continue;

    const rawDate = row[1];
    let dateStr = '';
    if (rawDate instanceof Date && !isNaN(rawDate.getTime())) {
      dateStr = Utilities.formatDate(rawDate, tz, 'yyyy-MM-dd');
    } else {
      dateStr = String(rawDate || '').trim();
    }

    queue.push({
      row: i + 2,
      id: String(row[0] || 'Q-' + (i + 1)).trim(),
      date: dateStr,
      muscleGroup: String(row[2] || 'Other').trim(),
      exercise: exercise,
      sets: Number(row[4]) || 3,
      reps: Number(row[5]) || 10,
      weight: Number(row[6]) || 0,
      notes: String(row[7] || '').trim(),
    });
  }

  return queue;
}

function handleSyncQueuePost_(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
  const sheet = getOrCreateQueueSheet_(ss);
  const incoming = Array.isArray(payload.queue) ? payload.queue : [];

  if (sheet.getLastRow() >= 2) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 8).clearContent();
  }

  const outRows = [];
  const todayStr = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  for (let i = 0; i < incoming.length; i++) {
    const q = incoming[i];
    if (!q || !q.exercise) continue;
    const dateStr = String(q.date || todayStr).trim();
    const dateObj = parseIsoDateLocal_(dateStr);
    outRows.push([
      sanitizeCellText_(q.id || 'Q-' + (i + 1)),
      dateObj,
      sanitizeCellText_(q.muscleGroup || 'Other'),
      sanitizeCellText_(q.exercise),
      Math.max(1, Math.round(Number(q.sets) || 3)),
      Math.max(1, Math.round(Number(q.reps) || 10)),
      Math.max(0, Number(q.weight) || 0),
      sanitizeCellText_(q.notes || ''),
    ]);
  }

  if (outRows.length > 0) {
    sheet.getRange(2, 1, outRows.length, 8).setValues(outRows);
    sheet.getRange(2, 2, outRows.length, 1).setNumberFormat('yyyy-mm-dd');
  }

  SpreadsheetApp.flush();
  return jsonResponse_({ ok: true, tab: QUEUE_SHEET_NAME, row: outRows.length });
}

function mergeExercises_(ss, queue, weekExercises) {
  const set = {};

  const historySheet = ss.getSheetByName(LIFT_HISTORY_SHEET_NAME);
  if (historySheet && historySheet.getLastRow() >= 2) {
    const histVals = historySheet.getRange(2, 1, historySheet.getLastRow() - 1, 1).getValues();
    for (let i = 0; i < histVals.length; i++) {
      const name = String(histVals[i][0] || '').trim();
      if (name && name !== 'Exercise' && name !== '—' && name.indexOf('#') !== 0) {
        set[name] = true;
      }
    }
  }

  for (let i = 0; i < weekExercises.length; i++) {
    set[weekExercises[i]] = true;
  }

  for (let q = 0; q < queue.length; q++) {
    if (queue[q].exercise) set[queue[q].exercise] = true;
  }

  return Object.keys(set).sort(function (a, b) {
    return a.localeCompare(b);
  });
}

function getWeekCacheKey_(tabName) {
  return 'liftlog_wk_' + WEEK_CACHE_VERSION + '_' + tabName;
}

function invalidateWeekCache_(tabName) {
  if (!tabName) return;
  try {
    CacheService.getScriptCache().remove(getWeekCacheKey_(tabName));
  } catch (e) {
    // Ignore cache errors
  }
}

function scanSingleWeekSheet_(sh, tz) {
  const tabName = sh.getName();
  const lastRow = sh.getLastRow();
  if (lastRow < 9) {
    return { exercises: [], lifts: [], weights: [], newestDate: '' };
  }

  const maxR = Math.min(lastRow, 100);
  const allRows = sh.getRange(9, 2, maxR - 8, 9).getValues();
  const exercisesSet = {};
  const lifts = [];
  const weights = [];
  let newestDate = '';

  let totalIdx = -1;
  for (let i = 0; i < allRows.length; i++) {
    if (String(allRows[i][0] || '').trim().toLowerCase() === 'total') {
      totalIdx = i;
      break;
    }
  }
  const liftEndIdx = totalIdx >= 0 ? totalIdx : Math.min(allRows.length, 37);

  for (let i = 0; i < liftEndIdx; i++) {
    const lr = allRows[i];
    const ex = String(lr[2] || '').trim();
    if (!ex || ex === 'Exercise' || ex === '—') continue;
    exercisesSet[ex] = true;

    const rawDate = lr[0];
    const iso =
      rawDate instanceof Date && !isNaN(rawDate.getTime())
        ? Utilities.formatDate(rawDate, tz, 'yyyy-MM-dd')
        : String(rawDate || '').trim();
    if (!iso || iso.indexOf('20') !== 0) continue;
    if (iso > newestDate) newestDate = iso;

    lifts.push({
      tab: tabName,
      row: 9 + i,
      date: iso,
      muscleGroup: String(lr[1] || 'Other').trim(),
      exercise: ex,
      sets: Math.max(1, Math.round(Number(lr[3]) || 1)),
      reps: Math.max(1, Math.round(Number(lr[4]) || 1)),
      weight: Number(lr[5]) || 0,
      rir: String(lr[7] || '').trim(),
      notes: String(lr[8] || '').trim(),
    });
  }

  const wtStartIdx = Math.max(0, 55 - 9);
  for (let w = wtStartIdx; w < allRows.length; w++) {
    const rawDate = allRows[w][0];
    const wt = Number(allRows[w][2]);
    if (!wt || wt < 60 || wt > 500) continue;
    const iso =
      rawDate instanceof Date && !isNaN(rawDate.getTime())
        ? Utilities.formatDate(rawDate, tz, 'yyyy-MM-dd')
        : String(rawDate || '').trim();
    if (!iso || iso.indexOf('20') !== 0) continue;
    if (iso > newestDate) newestDate = iso;
    const roundedWt = round1_(wt);
    weights.push({
      tab: tabName,
      date: iso,
      weight: roundedWt,
      notes: String(allRows[w][3] || '').trim(),
    });
  }

  return {
    exercises: Object.keys(exercisesSet),
    lifts: lifts,
    weights: weights,
    newestDate: newestDate,
  };
}

function scanWorkbookWeeks_(ss, tz) {
  const exercisesSet = {};
  const lifts = [];
  const weights = [];
  let latestWeight = null;

  const cutoffDt = new Date();
  cutoffDt.setDate(cutoffDt.getDate() - 21);
  const cacheCutoffIso = Utilities.formatDate(cutoffDt, tz, 'yyyy-MM-dd');
  let cache = null;
  try {
    cache = CacheService.getScriptCache();
  } catch (e) {
    cache = null;
  }

  const sheets = ss.getSheets();
  for (let s = 0; s < sheets.length; s++) {
    const sh = sheets[s];
    const tabName = sh.getName();
    if (tabName.indexOf('Wk of ') !== 0) continue;

    let parsed = null;
    const cacheKey = getWeekCacheKey_(tabName);
    if (cache) {
      const rawCached = cache.get(cacheKey);
      if (rawCached) {
        try {
          parsed = JSON.parse(rawCached);
        } catch (e) {
          parsed = null;
        }
      }
    }

    if (!parsed) {
      parsed = scanSingleWeekSheet_(sh, tz);
      // Cache historical weeks (>21 days old) for 6 hours so multi-year workbooks stay sub-second
      if (cache && parsed.newestDate && parsed.newestDate < cacheCutoffIso) {
        try {
          const serialized = JSON.stringify(parsed);
          if (serialized.length < 95000) {
            cache.put(cacheKey, serialized, 21600);
          }
        } catch (e) {
          // Ignore cache quota errors
        }
      }
    }

    for (let eIdx = 0; eIdx < parsed.exercises.length; eIdx++) {
      exercisesSet[parsed.exercises[eIdx]] = true;
    }
    for (let lIdx = 0; lIdx < parsed.lifts.length; lIdx++) {
      lifts.push(parsed.lifts[lIdx]);
    }
    for (let wIdx = 0; wIdx < parsed.weights.length; wIdx++) {
      const wItem = parsed.weights[wIdx];
      weights.push(wItem);
      if (!latestWeight || wItem.date > latestWeight.date) {
        latestWeight = { date: wItem.date, weight: wItem.weight };
      }
    }
  }

  return {
    exercises: Object.keys(exercisesSet),
    lifts: lifts,
    weights: weights,
    latestWeight: latestWeight,
  };
}

function getBaseWeeklyTabName_(sunday) {
  return 'Wk of ' + MONTHS_SHORT[sunday.getMonth()] + ' ' + sunday.getDate();
}

function getYearWeeklyTabName_(sunday) {
  return getBaseWeeklyTabName_(sunday) + ' ' + sunday.getFullYear();
}

function sheetMatchesSundayYear_(sheet, tz, sunday) {
  const maxR = Math.min(sheet.getLastRow(), 75);
  if (maxR < 9) return true;
  const colB = sheet.getRange(9, 2, maxR - 8, 1).getValues();
  const targetMs = sunday.getTime();
  const maxDiffMs = 45 * 24 * 60 * 60 * 1000;

  for (let i = 0; i < colB.length; i++) {
    const raw = colB[i][0];
    let dt = null;
    if (raw instanceof Date && !isNaN(raw.getTime())) {
      dt = raw;
    } else {
      const str = String(raw || '').trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
        dt = parseIsoDateLocal_(str);
      }
    }
    if (dt) {
      return Math.abs(dt.getTime() - targetMs) <= maxDiffMs;
    }
  }
  return true;
}

/**
 * Resolves the weekly tab name while preserving existing 'Wk of MMM D' tabs for the same year
 * and automatically disambiguating with 'Wk of MMM D YYYY' across multi-year collisions.
 */
function resolveWeeklySheetName_(ss, tz, dateObj) {
  const sunday = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
  sunday.setDate(sunday.getDate() - sunday.getDay());
  const yearName = getYearWeeklyTabName_(sunday);
  if (ss.getSheetByName(yearName)) {
    return yearName;
  }
  const baseName = getBaseWeeklyTabName_(sunday);
  const existingBase = ss.getSheetByName(baseName);
  if (!existingBase) {
    return baseName;
  }
  return sheetMatchesSundayYear_(existingBase, tz, sunday) ? baseName : yearName;
}

function getOrCreateWeeklySheet_(ss, tz, dateObj) {
  const sunday = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
  sunday.setDate(sunday.getDate() - sunday.getDay());
  const tabName = resolveWeeklySheetName_(ss, tz, sunday);
  const existing = ss.getSheetByName(tabName);
  if (existing) {
    return existing;
  }

  const sheets = ss.getSheets();
  let templateSheet = null;
  let templateDate = null;
  for (let i = 0; i < sheets.length; i++) {
    const sh = sheets[i];
    const name = sh.getName();
    if (name.indexOf('Wk of ') !== 0) continue;
    if (!templateSheet) {
      templateSheet = sh;
    }
    const lastCheck = Math.min(sh.getLastRow(), 70);
    if (lastCheck >= 9) {
      const firstDateRaw = sh.getRange(9, 2).getValue();
      const dt =
        firstDateRaw instanceof Date && !isNaN(firstDateRaw.getTime()) ? firstDateRaw : null;
      if (dt && (!templateDate || dt > templateDate)) {
        templateDate = dt;
        templateSheet = sh;
      }
    }
  }

  if (templateSheet) {
    const newSheet = templateSheet.copyTo(ss);
    newSheet.setName(tabName);
    const totalRow = findTotalRow_(newSheet);
    const liftRows = totalRow - 9;
    if (liftRows > 0) {
      newSheet.getRange(9, 2, liftRows, 6).clearContent();
      newSheet.getRange(9, 9, liftRows, 2).clearContent();
    }

    const maxR = Math.min(newSheet.getLastRow(), 120);
    if (maxR >= 50) {
      const colB = newSheet.getRange(1, 2, maxR, 1).getValues();
      for (let i = 0; i < colB.length; i++) {
        if (String(colB[i][0] || '').toLowerCase().indexOf('daily morning weigh-in') !== -1) {
          const startRow = i + 3;
          const dateValues = [];
          for (let d = 0; d < 7; d++) {
            const dayDt = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() + d);
            dateValues.push([dayDt]);
          }
          newSheet.getRange(startRow, 2, 7, 1).setValues(dateValues).setNumberFormat('yyyy-mm-dd');
          newSheet.getRange(startRow, 4, 7, 2).clearContent();
          break;
        }
      }
    }

    return newSheet;
  }

  const fresh = ss.insertSheet(tabName);
  fresh
    .getRange(8, 2, 1, 9)
    .setValues([
      [
        'Date',
        'Muscle Group',
        'Exercise',
        'Sets',
        'Reps',
        'Weight (lb)',
        'Volume (lb)',
        'RIR / Effort',
        'Notes',
      ],
    ])
    .setFontWeight('bold');
  const volFormulas = [];
  for (let r = 9; r <= 45; r++) {
    volFormulas.push([
      '=IF(AND(ISNUMBER(E' +
        r +
        '),ISNUMBER(F' +
        r +
        '),ISNUMBER(G' +
        r +
        ')),E' +
        r +
        '*F' +
        r +
        '*G' +
        r +
        ',"—")',
    ]);
  }
  fresh.getRange(9, 8, 37, 1).setFormulas(volFormulas).setNumberFormat('#,##0');
  fresh.getRange(46, 2).setValue('Total').setFontWeight('bold');
  fresh.getRange(46, 8).setFormula('=SUM(H9:H45)').setNumberFormat('#,##0');
  fresh.getRange(59, 2).setValue('Daily Morning Weigh-In').setFontWeight('bold');
  fresh
    .getRange(61, 2, 1, 4)
    .setValues([['Date', 'Day', 'Weight (lb)', 'Notes']])
    .setFontWeight('bold');
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const wtDates = [];
  for (let d = 0; d < 7; d++) {
    const dayDt = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() + d);
    wtDates.push([dayDt, days[d]]);
  }
  fresh.getRange(62, 2, 7, 2).setValues(wtDates);
  fresh.getRange(62, 2, 7, 1).setNumberFormat('yyyy-mm-dd');
  return fresh;
}

function writeLiftRow_(weekSheet, dateObj, muscleGroup, exercise, sets, reps, weight, rir, notes) {
  const targetRow = findOrInsertNextLiftRow_(weekSheet);

  weekSheet
    .getRange(targetRow, 2, 1, 6)
    .setValues([
      [
        dateObj,
        sanitizeCellText_(muscleGroup),
        sanitizeCellText_(exercise),
        sets,
        reps,
        weight,
      ],
    ]);
  weekSheet.getRange(targetRow, 2).setNumberFormat('yyyy-mm-dd');

  const volCell = weekSheet.getRange(targetRow, 8);
  if (!volCell.getFormula()) {
    volCell
      .setFormula(
        '=IF(AND(ISNUMBER(E' +
          targetRow +
          '),ISNUMBER(F' +
          targetRow +
          '),ISNUMBER(G' +
          targetRow +
          ')),E' +
          targetRow +
          '*F' +
          targetRow +
          '*G' +
          targetRow +
          ',"—")'
      )
      .setNumberFormat('#,##0');
  }

  weekSheet
    .getRange(targetRow, 9, 1, 2)
    .setValues([[sanitizeCellText_(rir), sanitizeCellText_(notes)]]);
  return targetRow;
}

function findLiftRow_(weekSheet, tz, opts) {
  const totalRow = findTotalRow_(weekSheet);
  const slotCount = totalRow - 9;
  if (slotCount <= 0) return -1;

  const rows = weekSheet.getRange(9, 2, slotCount, 9).getValues();
  const targetDate = String(opts.date || '').trim();
  const targetEx = String(opts.exercise || '').trim().toLowerCase();
  const targetSets = Math.round(Number(opts.sets));
  const targetReps = Math.round(Number(opts.reps));
  const targetWeight = Number(opts.weight);
  const targetRir = opts.rir !== undefined ? String(opts.rir || '').trim() : null;
  const targetNotes = opts.notes !== undefined ? String(opts.notes || '').trim() : null;
  const requireExact = opts.requireExact === true;

  const hintRow = Number(opts.row);
  if (!requireExact && hintRow >= 9 && hintRow < totalRow) {
    const r = rows[hintRow - 9];
    const rowIso =
      r[0] instanceof Date && !isNaN(r[0].getTime())
        ? Utilities.formatDate(r[0], tz, 'yyyy-MM-dd')
        : String(r[0] || '').trim();
    if (
      (!targetDate || rowIso === targetDate) &&
      (!targetEx || String(r[2] || '').trim().toLowerCase() === targetEx)
    ) {
      return hintRow;
    }
  }

  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    const rowIso =
      r[0] instanceof Date && !isNaN(r[0].getTime())
        ? Utilities.formatDate(r[0], tz, 'yyyy-MM-dd')
        : String(r[0] || '').trim();
    const rowEx = String(r[2] || '').trim().toLowerCase();
    const rowSets = Math.round(Number(r[3]) || 0);
    const rowReps = Math.round(Number(r[4]) || 0);
    const rowWeight = Number(r[5]) || 0;
    if (rowIso !== targetDate || rowEx !== targetEx) continue;
    if (!isNaN(targetSets) && rowSets !== targetSets) continue;
    if (!isNaN(targetReps) && rowReps !== targetReps) continue;
    if (!isNaN(targetWeight) && Math.abs(rowWeight - targetWeight) > 0.001) continue;
    if (requireExact) {
      const rowRir = String(r[7] || '').trim();
      const rowNotes = String(r[8] || '').trim();
      if (targetRir !== null && rowRir !== targetRir) continue;
      if (targetNotes !== null && rowNotes !== targetNotes) continue;
    }
    return 9 + i;
  }

  return -1;
}

function handleLiftUpdate_(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
  const setObj = payload.set || {};
  const newDateStr =
    String(setObj.date || '').trim() || Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const newDateObj = parseIsoDateLocal_(newDateStr);
  const targetSheet = getOrCreateWeeklySheet_(ss, tz, newDateObj);
  const newTabName = targetSheet.getName();

  const prevDateStr = String(payload.previousDate || newDateStr).trim();
  const prevDateObj = parseIsoDateLocal_(prevDateStr);
  const prevTabName = String(payload.tab || resolveWeeklySheetName_(ss, tz, prevDateObj)).trim();
  const prevSheet = ss.getSheetByName(prevTabName);

  const exercise = String(setObj.exercise || payload.previousExercise || '').trim();
  const muscleGroup = String(setObj.muscleGroup || 'Other').trim();
  const sets = Math.max(1, Math.round(Number(setObj.sets) || 1));
  const reps = Math.max(1, Math.round(Number(setObj.reps) || 1));
  const weight = Number(setObj.weight) || 0;
  const rir = setObj.rir !== undefined && setObj.rir !== null ? String(setObj.rir).trim() : '';
  const notes =
    setObj.notes !== undefined && setObj.notes !== null ? String(setObj.notes).trim() : '';

  let matchedRow = -1;
  if (prevSheet) {
    matchedRow = findLiftRow_(prevSheet, tz, {
      row: payload.row,
      date: prevDateStr,
      exercise: payload.previousExercise || exercise,
      sets: payload.previousSets,
      reps: payload.previousReps,
      weight: payload.previousWeight,
    });
  }

  if (prevSheet && matchedRow >= 9 && prevTabName === newTabName) {
    prevSheet
      .getRange(matchedRow, 2, 1, 6)
      .setValues([
        [
          newDateObj,
          sanitizeCellText_(muscleGroup),
          sanitizeCellText_(exercise),
          sets,
          reps,
          weight,
        ],
      ]);
    prevSheet.getRange(matchedRow, 2).setNumberFormat('yyyy-mm-dd');
    prevSheet
      .getRange(matchedRow, 9, 1, 2)
      .setValues([[sanitizeCellText_(rir), sanitizeCellText_(notes)]]);
    invalidateWeekCache_(newTabName);
    SpreadsheetApp.flush();
    return jsonResponse_({ ok: true, tab: newTabName, row: matchedRow });
  }

  if (prevSheet && matchedRow >= 9) {
    prevSheet.getRange(matchedRow, 2, 1, 6).clearContent();
    prevSheet.getRange(matchedRow, 9, 1, 2).clearContent();
    invalidateWeekCache_(prevTabName);
  }

  const newRow = writeLiftRow_(
    targetSheet,
    newDateObj,
    muscleGroup,
    exercise,
    sets,
    reps,
    weight,
    rir,
    notes
  );
  invalidateWeekCache_(newTabName);
  SpreadsheetApp.flush();
  return jsonResponse_({ ok: true, tab: newTabName, row: newRow });
}

function handleLiftDelete_(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
  const dateStr = String(payload.date || '').trim();
  const tabName = String(
    payload.tab || resolveWeeklySheetName_(ss, tz, parseIsoDateLocal_(dateStr))
  ).trim();
  const weekSheet = ss.getSheetByName(tabName);
  if (!weekSheet) {
    return jsonResponse_({ ok: true, tab: tabName, row: 0 });
  }

  const matchedRow = findLiftRow_(weekSheet, tz, {
    row: payload.row,
    date: dateStr,
    exercise: payload.exercise,
    sets: payload.sets,
    reps: payload.reps,
    weight: payload.weight,
  });

  if (matchedRow >= 9) {
    weekSheet.getRange(matchedRow, 2, 1, 6).clearContent();
    weekSheet.getRange(matchedRow, 9, 1, 2).clearContent();
    invalidateWeekCache_(tabName);
    SpreadsheetApp.flush();
  }

  return jsonResponse_({ ok: true, tab: tabName, row: matchedRow });
}

function findTotalRow_(weekSheet) {
  const maxCheck = Math.min(weekSheet.getLastRow(), 80);
  if (maxCheck < 9) return 46;
  const colB = weekSheet.getRange(9, 2, maxCheck - 8, 1).getValues();
  for (let i = 0; i < colB.length; i++) {
    if (String(colB[i][0] || '').trim().toLowerCase() === 'total') {
      return i + 9;
    }
  }
  return 46;
}

function findOrInsertNextLiftRow_(weekSheet) {
  const totalRow = findTotalRow_(weekSheet);
  const startRow = 9;
  const slotCount = totalRow - startRow;

  if (slotCount > 0) {
    const exercises = weekSheet.getRange(startRow, 4, slotCount, 1).getValues();
    for (let i = 0; i < exercises.length; i++) {
      if (String(exercises[i][0] || '').trim() === '') {
        return startRow + i;
      }
    }
  }

  weekSheet.insertRowBefore(totalRow);
  return totalRow;
}

function removeQueueItemById_(ss, queueId) {
  const sheet = ss.getSheetByName(QUEUE_SHEET_NAME);
  if (!sheet) return;
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0] || '').trim() === queueId) {
      sheet.deleteRow(i + 2);
      return;
    }
  }
}

function parseIsoDateLocal_(iso) {
  const parts = String(iso || '').split('-');
  if (parts.length === 3) {
    const y = Number(parts[0]);
    const m = Number(parts[1]);
    const d = Number(parts[2]);
    if (y && m && d) {
      return new Date(y, m - 1, d);
    }
  }
  return new Date();
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function getOrCreateNutritionSheet_(ss) {
  let sheet = ss.getSheetByName(NUTRITION_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(NUTRITION_SHEET_NAME);
    const headers = [
      'Date',
      'Time',
      'Meal',
      'Food',
      'Calories',
      'Protein (g)',
      'Carbs (g)',
      'Fat (g)',
      'Portion',
      'Source',
      'Notes',
      'Entry ID',
      'Fiber (g)',
      'Sodium (mg)',
    ];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet
      .getRange(1, 1, 1, headers.length)
      .setFontWeight('bold')
      .setBackground('#3c5e8f')
      .setFontColor('#ffffff');
    sheet.setFrozenRows(1);
  }
  ensureNutritionExtraColumns_(sheet);
  return sheet;
}

/** Adds optional Fiber/Sodium columns to existing Nutrition_Log sheets created before schema v4. */
function ensureNutritionExtraColumns_(sheet) {
  if (!sheet) return;
  const maxCols = sheet.getMaxColumns();
  if (maxCols < 14) {
    sheet.insertColumnsAfter(maxCols, 14 - maxCols);
  }
  const headerRange = sheet.getRange(1, 13, 1, 2);
  const headers = headerRange.getValues()[0];
  if (
    String(headers[0] || '').trim() !== 'Fiber (g)' ||
    String(headers[1] || '').trim() !== 'Sodium (mg)'
  ) {
    headerRange.setValues([['Fiber (g)', 'Sodium (mg)']]);
    headerRange.setFontWeight('bold').setBackground('#3c5e8f').setFontColor('#ffffff');
  }
}

function handleNutritionPost_(payload) {
  const name = String(payload.name || '').trim();
  if (!name) {
    return jsonResponse_({ ok: false, error: 'Missing required field: name' });
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
  const sheet = getOrCreateNutritionSheet_(ss);

  const dateStr =
    String(payload.date || '').trim() || Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const dateObj = parseIsoDateLocal_(dateStr);
  const timeStr =
    String(payload.time || '').trim() || Utilities.formatDate(new Date(), tz, 'h:mm a');
  const entryId = String(payload.entryId || '').trim() || Utilities.getUuid();

  let targetRow = findNutritionRow_(sheet, tz, { entryId: entryId, strictIdOnly: true });
  if (targetRow === -1) {
    targetRow = Math.max(2, sheet.getLastRow() + 1);
  }
  ensureNutritionExtraColumns_(sheet);
  sheet.getRange(targetRow, 1, 1, 14).setValues([
    [
      dateObj,
      sanitizeCellText_(timeStr),
      sanitizeCellText_(payload.meal || 'Snack'),
      sanitizeCellText_(name),
      Number(payload.calories) || 0,
      Number(payload.protein) || 0,
      Number(payload.carbs) || 0,
      Number(payload.fat) || 0,
      sanitizeCellText_(payload.servingLabel || '1 serving'),
      sanitizeCellText_(payload.source || 'manual'),
      sanitizeCellText_(payload.notes || ''),
      sanitizeCellText_(entryId),
      Math.max(0, Number(payload.fiber) || 0),
      Math.max(0, Number(payload.sodium) || 0),
    ],
  ]);
  sheet.getRange(targetRow, 1).setNumberFormat('yyyy-mm-dd');

  SpreadsheetApp.flush();
  return jsonResponse_({ ok: true, tab: NUTRITION_SHEET_NAME, row: targetRow });
}

function findNutritionRow_(sheet, tz, opts) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;

  const numCols = Math.max(12, sheet.getLastColumn());
  const rows = sheet.getRange(2, 1, lastRow - 1, numCols).getValues();
  const entryId = String(opts.entryId || '').trim();

  if (entryId && entryId.indexOf('sheet-meal-') !== 0) {
    for (let i = rows.length - 1; i >= 0; i--) {
      if (String(rows[i][11] || '').trim() === entryId) {
        return i + 2;
      }
    }
  }
  if (opts.strictIdOnly) return -1;

  const targetDate = String(opts.date || '').trim();
  const targetName = String(opts.name || '').trim().toLowerCase();
  const targetCal = Number(opts.calories);

  const hintRow = Number(opts.row);
  if (hintRow >= 2 && hintRow <= lastRow) {
    const r = rows[hintRow - 2];
    const rowIso =
      r[0] instanceof Date && !isNaN(r[0].getTime())
        ? Utilities.formatDate(r[0], tz, 'yyyy-MM-dd')
        : String(r[0] || '').trim();
    const rowCal = Math.round(Number(r[4]) || 0);
    if (
      (!targetDate || rowIso === targetDate) &&
      (!targetName || String(r[3] || '').trim().toLowerCase() === targetName) &&
      (isNaN(targetCal) || rowCal === Math.round(targetCal))
    ) {
      return hintRow;
    }
  }

  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    const rowIso =
      r[0] instanceof Date && !isNaN(r[0].getTime())
        ? Utilities.formatDate(r[0], tz, 'yyyy-MM-dd')
        : String(r[0] || '').trim();
    const rowName = String(r[3] || '').trim().toLowerCase();
    const rowCal = Math.round(Number(r[4]) || 0);
    if (
      rowIso === targetDate &&
      rowName === targetName &&
      (isNaN(targetCal) || rowCal === Math.round(targetCal))
    ) {
      return i + 2;
    }
  }

  return -1;
}

function handleNutritionUpdate_(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
  const sheet = ss.getSheetByName(NUTRITION_SHEET_NAME);
  const meal = payload.meal || {};
  if (!sheet) {
    return handleNutritionPost_(meal);
  }

  const matchedRow = findNutritionRow_(sheet, tz, {
    entryId: payload.entryId || meal.entryId,
    row: payload.row,
    date: payload.previousDate || meal.date,
    name: payload.previousName || meal.name,
    calories:
      payload.previousCalories !== undefined ? payload.previousCalories : meal.calories,
  });

  if (matchedRow === -1) {
    return handleNutritionPost_(meal);
  }

  const dateStr =
    String(meal.date || '').trim() || Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const dateObj = parseIsoDateLocal_(dateStr);
  const timeStr =
    String(meal.time || '').trim() || Utilities.formatDate(new Date(), tz, 'h:mm a');
  const rawId = String(payload.entryId || meal.entryId || '').trim();
  const entryId = rawId && rawId.indexOf('sheet-meal-') !== 0 ? rawId : Utilities.getUuid();

  ensureNutritionExtraColumns_(sheet);
  sheet.getRange(matchedRow, 1, 1, 14).setValues([
    [
      dateObj,
      sanitizeCellText_(timeStr),
      sanitizeCellText_(meal.meal || 'Snack'),
      sanitizeCellText_(meal.name || 'Meal'),
      Number(meal.calories) || 0,
      Number(meal.protein) || 0,
      Number(meal.carbs) || 0,
      Number(meal.fat) || 0,
      sanitizeCellText_(meal.servingLabel || '1 serving'),
      sanitizeCellText_(meal.source || 'manual'),
      sanitizeCellText_(meal.notes || ''),
      sanitizeCellText_(entryId),
      Math.max(0, Number(meal.fiber) || 0),
      Math.max(0, Number(meal.sodium) || 0),
    ],
  ]);
  sheet.getRange(matchedRow, 1).setNumberFormat('yyyy-mm-dd');
  SpreadsheetApp.flush();
  return jsonResponse_({ ok: true, tab: NUTRITION_SHEET_NAME, row: matchedRow });
}

function handleNutritionDelete_(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
  const sheet = ss.getSheetByName(NUTRITION_SHEET_NAME);
  if (!sheet) {
    return jsonResponse_({ ok: true, tab: NUTRITION_SHEET_NAME, row: 0 });
  }

  const matchedRow = findNutritionRow_(sheet, tz, {
    entryId: payload.entryId,
    row: payload.row,
    date: payload.date,
    name: payload.name,
    calories: payload.calories,
  });

  if (matchedRow >= 2) {
    sheet.deleteRow(matchedRow);
    SpreadsheetApp.flush();
  }
  return jsonResponse_({ ok: true, tab: NUTRITION_SHEET_NAME, row: matchedRow });
}

/* ==================== Weight & Activity_Log Handlers ==================== */

function handleWeightPost_(payload) {
  const weight = Number(payload.weight);
  if (!weight || weight <= 0) {
    return jsonResponse_({ ok: false, error: 'Missing valid weight' });
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
  const dateStr =
    String(payload.date || '').trim() || Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const dateObj = parseIsoDateLocal_(dateStr);
  const weekSheet = getOrCreateWeeklySheet_(ss, tz, dateObj);
  const tabName = weekSheet.getName();

  const lastRow = Math.min(weekSheet.getLastRow(), 120);
  const colB = weekSheet.getRange(1, 2, lastRow, 1).getValues();
  let startRow = -1;
  for (let i = 0; i < colB.length; i++) {
    if (String(colB[i][0] || '').toLowerCase().indexOf('daily morning weigh-in') !== -1) {
      startRow = i + 3;
      break;
    }
  }

  if (startRow === -1) {
    return jsonResponse_({
      ok: false,
      error: 'Daily Morning Weigh-In table not found on ' + tabName,
    });
  }

  let targetRow = -1;
  const dateCells = weekSheet.getRange(startRow, 2, 7, 1).getValues();
  for (let r = 0; r < dateCells.length; r++) {
    const raw = dateCells[r][0];
    let iso = '';
    if (raw instanceof Date && !isNaN(raw.getTime())) {
      iso = Utilities.formatDate(raw, tz, 'yyyy-MM-dd');
    } else {
      iso = String(raw || '').trim();
    }
    if (iso === dateStr) {
      targetRow = startRow + r;
      break;
    }
  }

  if (targetRow === -1) {
    targetRow = startRow + dateObj.getDay();
  }

  weekSheet.getRange(targetRow, 4).setValue(weight).setNumberFormat('0.0');
  if (payload.notes !== undefined) {
    weekSheet.getRange(targetRow, 5).setValue(sanitizeCellText_(payload.notes));
  }
  invalidateWeekCache_(tabName);

  SpreadsheetApp.flush();
  return jsonResponse_({ ok: true, tab: tabName, row: targetRow });
}

function getOrCreateActivitySheet_(ss) {
  let sheet = ss.getSheetByName(ACTIVITY_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(ACTIVITY_SHEET_NAME);
    const headers = [
      'Date',
      'Type',
      'Activity',
      'Duration (min)',
      'Steps',
      'Calories Burned',
      'CountInBudget',
      'Source',
      'Notes',
      'Entry ID',
    ];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet
      .getRange(1, 1, 1, headers.length)
      .setFontWeight('bold')
      .setBackground('#3c5e8f')
      .setFontColor('#ffffff');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function handleStepsPost_(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
  const sheet = getOrCreateActivitySheet_(ss);

  const dateStr =
    String(payload.date || '').trim() || Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const dateObj = parseIsoDateLocal_(dateStr);
  const steps = Math.max(0, Math.round(Number(payload.steps) || 0));
  const burn = Math.max(0, Math.round(Number(payload.caloriesBurned) || 0));
  const source = sanitizeCellText_(payload.source || 'manual');

  let targetRow = -1;
  if (sheet.getLastRow() >= 2) {
    const existing = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues();
    for (let i = existing.length - 1; i >= 0; i--) {
      const raw = existing[i][0];
      const iso =
        raw instanceof Date && !isNaN(raw.getTime())
          ? Utilities.formatDate(raw, tz, 'yyyy-MM-dd')
          : String(raw || '').trim();
      if (iso === dateStr && String(existing[i][1] || '').toLowerCase() === 'steps') {
        targetRow = i + 2;
        break;
      }
    }
  }
  if (targetRow === -1) {
    targetRow = Math.max(2, sheet.getLastRow() + 1);
  }

  sheet
    .getRange(targetRow, 1, 1, 10)
    .setValues([
      [dateObj, 'steps', 'Daily Steps', '', steps, burn, false, source, '', 'steps-' + dateStr],
    ]);
  sheet.getRange(targetRow, 1).setNumberFormat('yyyy-mm-dd');

  SpreadsheetApp.flush();
  return jsonResponse_({ ok: true, tab: ACTIVITY_SHEET_NAME, row: targetRow });
}

function handleActivityPost_(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
  const sheet = getOrCreateActivitySheet_(ss);

  const dateStr =
    String(payload.date || '').trim() || Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const dateObj = parseIsoDateLocal_(dateStr);
  const activity = sanitizeCellText_(payload.activity || 'Weightlifting');
  const duration = Math.max(1, Math.round(Number(payload.durationMinutes) || 30));
  const burn = Math.max(0, Math.round(Number(payload.caloriesBurned) || 0));
  const source = sanitizeCellText_(payload.source || 'manual');
  const notes = sanitizeCellText_(payload.notes || '');
  const entryId = String(payload.entryId || '').trim() || Utilities.getUuid();

  let targetRow = -1;
  if (entryId && sheet.getLastRow() >= 2) {
    const idCol = sheet.getRange(2, 10, sheet.getLastRow() - 1, 1).getValues();
    for (let i = idCol.length - 1; i >= 0; i--) {
      if (String(idCol[i][0] || '').trim() === entryId) {
        targetRow = i + 2;
        break;
      }
    }
  }
  if (targetRow === -1) {
    targetRow = Math.max(2, sheet.getLastRow() + 1);
  }
  sheet
    .getRange(targetRow, 1, 1, 10)
    .setValues([
      [dateObj, 'workout', activity, duration, '', burn, false, source, notes, sanitizeCellText_(entryId)],
    ]);
  sheet.getRange(targetRow, 1).setNumberFormat('yyyy-mm-dd');

  SpreadsheetApp.flush();
  return jsonResponse_({ ok: true, tab: ACTIVITY_SHEET_NAME, row: targetRow });
}

function handleActivityDelete_(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
  const sheet = ss.getSheetByName(ACTIVITY_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) {
    return jsonResponse_({ ok: true, tab: ACTIVITY_SHEET_NAME, row: 0 });
  }

  const lastRow = sheet.getLastRow();
  const numCols = Math.max(10, sheet.getLastColumn());
  const rows = sheet.getRange(2, 1, lastRow - 1, numCols).getValues();
  const entryId = String(payload.entryId || '').trim();
  const targetDate = String(payload.date || '').trim();
  const targetAct = String(payload.activity || '').trim().toLowerCase();
  const targetDur = Math.round(Number(payload.durationMinutes) || 0);
  const targetBurn = Math.round(Number(payload.caloriesBurned) || 0);

  let matchedRow = -1;
  if (entryId && entryId.indexOf('sheet-act-') !== 0) {
    for (let i = rows.length - 1; i >= 0; i--) {
      if (String(rows[i][9] || '').trim() === entryId) {
        matchedRow = i + 2;
        break;
      }
    }
  }

  if (matchedRow === -1) {
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i];
      const rowIso =
        r[0] instanceof Date && !isNaN(r[0].getTime())
          ? Utilities.formatDate(r[0], tz, 'yyyy-MM-dd')
          : String(r[0] || '').trim();
      if (
        rowIso === targetDate &&
        String(r[1] || '').toLowerCase() === 'workout' &&
        String(r[2] || '').trim().toLowerCase() === targetAct &&
        Math.round(Number(r[3]) || 0) === targetDur &&
        Math.round(Number(r[5]) || 0) === targetBurn
      ) {
        matchedRow = i + 2;
        break;
      }
    }
  }

  if (matchedRow >= 2) {
    sheet.deleteRow(matchedRow);
    SpreadsheetApp.flush();
  }
  return jsonResponse_({ ok: true, tab: ACTIVITY_SHEET_NAME, row: matchedRow });
}

/* ==================== Medication / GLP-1 Log ==================== */

function getOrCreateMedicationSheet_(ss) {
  let sheet = ss.getSheetByName(MEDICATION_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(MEDICATION_SHEET_NAME);
    const headers = [
      'Date',
      'Time',
      'Medication',
      'Dose (mg)',
      'Injection Site',
      'Side Effects',
      'Food Noise (1-10)',
      'Notes',
      'Entry ID',
    ];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet
      .getRange(1, 1, 1, headers.length)
      .setFontWeight('bold')
      .setBackground('#3c5e8f')
      .setFontColor('#ffffff');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function findMedicationRow_(sheet, entryId) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2 || !entryId) return -1;
  const idCol = sheet.getRange(2, 9, lastRow - 1, 1).getValues();
  for (let i = idCol.length - 1; i >= 0; i--) {
    if (String(idCol[i][0] || '').trim() === entryId) return i + 2;
  }
  return -1;
}

function handleMedicationPost_(payload) {
  const medication = String(payload.medication || '').trim();
  if (!medication) {
    return jsonResponse_({ ok: false, error: 'Missing required field: medication' });
  }
  const doseMg = Number(payload.doseMg);
  if (!isFinite(doseMg) || doseMg <= 0) {
    return jsonResponse_({ ok: false, error: 'Invalid doseMg' });
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
  const sheet = getOrCreateMedicationSheet_(ss);
  const dateStr =
    String(payload.date || '').trim() || Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const dateObj = parseIsoDateLocal_(dateStr);
  const timeStr =
    String(payload.time || '').trim() || Utilities.formatDate(new Date(), tz, 'HH:mm');
  const entryId = String(payload.entryId || '').trim() || Utilities.getUuid();
  const sideEffects = Array.isArray(payload.sideEffects)
    ? payload.sideEffects.join(', ')
    : String(payload.sideEffects || '').trim();
  const foodNoise = Math.max(1, Math.min(10, Math.round(Number(payload.foodNoise) || 5)));
  const notes = String(payload.notes || '').trim();

  let targetRow = findMedicationRow_(sheet, entryId);
  if (targetRow === -1) {
    targetRow = Math.max(2, sheet.getLastRow() + 1);
  }
  sheet.getRange(targetRow, 1, 1, 9).setValues([
    [
      dateObj,
      sanitizeCellText_(timeStr),
      sanitizeCellText_(medication),
      doseMg,
      sanitizeCellText_(payload.site || ''),
      sanitizeCellText_(sideEffects),
      foodNoise,
      sanitizeCellText_(notes),
      sanitizeCellText_(entryId),
    ],
  ]);
  sheet.getRange(targetRow, 1).setNumberFormat('yyyy-mm-dd');
  SpreadsheetApp.flush();
  return jsonResponse_({ ok: true, tab: MEDICATION_SHEET_NAME, row: targetRow });
}

function handleMedicationDelete_(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
  const sheet = ss.getSheetByName(MEDICATION_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) {
    return jsonResponse_({ ok: true, tab: MEDICATION_SHEET_NAME, row: 0 });
  }

  const entryId = String(payload.entryId || '').trim();
  let matchedRow = findMedicationRow_(sheet, entryId);

  if (matchedRow === -1) {
    const lastRow = sheet.getLastRow();
    const rows = sheet.getRange(2, 1, lastRow - 1, 9).getValues();
    const targetDate = String(payload.date || '').trim();
    const targetMed = String(payload.medication || '').trim().toLowerCase();
    const targetDose = Number(payload.doseMg) || 0;
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i];
      const rowIso =
        r[0] instanceof Date && !isNaN(r[0].getTime())
          ? Utilities.formatDate(r[0], tz, 'yyyy-MM-dd')
          : String(r[0] || '').trim();
      if (
        rowIso === targetDate &&
        String(r[2] || '').trim().toLowerCase() === targetMed &&
        Math.abs((Number(r[3]) || 0) - targetDose) < 0.01
      ) {
        matchedRow = i + 2;
        break;
      }
    }
  }

  if (matchedRow >= 2) {
    sheet.deleteRow(matchedRow);
    SpreadsheetApp.flush();
  }
  return jsonResponse_({ ok: true, tab: MEDICATION_SHEET_NAME, row: matchedRow });
}

function readMedicationHistory_(ss, tz) {
  const appRows = readMedicationSheetRows_(ss, tz);
  const legacyRows = readLegacyMedicationRows_(ss, tz, appRows);
  const combined = appRows.slice();
  for (let i = 0; i < legacyRows.length; i++) {
    const lr = legacyRows[i];
    let dup = false;
    for (let j = 0; j < appRows.length; j++) {
      const ar = appRows[j];
      if (ar.entryId === lr.entryId) {
        dup = true;
        break;
      }
      if (Math.abs((ar.doseMg || 0) - (lr.doseMg || 0)) < 0.01) {
        const delta = medIsoDayDiff_(ar.date, lr.date);
        if (delta >= -1 && delta <= 6) {
          dup = true;
          break;
        }
      }
    }
    if (!dup) combined.push(lr);
  }
  combined.sort(function (a, b) {
    const c = String(b.date || '').localeCompare(String(a.date || ''));
    if (c !== 0) return c;
    return String(b.time || '').localeCompare(String(a.time || ''));
  });
  return combined;
}

function readMedicationSheetRows_(ss, tz) {
  const rowsOut = [];
  const sheet = ss.getSheetByName(MEDICATION_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) return rowsOut;
  const lastR = sheet.getLastRow();
  const startR = Math.max(2, lastR - 400);
  const rows = sheet.getRange(startR, 1, lastR - startR + 1, 9).getValues();
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    const medication = String(r[2] || '').trim();
    if (!medication) continue;
    const rawDate = r[0];
    const iso =
      rawDate instanceof Date && !isNaN(rawDate.getTime())
        ? Utilities.formatDate(rawDate, tz, 'yyyy-MM-dd')
        : String(rawDate || '').trim();
    if (!iso) continue;
    const rawTime = r[1];
    const timeStr =
      rawTime instanceof Date && !isNaN(rawTime.getTime())
        ? Utilities.formatDate(rawTime, tz, 'HH:mm')
        : String(rawTime || '').trim();
    rowsOut.push({
      row: startR + i,
      entryId: String(r[8] || '').trim() || 'sheet-med-' + (startR + i),
      date: iso,
      time: timeStr,
      medication: medication,
      doseMg: Math.max(0, round1_(r[3])),
      site: String(r[4] || '').trim(),
      sideEffects: String(r[5] || '').trim(),
      foodNoise: Math.max(1, Math.min(10, Math.round(Number(r[6]) || 5))),
      notes: String(r[7] || '').trim(),
    });
  }
  return rowsOut;
}

/* ---------- Legacy Retatrutide dose import (Dashboard weekly summaries + dose tables) ---------- */

const MED_MONTHS_ = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};
const MED_MONTH_RE_ = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
const MED_WEEKDAY_RE_ = '(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*\\.?';

function medPad2_(n) {
  return n < 10 ? '0' + n : String(n);
}

function medIsoFromYmd_(year, monthIndex, day) {
  const dt = new Date(Date.UTC(year, monthIndex, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== monthIndex ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return year + '-' + medPad2_(monthIndex + 1) + '-' + medPad2_(day);
}

function medIsoDayDiff_(aIso, bIso) {
  const a = Date.parse(String(aIso) + 'T00:00:00Z');
  const b = Date.parse(String(bIso) + 'T00:00:00Z');
  if (isNaN(a) || isNaN(b)) return 9999;
  return Math.round((a - b) / 86400000);
}

function medNearestYearIso_(monthIndex, day, refIso) {
  const refYear = Number(String(refIso || '').slice(0, 4)) || new Date().getFullYear();
  let bestIso = null;
  let bestDist = Infinity;
  for (let i = -1; i <= 1; i++) {
    const iso = medIsoFromYmd_(refYear + i, monthIndex, day);
    if (!iso) continue;
    const dist = Math.abs(medIsoDayDiff_(iso, refIso));
    if (dist < bestDist) {
      bestDist = dist;
      bestIso = iso;
    }
  }
  return bestIso;
}

function parseDoseNumber_(raw) {
  if (typeof raw === 'number') {
    return raw > 0 && raw <= 100 ? Math.round(raw * 100) / 100 : null;
  }
  const text = String(raw || '').trim();
  if (!text || /^(pending|—|-|n\/a|none)$/i.test(text)) return null;
  const m =
    text.match(/^(\d+(?:\.\d+)?)\s*mg\b/i) ||
    text.match(/^(\d+(?:\.\d+)?)$/) ||
    text.match(/(\d+(?:\.\d+)?)\s*mg\b/i);
  if (!m) return null;
  const mg = Number(m[1]);
  if (!isFinite(mg) || mg <= 0 || mg > 100) return null;
  return Math.round(mg * 100) / 100;
}

function resolveWeekStartFromLabel_(label, refIso) {
  const text = String(label || '').trim();
  const m = text.match(new RegExp('^Wk of\\s+' + MED_MONTH_RE_ + '\\s+(\\d{1,2})(?:,?\\s*(\\d{4}))?', 'i'));
  if (!m) return null;
  const mo = MED_MONTHS_[m[1].slice(0, 3).toLowerCase()];
  const day = Number(m[2]);
  if (mo === undefined || !day) return null;
  if (m[3]) return medIsoFromYmd_(Number(m[3]), mo, day);
  return medNearestYearIso_(mo, day, refIso);
}

function extractTakenDateFromNote_(note, weekStartIso) {
  const text = String(note || '');
  const taken = text.match(
    new RegExp(
      '\\btaken\\s+(?:on\\s+)?(?:' +
        MED_WEEKDAY_RE_ +
        ',?\\s+)?' +
        MED_MONTH_RE_ +
        ',?\\s+(\\d{1,2})\\b',
      'i'
    )
  );
  if (taken) {
    const mo = MED_MONTHS_[taken[1].slice(0, 3).toLowerCase()];
    const day = Number(taken[2]);
    if (mo !== undefined && day >= 1 && day <= 31) {
      const refYear = Number(String(weekStartIso).slice(0, 4));
      let bestIso = null;
      let bestDist = Infinity;
      for (let i = -1; i <= 1; i++) {
        const iso = medIsoFromYmd_(refYear + i, mo, day);
        if (!iso) continue;
        const dist = Math.abs(medIsoDayDiff_(iso, weekStartIso));
        if (dist < bestDist) {
          bestDist = dist;
          bestIso = iso;
        }
      }
      if (bestIso) {
        const delta = medIsoDayDiff_(bestIso, weekStartIso);
        if (delta >= -1 && delta <= 7) return bestIso;
      }
    }
  }
  const numeric = text.match(/\btaken\s+(?:on\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/i);
  if (numeric) {
    const mo = Number(numeric[1]) - 1;
    const day = Number(numeric[2]);
    let year = numeric[3] ? Number(numeric[3]) : Number(String(weekStartIso).slice(0, 4));
    if (year < 100) year += 2000;
    const iso = medIsoFromYmd_(year, mo, day);
    if (iso) {
      const delta = medIsoDayDiff_(iso, weekStartIso);
      if (delta >= -1 && delta <= 7) return iso;
    }
  }
  return null;
}

function parseFlexibleMedDate_(raw, tz, refIso) {
  if (raw instanceof Date && !isNaN(raw.getTime())) {
    return Utilities.formatDate(raw, tz, 'yyyy-MM-dd');
  }
  let s = String(raw || '').trim();
  if (!s) return null;
  s = s.replace(new RegExp('^' + MED_WEEKDAY_RE_ + ',?\\s+', 'i'), '');
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return medIsoFromYmd_(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (m) {
    const mo = Number(m[1]) - 1;
    const day = Number(m[2]);
    if (m[3]) {
      let year = Number(m[3]);
      if (year < 100) year += 2000;
      return medIsoFromYmd_(year, mo, day);
    }
    return medNearestYearIso_(mo, day, refIso);
  }
  m = s.match(
    new RegExp('^' + MED_MONTH_RE_ + '\\s+(\\d{1,2})(?:,?\\s*(\\d{4}))?', 'i')
  );
  if (m) {
    const mo = MED_MONTHS_[m[1].slice(0, 3).toLowerCase()];
    const day = Number(m[2]);
    if (mo === undefined) return null;
    if (m[3]) return medIsoFromYmd_(Number(m[3]), mo, day);
    return medNearestYearIso_(mo, day, refIso);
  }
  m = s.match(
    new RegExp('^(\\d{1,2})\\s+' + MED_MONTH_RE_ + '(?:,?\\s*(\\d{4}))?', 'i')
  );
  if (m) {
    const day = Number(m[1]);
    const mo = MED_MONTHS_[m[2].slice(0, 3).toLowerCase()];
    if (mo === undefined) return null;
    if (m[3]) return medIsoFromYmd_(Number(m[3]), mo, day);
    return medNearestYearIso_(mo, day, refIso);
  }
  return null;
}

function findMedDoseHeader_(row) {
  const cols = {
    date: -1,
    dose: -1,
    med: -1,
    site: -1,
    side: -1,
    noise: -1,
    notes: -1,
    status: -1,
  };
  let doseHasMg = false;
  for (let c = 0; c < row.length; c++) {
    const txt = String(row[c] || '').trim();
    if (!txt) continue;
    const low = txt.toLowerCase();
    if (cols.date === -1 && /^(date|day|injection date|shot date|week of)\b/.test(low)) {
      cols.date = c;
    } else if (
      low.indexOf('dose') !== -1 &&
      !/#|no\.?$|num|number|count|index|\bid\b|current|active|next|target|level/.test(low) &&
      txt.length <= 28
    ) {
      const hasMg = /\bmg\b/.test(low);
      if (cols.dose === -1 || (hasMg && !doseHasMg)) {
        cols.dose = c;
        doseHasMg = hasMg;
      }
    } else if (
      cols.med === -1 &&
      /(medication|\bmed\b|reta|tirzepatide|semaglutide|compound)/.test(low) &&
      txt.length <= 28
    ) {
      cols.med = c;
    } else if (cols.site === -1 && /(site|location)/.test(low) && txt.length <= 28) {
      cols.site = c;
    } else if (cols.side === -1 && /(side effect|symptom)/.test(low) && txt.length <= 28) {
      cols.side = c;
    } else if (cols.noise === -1 && /(food noise|noise|craving)/.test(low) && txt.length <= 28) {
      cols.noise = c;
    } else if (cols.status === -1 && /(status|taken|completed|state)/.test(low) && txt.length <= 28) {
      cols.status = c;
    } else if (cols.notes === -1 && /^(notes?|comments?)$/.test(low)) {
      cols.notes = c;
    }
  }
  if (cols.dose >= 0 && cols.date >= 0) return cols;
  return null;
}

function detectMedNameFromRows_(rows, headerRow, sheetName) {
  const re = /(retatrutide|tirzepatide|semaglutide|ozempic|mounjaro|zepbound|wegovy|saxenda|victoza)/i;
  for (let r = 0; r <= headerRow && r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      const m = String(rows[r][c] || '').match(re);
      if (m) {
        const key = m[1].toLowerCase();
        return key.charAt(0).toUpperCase() + key.slice(1);
      }
    }
  }
  const sn = String(sheetName || '').match(re);
  if (sn) {
    const key = sn[1].toLowerCase();
    return key.charAt(0).toUpperCase() + key.slice(1);
  }
  return 'Retatrutide';
}

function readLegacyMedicationRows_(ss, tz, appRows) {
  const out = [];
  const refIso = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const skipNames = {};
  skipNames[QUEUE_SHEET_NAME] = true;
  skipNames[LIFT_HISTORY_SHEET_NAME] = true;
  skipNames[DASHBOARD_SHEET_NAME] = true;
  skipNames[NUTRITION_SHEET_NAME] = true;
  skipNames[ACTIVITY_SHEET_NAME] = true;
  skipNames[MEDICATION_SHEET_NAME] = true;
  skipNames[SAVED_LIBRARY_SHEET_NAME] = true;

  // 1) Scan non-weekly tabs for a dedicated dose log table (Date + Dose columns).
  // Skip "Wk of ..." tabs because Dashboard weekly summaries already cover them and
  // calling getDisplayValues() across every weekly tab slows down Apps Script syncs.
  const sheets = ss.getSheets();
  for (let s = 0; s < sheets.length; s++) {
    const sh = sheets[s];
    const name = sh.getName();
    if (skipNames[name] || name.indexOf('Wk of ') === 0) continue;
    const lastRow = sh.getLastRow();
    if (lastRow < 2) continue;
    const maxRows = Math.min(lastRow, 120);
    const lastCol = Math.min(Math.max(sh.getLastColumn(), 1), 14);
    const values = sh.getRange(1, 1, maxRows, lastCol).getDisplayValues();
    for (let r = 0; r < values.length; r++) {
      const cols = findMedDoseHeader_(values[r]);
      if (!cols) continue;
      const fallbackMed = detectMedNameFromRows_(values, r, name);
      let emptyStreak = 0;
      for (let rr = r + 1; rr < values.length && rr <= r + 70; rr++) {
        const row = values[rr];
        let rowHasData = false;
        for (let c = 0; c < row.length; c++) {
          if (String(row[c] || '').trim()) {
            rowHasData = true;
            break;
          }
        }
        if (!rowHasData) {
          emptyStreak++;
          if (emptyStreak >= 3) break;
          continue;
        }
        emptyStreak = 0;
        if (cols.status >= 0) {
          const st = String(row[cols.status] || '').trim().toLowerCase();
          if (/^(pending|planned|scheduled|upcoming|skipped|cancelled|canceled|no|false|tbd)$/.test(st)) {
            continue;
          }
        }
        const dateIso = parseFlexibleMedDate_(row[cols.date], tz, refIso);
        const doseMg = parseDoseNumber_(row[cols.dose]);
        if (!dateIso || dateIso > refIso || doseMg === null || doseMg > 25) continue;
        let med = cols.med >= 0 ? String(row[cols.med] || '').trim() : '';
        if (!med) med = fallbackMed;
        const site = cols.site >= 0 ? String(row[cols.site] || '').trim() : '';
        const side = cols.side >= 0 ? String(row[cols.side] || '').trim() : '';
        const noiseRaw = cols.noise >= 0 ? Number(row[cols.noise]) : NaN;
        const foodNoise = isFinite(noiseRaw) && noiseRaw > 0 ? Math.max(1, Math.min(10, Math.round(noiseRaw))) : 0;
        const notes = cols.notes >= 0 ? String(row[cols.notes] || '').trim() : '';
        out.push({
          entryId: 'sheet-legacy-' + dateIso + '-' + doseMg,
          date: dateIso,
          time: '',
          medication: med,
          doseMg: doseMg,
          site: site,
          sideEffects: side,
          foodNoise: foodNoise,
          notes: notes,
        });
      }
      break; // only first dose table per tab
    }
  }

  // 2) Dashboard weekly overview Reta dose summaries ("1.50 mg (+1.0 mg)" etc.).
  const dash = ss.getSheetByName(DASHBOARD_SHEET_NAME);
  if (dash && dash.getLastRow() >= 12) {
    const weekRows = dash.getRange('B12:J24').getDisplayValues();
    for (let i = 0; i < weekRows.length; i++) {
      const label = String(weekRows[i][0] || '').trim();
      if (label.indexOf('Wk of ') !== 0) continue;
      const retaDose = String(weekRows[i][1] || '').trim();
      const doseMg = parseDoseNumber_(retaDose);
      if (doseMg === null) continue;
      const weekStartIso = resolveWeekStartFromLabel_(label, refIso);
      if (!weekStartIso) continue;
      const dateIso = extractTakenDateFromNote_(retaDose, weekStartIso) || weekStartIso;
      if (dateIso > refIso || doseMg > 25) continue;

      // Skip if this week/dose is already covered by a scanned table, the app log, or a prior summary.
      let covered = false;
      for (let a = 0; a < appRows.length; a++) {
        if (
          Math.abs((appRows[a].doseMg || 0) - doseMg) < 0.01 &&
          medIsoDayDiff_(appRows[a].date, weekStartIso) >= 0 &&
          medIsoDayDiff_(appRows[a].date, weekStartIso) <= 6
        ) {
          covered = true;
          break;
        }
      }
      if (!covered) {
        for (let o = 0; o < out.length; o++) {
          if (
            Math.abs((out[o].doseMg || 0) - doseMg) < 0.01 &&
            medIsoDayDiff_(out[o].date, weekStartIso) >= 0 &&
            medIsoDayDiff_(out[o].date, weekStartIso) <= 6
          ) {
            covered = true;
            break;
          }
        }
      }
      if (covered) continue;
      out.push({
        entryId: 'sheet-legacy-summary-' + dateIso + '-' + doseMg,
        date: dateIso,
        time: '',
        medication: 'Retatrutide',
        doseMg: doseMg,
        site: '',
        sideEffects: '',
        foodNoise: 0,
        notes: 'Imported from Dashboard (' + label + '): ' + retaDose,
      });
    }
  }

  return out;
}

function readLatestWeight_(ss, tz) {
  return scanWorkbookWeeks_(ss, tz).latestWeight;
}

function readTodayActivity_(ss, tz) {
  const sheet = ss.getSheetByName(ACTIVITY_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) {
    return { todaySteps: null, todayActivities: [] };
  }

  const todayIso = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const numCols = Math.max(10, sheet.getLastColumn());
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, numCols).getValues();
  let todaySteps = null;
  const todayActivities = [];

  for (let i = 0; i < rows.length; i++) {
    const raw = rows[i][0];
    const iso =
      raw instanceof Date && !isNaN(raw.getTime())
        ? Utilities.formatDate(raw, tz, 'yyyy-MM-dd')
        : String(raw || '').trim();
    if (iso !== todayIso) continue;

    const kind = String(rows[i][1] || '').toLowerCase();
    if (kind === 'steps') {
      todaySteps = {
        date: iso,
        steps: Math.round(Number(rows[i][4]) || 0),
        caloriesBurned: Math.round(Number(rows[i][5]) || 0),
      };
    } else if (kind === 'workout') {
      todayActivities.push({
        entryId: String(rows[i][9] || '').trim() || undefined,
        row: i + 2,
        date: iso,
        activity: String(rows[i][2] || 'Workout').trim(),
        durationMinutes: Math.round(Number(rows[i][3]) || 0),
        caloriesBurned: Math.round(Number(rows[i][5]) || 0),
        source: String(rows[i][7] || 'manual').trim(),
      });
    }
  }

  return { todaySteps: todaySteps, todayActivities: todayActivities };
}

/* ==================== Saved Meals & Custom Barcodes Cloud Sync ==================== */

function getOrCreateSavedLibrarySheet_(ss) {
  let sheet = ss.getSheetByName(SAVED_LIBRARY_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SAVED_LIBRARY_SHEET_NAME);
    const headers = ['Kind', 'Key', 'Name', 'UpdatedAt', 'JsonPayload'];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet
      .getRange(1, 1, 1, headers.length)
      .setFontWeight('bold')
      .setBackground('#3c5e8f')
      .setFontColor('#ffffff');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function readSavedLibrary_(ss) {
  const sheet = ss.getSheetByName(SAVED_LIBRARY_SHEET_NAME);
  const defaultTargets = {
    calorieTarget: DEFAULT_CALORIE_TARGET,
    proteinTarget: DEFAULT_PROTEIN_TARGET,
  };
  if (!sheet || sheet.getLastRow() < 2) {
    return { savedMeals: [], customBarcodes: {}, targets: defaultTargets };
  }

  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues();
  const savedMeals = [];
  const customBarcodes = {};
  let targets = defaultTargets;

  for (let i = 0; i < rows.length; i++) {
    const kind = String(rows[i][0] || '').trim();
    const key = String(rows[i][1] || '').trim();
    const rawJson = String(rows[i][4] || '').trim();
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson);
      if (kind === 'meal' && parsed && parsed.name) {
        savedMeals.push(parsed);
      } else if (kind === 'barcode' && key && parsed && parsed.barcode) {
        customBarcodes[key] = parsed;
      } else if (kind === 'settings' && key === 'targets' && parsed) {
        targets = {
          calorieTarget:
            Number(parsed.calorieTarget) >= 500
              ? Math.round(Number(parsed.calorieTarget))
              : DEFAULT_CALORIE_TARGET,
          proteinTarget:
            Number(parsed.proteinTarget) >= 20
              ? Math.round(Number(parsed.proteinTarget))
              : DEFAULT_PROTEIN_TARGET,
        };
      }
    } catch (e) {
      // Ignore malformed rows
    }
  }

  return { savedMeals: savedMeals, customBarcodes: customBarcodes, targets: targets };
}

function readSyncedTargets_(ss) {
  return readSavedLibrary_(ss).targets;
}

function handleSyncLibraryPost_(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = getOrCreateSavedLibrarySheet_(ss);
  const meals = Array.isArray(payload.savedMeals) ? payload.savedMeals : [];
  const barcodesObj =
    payload.customBarcodes && typeof payload.customBarcodes === 'object'
      ? payload.customBarcodes
      : {};

  const existingTargets = readSyncedTargets_(ss);
  const incomingTargets =
    payload.targets && typeof payload.targets === 'object'
      ? {
          calorieTarget:
            Number(payload.targets.calorieTarget) >= 500
              ? Math.round(Number(payload.targets.calorieTarget))
              : existingTargets.calorieTarget,
          proteinTarget:
            Number(payload.targets.proteinTarget) >= 20
              ? Math.round(Number(payload.targets.proteinTarget))
              : existingTargets.proteinTarget,
        }
      : existingTargets;

  const nowIso = new Date().toISOString();
  const outRows = [];

  for (let i = 0; i < meals.length; i++) {
    const m = meals[i];
    if (!m || !m.name) continue;
    outRows.push([
      'meal',
      sanitizeCellText_(m.id || m.name),
      sanitizeCellText_(m.name),
      sanitizeCellText_(m.lastUsedAt || m.createdAt || nowIso),
      JSON.stringify(m),
    ]);
  }

  const codes = Object.keys(barcodesObj);
  for (let c = 0; c < codes.length; c++) {
    const code = codes[c];
    const prod = barcodesObj[code];
    if (!prod || !prod.barcode) continue;
    outRows.push([
      'barcode',
      sanitizeCellText_(code),
      sanitizeCellText_(prod.name || code),
      nowIso,
      JSON.stringify(prod),
    ]);
  }

  outRows.push(['settings', 'targets', 'Daily Targets', nowIso, JSON.stringify(incomingTargets)]);

  if (sheet.getLastRow() >= 2) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).clearContent();
  }
  if (outRows.length > 0) {
    sheet.getRange(2, 1, outRows.length, 5).setValues(outRows);
  }

  SpreadsheetApp.flush();
  return jsonResponse_({ ok: true, tab: SAVED_LIBRARY_SHEET_NAME, row: outRows.length });
}

/* ==================== Full Multi-Day History Reader ==================== */

function readMultiDayHistory_(ss, tz, precomputedWeekScan) {
  const meals = [];
  const nutSheet = ss.getSheetByName(NUTRITION_SHEET_NAME);
  if (nutSheet && nutSheet.getLastRow() >= 2) {
    const lastR = nutSheet.getLastRow();
    const startR = Math.max(2, lastR - 350);
    const numCols = Math.max(14, nutSheet.getLastColumn());
    const rows = nutSheet.getRange(startR, 1, lastR - startR + 1, numCols).getValues();
    let backfilledMealIds = false;
    const idColValues = [];

    for (let idx = 0; idx < rows.length; idx++) {
      const existingId = String(rows[idx][11] || '').trim();
      const hasFood = Boolean(String(rows[idx][3] || '').trim());
      if (!existingId && hasFood) {
        const generated = Utilities.getUuid();
        rows[idx][11] = generated;
        idColValues.push([generated]);
        backfilledMealIds = true;
      } else {
        idColValues.push([existingId]);
      }
    }
    if (backfilledMealIds) {
      const bfLock = LockService.getScriptLock();
      if (bfLock.tryLock(2500)) {
        try {
          if (nutSheet.getLastRow() === lastR) {
            nutSheet.getRange(startR, 12, idColValues.length, 1).setValues(idColValues);
          }
        } catch (e) {
          // Read-only fallback if script lacks edit lock during GET
        } finally {
          bfLock.releaseLock();
        }
      }
    }

    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i];
      const foodName = String(r[3] || '').trim();
      if (!foodName) continue;
      const rawDate = r[0];
      const iso =
        rawDate instanceof Date && !isNaN(rawDate.getTime())
          ? Utilities.formatDate(rawDate, tz, 'yyyy-MM-dd')
          : String(rawDate || '').trim();
      if (!iso) continue;
      const rawTime = r[1];
      const timeStr =
        rawTime instanceof Date && !isNaN(rawTime.getTime())
          ? Utilities.formatDate(rawTime, tz, 'h:mm a')
          : String(rawTime || '').trim();
      meals.push({
        row: startR + i,
        entryId: String(r[11] || '').trim() || 'sheet-meal-' + (startR + i),
        date: iso,
        time: timeStr,
        meal: String(r[2] || 'Snack').trim(),
        name: foodName,
        calories: Math.round(Number(r[4]) || 0),
        protein: round1_(r[5]),
        carbs: round1_(r[6]),
        fat: round1_(r[7]),
        servingLabel: String(r[8] || '1 serving').trim(),
        source: String(r[9] || 'manual').trim(),
        notes: String(r[10] || '').trim(),
        fiber: round1_(r[12]),
        sodium: Math.round(Number(r[13]) || 0),
      });
    }
  }

  const steps = [];
  const activities = [];
  const actSheet = ss.getSheetByName(ACTIVITY_SHEET_NAME);
  if (actSheet && actSheet.getLastRow() >= 2) {
    const lastR = actSheet.getLastRow();
    const startR = Math.max(2, lastR - 300);
    const numCols = Math.max(10, actSheet.getLastColumn());
    const rows = actSheet.getRange(startR, 1, lastR - startR + 1, numCols).getValues();
    let backfilledActIds = false;
    const actIdCol = [];

    for (let idx = 0; idx < rows.length; idx++) {
      const existingId = String(rows[idx][9] || '').trim();
      const kindCheck = String(rows[idx][1] || '').toLowerCase();
      if (!existingId && kindCheck === 'workout') {
        const generated = Utilities.getUuid();
        rows[idx][9] = generated;
        actIdCol.push([generated]);
        backfilledActIds = true;
      } else {
        actIdCol.push([existingId]);
      }
    }
    if (backfilledActIds) {
      const bfLock = LockService.getScriptLock();
      if (bfLock.tryLock(2500)) {
        try {
          if (actSheet.getLastRow() === lastR) {
            actSheet.getRange(startR, 10, actIdCol.length, 1).setValues(actIdCol);
          }
        } catch (e) {
          // Ignore read-only fallback
        } finally {
          bfLock.releaseLock();
        }
      }
    }

    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i];
      const rawDate = r[0];
      const iso =
        rawDate instanceof Date && !isNaN(rawDate.getTime())
          ? Utilities.formatDate(rawDate, tz, 'yyyy-MM-dd')
          : String(rawDate || '').trim();
      if (!iso) continue;
      const kind = String(r[1] || '').toLowerCase();
      if (kind === 'steps') {
        steps.push({
          date: iso,
          steps: Math.round(Number(r[4]) || 0),
          caloriesBurned: Math.round(Number(r[5]) || 0),
        });
      } else if (kind === 'workout') {
        activities.push({
          row: startR + i,
          entryId: String(r[9] || '').trim() || 'sheet-act-' + (startR + i),
          date: iso,
          activity: String(r[2] || 'Workout').trim(),
          durationMinutes: Math.round(Number(r[3]) || 0),
          caloriesBurned: Math.round(Number(r[5]) || 0),
          source: String(r[7] || 'manual').trim(),
          notes: String(r[8] || '').trim(),
        });
      }
    }
  }

  const weekData = precomputedWeekScan || scanWorkbookWeeks_(ss, tz);

  return {
    meals: meals,
    lifts: weekData.lifts,
    weights: weekData.weights,
    steps: steps,
    activities: activities,
    medications: readMedicationHistory_(ss, tz),
  };
}
