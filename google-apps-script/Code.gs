/**
 * LiftLog <-> Master Workout & Retatrutide Tracker
 * Google Apps Script Web App API (doGet & doPost)
 *
 * Tabs used:
 * - Active_Queue: Cols A:H -> ID | Date | Muscle Group | Exercise | Target Sets | Target Reps | Target Weight | Notes
 * - Wk of MMM D (e.g. "Wk of Dec 27"):
 *     Row 8 headers (B:J): Date | Muscle Group | Exercise | Sets | Reps | Weight (lb) | Volume (lb) | RIR / Effort | Notes
 *     Rows 9..45: Lifting Log entries (Col H already holds Volume formula — preserved!)
 *     Row 46: Total row
 * - Lift History: Col A unique exercises (plus all "Wk of ..." tabs scanned for completeness)
 */

const QUEUE_SHEET_NAME = 'Active_Queue';
const LIFT_HISTORY_SHEET_NAME = 'Lift History';
const NUTRITION_SHEET_NAME = 'Nutrition_Log';
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function doGet() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const tz = ss.getSpreadsheetTimeZone();
    const queue = readActiveQueue_(ss, tz);
    const exercises = readAllExercises_(ss, queue);
    return jsonResponse_({ queue, exercises });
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
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const rawBody = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const payload = JSON.parse(rawBody);

    // Route Nutrition / Calorie logs to the Nutrition_Log tab
    if (String(payload.type || '').toLowerCase() === 'nutrition') {
      return handleNutritionPost_(payload);
    }

    const exercise = String(payload.exercise || '').trim();
    if (!exercise) {
      return jsonResponse_({ ok: false, error: 'Missing required field: exercise' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const tz = ss.getSpreadsheetTimeZone();
    const dateStr = String(payload.date || '').trim() || Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
    const dateObj = parseIsoDateLocal_(dateStr);

    const muscleGroup = String(payload.muscleGroup || 'Other').trim();
    const sets = Number(payload.sets) || 0;
    const reps = Number(payload.reps) || 0;
    const weight = Number(payload.weight) || 0;
    const rir = payload.rir !== undefined && payload.rir !== null ? String(payload.rir).trim() : '';
    const notes = payload.notes !== undefined && payload.notes !== null ? String(payload.notes).trim() : '';
    const queueId = String(payload.queueId || '').trim();

    // 1. Resolve Sunday-start weekly tab (e.g. "Wk of Dec 27")
    const tabName = getWeeklyTabName_(dateObj);
    const weekSheet = ss.getSheetByName(tabName);
    if (!weekSheet) {
      return jsonResponse_({
        ok: false,
        error: 'Weekly tab "' + tabName + '" was not found in this spreadsheet.',
      });
    }

    // 2. Find first empty Lifting Log row (between row 9 and the "Total" row)
    const targetRow = findOrInsertNextLiftRow_(weekSheet);

    // 3. Write B:G (Date, Muscle Group, Exercise, Sets, Reps, Weight)
    //    Write real Date object in Col B so ISNUMBER() formulas on Dashboard & Lift History work!
    weekSheet.getRange(targetRow, 2, 1, 6).setValues([[dateObj, muscleGroup, exercise, sets, reps, weight]]);
    weekSheet.getRange(targetRow, 2).setNumberFormat('yyyy-mm-dd');

    // Preserve Col H Volume formula (or restore if empty)
    const volCell = weekSheet.getRange(targetRow, 8);
    if (!volCell.getFormula()) {
      volCell
        .setFormula('=IF(AND(ISNUMBER(E' + targetRow + '),ISNUMBER(F' + targetRow + '),ISNUMBER(G' + targetRow + ')),E' + targetRow + '*F' + targetRow + '*G' + targetRow + ',"—")')
        .setNumberFormat('#,##0');
    }

    // Write I:J (RIR / Effort, Notes)
    weekSheet.getRange(targetRow, 9, 1, 2).setValues([[rir, notes]]);

    // 4. Remove completed item from Active_Queue if queueId was provided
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

/* ==================== Helpers ==================== */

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
      id: String(row[0] || ('Q-' + (i + 1))).trim(),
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

function readAllExercises_(ss, queue) {
  const set = {};

  // Include Lift History Col A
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

  // Also scan Col D of every "Wk of ..." sheet so brand-new exercises appear immediately
  const sheets = ss.getSheets();
  for (let s = 0; s < sheets.length; s++) {
    const sh = sheets[s];
    if (sh.getName().indexOf('Wk of ') !== 0) continue;
    const totalRow = findTotalRow_(sh);
    const numRows = totalRow - 9;
    if (numRows <= 0) continue;

    const exVals = sh.getRange(9, 4, numRows, 1).getValues();
    for (let r = 0; r < exVals.length; r++) {
      const name = String(exVals[r][0] || '').trim();
      if (name && name !== 'Exercise' && name !== '—') {
        set[name] = true;
      }
    }
  }

  // Include queued exercises
  for (let q = 0; q < queue.length; q++) {
    if (queue[q].exercise) set[queue[q].exercise] = true;
  }

  return Object.keys(set).sort(function (a, b) {
    return a.localeCompare(b);
  });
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

  // All lifting rows before Total are full -> insert one row right above Total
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
  const parts = iso.split('-');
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

function getWeeklyTabName_(dateObj) {
  const sunday = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
  sunday.setDate(sunday.getDate() - sunday.getDay());
  return 'Wk of ' + MONTHS_SHORT[sunday.getMonth()] + ' ' + sunday.getDate();
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function handleNutritionPost_(payload) {
  const name = String(payload.name || '').trim();
  if (!name) {
    return jsonResponse_({ ok: false, error: 'Missing required field: name' });
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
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
    ];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet
      .getRange(1, 1, 1, headers.length)
      .setFontWeight('bold')
      .setBackground('#3c5e8f')
      .setFontColor('#ffffff');
    sheet.setFrozenRows(1);
  }

  const dateStr =
    String(payload.date || '').trim() || Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const dateObj = parseIsoDateLocal_(dateStr);
  const timeStr =
    String(payload.time || '').trim() || Utilities.formatDate(new Date(), tz, 'h:mm a');

  const nextRow = Math.max(2, sheet.getLastRow() + 1);
  sheet.getRange(nextRow, 1, 1, 11).setValues([
    [
      dateObj,
      timeStr,
      String(payload.meal || 'Snack').trim(),
      name,
      Number(payload.calories) || 0,
      Number(payload.protein) || 0,
      Number(payload.carbs) || 0,
      Number(payload.fat) || 0,
      String(payload.servingLabel || '1 serving').trim(),
      String(payload.source || 'manual').trim(),
      String(payload.notes || '').trim(),
    ],
  ]);
  sheet.getRange(nextRow, 1).setNumberFormat('yyyy-mm-dd');

  SpreadsheetApp.flush();
  return jsonResponse_({ ok: true, tab: NUTRITION_SHEET_NAME, row: nextRow });
}
