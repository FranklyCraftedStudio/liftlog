# LiftLog

LiftLog is a local-first, installable PWA for lifting, nutrition, body-weight tracking and GLP-1 medication logging. It syncs to a Google Sheet through an Apps Script Web App, and can also run entirely in a local mock mode with `localStorage` when no API URL is configured.

## Features

### Lifting
- **Sunday Setup / Weekly Queue** — plan the week's muscle-group split and get a day-by-day active queue.
- **Live Workout Logging** — log sets/reps/weight/RIR with rest timer, plate calculator, and personal-record detection.
- **Double Progression** — the queue card suggests the next target (add reps first, then add weight at the top of the rep range), and can prefill the set form.
- **Workout Templates, Streak** and **Session History**.

### Nutrition
- **Log Food card** — photo AI, barcode scan (ZXing WASM), food search, and natural-language describe actions together in one card.
- **Drag to reorder cards** — hold the grip handle on any card (or long-press the card body) and drag up/down to arrange your own layout. Works for queue workout cards, meal/workout entries, Nutrition sections, Stats cards and session log cards; layouts are saved locally per device.
- **Per-meal protein chips** to anchor protein across Breakfast / Lunch / Dinner / Snack.
- **Hydration, fiber and sodium** tracking with daily targets.
- **Copy a day or single meal** from yesterday/previous day, or copy a past day's meals to today.
- Optional fiber/sodium fields on manual meals, saved in backups and synced to the sheet.

### Insights & Health
- **Weekly Check-In** — a MacroFactor-style weekly review that summarises logged days, average intake, protein hit rate and weight trend, and suggests calorie/protein adjustments you can apply with one tap.
- **Adaptive TDEE** — estimates maintenance calories from intake vs. smoothed weight trend while skipping partial/incomplete days.
- **Muscle Preservation dashboard** — score based on protein, training stimulus, weight-loss rate and recent lifting.
- **Per-exercise progress chart** — estimated 1RM trend over recent sessions.
- **GLP-1 / Medication tracker** (enable in Settings → Medication) — dose log, injection-site rotation, estimated active-level curve, food-noise journal, side-effect tracking, and a copyable / printable PDF summary for your clinician. Not medical advice. **Existing doses are imported automatically**: the app parses the Dashboard's weekly `Reta Dose` summaries (works even before redeploying `Code.gs`), and the updated script also scans any tab with a `Date` + `Dose` table and the app's `Medication_Log` sheet. Imported doses can be deleted without being re-imported.

### Platform
- Installable PWA with manifest shortcuts (Workout, Nutrition, Stats) and Web Share Target support (sharing text to LiftLog opens the meal description flow).
- Full backup export/import (schema v4), offline queue with retry, and settings sync to Google Sheets.
- **API secret** — optional shared secret to lock down the Apps Script endpoint. Reads are sent via `POST { action: "fetch" }` so the secret is not placed in URLs; legacy `GET ?token=` remains supported.

## Getting Started

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (default `http://localhost:5173`). With no API URL configured, LiftLog runs in local mock mode — no Google account is required to try it.

### Production build

```bash
npm run build   # runs tests, TypeScript check, and Vite PWA production build
npm run preview # serve the production build locally
```

### Quality checks

```bash
npm test
npm run lint
npx tsc --noEmit
```

Format files with Prettier via `npm run format` (config in `.prettierrc.json`).

## Google Sheets backend

1. Create a Google Sheet and open **Extensions → Apps Script**.
2. Paste `google-apps-script/Code.gs` into the script editor and save.
3. Run `setupLiftLogTabs()` once to authorise and create the tabs (`Nutrition_Log`, `Activity_Log`, `Medication_Log`, `Saved_Library`, plus the lifting tabs).
4. Deploy as a **Web App** (execute as yourself, accessible to anyone with the link).
5. (Recommended) Store an API secret: in Apps Script **Project Settings → Script properties**, add `LIFTLOG_API_SECRET` with a long random value. Enter the same value in LiftLog **Settings → API Secret**.
6. Paste the `/exec` Web App URL into LiftLog **Settings → API URL** and tap **Test Connection**.

The script handles:

- `GET` or `POST { action: "fetch" }` — returns queue, exercises, stats, saved library, history and medication log.
- `POST` with `type: "nutrition" | "weight" | "steps" | "activity" | "medication" | "delete_meal" | "delete_weight" | "delete_activity" | "delete_medication" | "queue" | "set_edit" | "misc"` — writes to the matching tab.

## Project structure

```
src/
  App.tsx                 App shell, state, sync, handlers
  components/             Views & sheets (QueueCard, NutritionView, StatsView, MedicationTracker, …)
  hooks/useBackup.ts      Backup export/import
  services/api.ts         Apps Script API client (POST fetch w/ GET fallback)
  services/nutrition.ts   Barcode lookup, OpenFoodFacts/USDA helpers
  utils/tdee.ts           Adaptive TDEE, starter targets, weekly check-in
  utils/progression.ts    Double-progression engine
  utils/medication.ts     GLP-1 level curve, site rotation, report text
  utils/bodycomp.ts       Per-meal protein, hydration, muscle preservation
  utils/pr.ts             PR detection, 1RM, plate math, exercise history
  utils/storage.ts        localStorage persistence
google-apps-script/Code.gs  Google Apps Script backend
tests/liftlog.test.ts       Unit tests (node:test + tsx strip types)
```

## Privacy

All health and nutrition data stays in your browser (`localStorage`) unless you configure a Google Sheet URL. Backups are exported as JSON on-device. Medication estimates are approximations for personal tracking and are **not medical advice** — confirm dosing and side effects with your prescriber.
