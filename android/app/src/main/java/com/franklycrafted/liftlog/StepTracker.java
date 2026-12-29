package com.franklycrafted.liftlog;

import android.Manifest;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import androidx.core.content.ContextCompat;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

public final class StepTracker {

    public static final String ACTION_MIDNIGHT_ROLLOVER =
        "com.franklycrafted.liftlog.ACTION_MIDNIGHT_STEP_ROLLOVER";

    private static final String STEP_PREFS = "liftlog_step_prefs";
    private static final String KEY_BASELINE_DATE = "baseline_date";
    private static final String KEY_BASELINE_RAW = "baseline_raw";
    private static final String KEY_CARRYOVER_STEPS = "carryover_steps";
    private static final String KEY_LAST_TODAY_STEPS = "last_today_steps";
    private static final String KEY_LAST_RAW_STEPS = "last_raw_steps";
    private static final String KEY_LAST_RAW_EPOCH_MS = "last_raw_epoch_ms";

    private static final long SIX_HOURS_MS = 6L * 60L * 60L * 1000L;
    private static final long ROLLOVER_WINDOW_MS = 5L * 60L * 1000L;

    public static final class StepSnapshot {
        public final boolean available;
        public final int steps;
        public final int rawBootSteps;
        public final String date;
        public final String source;

        public StepSnapshot(
            boolean available,
            int steps,
            int rawBootSteps,
            String date,
            String source
        ) {
            this.available = available;
            this.steps = steps;
            this.rawBootSteps = rawBootSteps;
            this.date = date;
            this.source = source;
        }
    }

    public interface StepCallback {
        void onResult(StepSnapshot snapshot);
    }

    private StepTracker() {}

    public static String getTodayIso() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
    }

    private static long getStartOfTodayMs() {
        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.HOUR_OF_DAY, 0);
        cal.set(Calendar.MINUTE, 0);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        return cal.getTimeInMillis();
    }

    private static long getNextMidnightMs() {
        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.HOUR_OF_DAY, 0);
        cal.set(Calendar.MINUTE, 0);
        cal.set(Calendar.SECOND, 5);
        cal.set(Calendar.MILLISECOND, 0);
        cal.add(Calendar.DAY_OF_YEAR, 1);
        return cal.getTimeInMillis();
    }

    public static boolean hasStepPermission(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            return true;
        }
        return (
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACTIVITY_RECOGNITION) ==
            PackageManager.PERMISSION_GRANTED
        );
    }

    public static boolean hasStepSensor(Context context) {
        SensorManager sensorManager =
            (SensorManager) context.getSystemService(Context.SENSOR_SERVICE);
        if (sensorManager == null) {
            return false;
        }
        return sensorManager.getDefaultSensor(Sensor.TYPE_STEP_COUNTER) != null;
    }

    public static synchronized StepSnapshot recordRawSteps(Context context, int rawBootSteps) {
        String today = getTodayIso();
        long startOfTodayMs = getStartOfTodayMs();
        long nowMs = System.currentTimeMillis();
        long bootTimeMs = nowMs - SystemClock.elapsedRealtime();

        SharedPreferences prefs =
            context.getSharedPreferences(STEP_PREFS, Context.MODE_PRIVATE);
        String savedDate = prefs.getString(KEY_BASELINE_DATE, "");
        int savedBaseline = prefs.getInt(KEY_BASELINE_RAW, -1);
        int savedCarryover = prefs.getInt(KEY_CARRYOVER_STEPS, 0);
        int lastTodaySteps = prefs.getInt(KEY_LAST_TODAY_STEPS, 0);
        int lastRaw = prefs.getInt(KEY_LAST_RAW_STEPS, -1);
        long lastRawEpochMs = prefs.getLong(KEY_LAST_RAW_EPOCH_MS, 0L);

        int carryover;
        int newBaseline;
        int todaySteps;

        if (today.equals(savedDate)) {
            boolean rebooted =
                (lastRaw >= 0 && rawBootSteps < lastRaw) ||
                (savedBaseline >= 0 && rawBootSteps < savedBaseline);
            if (rebooted) {
                carryover = Math.max(savedCarryover, lastTodaySteps);
                newBaseline = (bootTimeMs >= startOfTodayMs) ? 0 : rawBootSteps;
            } else if (savedBaseline < 0) {
                carryover = savedCarryover;
                newBaseline = (bootTimeMs >= startOfTodayMs) ? 0 : rawBootSteps;
            } else {
                carryover = savedCarryover;
                newBaseline = savedBaseline;
            }
            todaySteps = carryover + Math.max(0, rawBootSteps - newBaseline);
        } else {
            carryover = 0;
            if (bootTimeMs >= startOfTodayMs) {
                // Device booted today, so all steps since boot belong to today.
                newBaseline = 0;
            } else if (
                lastRaw >= 0 &&
                rawBootSteps >= lastRaw &&
                lastRawEpochMs >= (startOfTodayMs - SIX_HOURS_MS)
            ) {
                // Carry from the last recent reading near midnight so morning steps aren't wiped.
                newBaseline = lastRaw;
            } else {
                newBaseline = rawBootSteps;
            }
            todaySteps = Math.max(0, rawBootSteps - newBaseline);
        }

        prefs.edit()
            .putString(KEY_BASELINE_DATE, today)
            .putInt(KEY_BASELINE_RAW, newBaseline)
            .putInt(KEY_CARRYOVER_STEPS, carryover)
            .putInt(KEY_LAST_TODAY_STEPS, todaySteps)
            .putInt(KEY_LAST_RAW_STEPS, rawBootSteps)
            .putLong(KEY_LAST_RAW_EPOCH_MS, nowMs)
            .apply();

        SharedPreferences widgetPrefs =
            context.getSharedPreferences(LiftLogWidgetProvider.WIDGET_PREFS, Context.MODE_PRIVATE);
        String widgetDate = widgetPrefs.getString("date", "");
        if (!widgetDate.isEmpty() && !today.equals(widgetDate)) {
            widgetPrefs.edit()
                .putString("date", today)
                .putInt("caloriesFood", 0)
                .putInt("protein", 0)
                .putInt("workoutBurn", 0)
                .putInt("steps", Math.max(0, todaySteps))
                .apply();
        } else if (todaySteps > 0) {
            int existingSteps = widgetPrefs.getInt("steps", 0);
            if (todaySteps > existingSteps) {
                widgetPrefs.edit()
                    .putString("date", today)
                    .putInt("steps", todaySteps)
                    .apply();
            }
        }

        return new StepSnapshot(true, todaySteps, rawBootSteps, today, "hardware_pedometer");
    }

    public static synchronized StepSnapshot getCachedTodaySnapshot(Context context) {
        String today = getTodayIso();
        SharedPreferences prefs =
            context.getSharedPreferences(STEP_PREFS, Context.MODE_PRIVATE);
        String savedDate = prefs.getString(KEY_BASELINE_DATE, "");
        int cached = today.equals(savedDate) ? prefs.getInt(KEY_LAST_TODAY_STEPS, 0) : 0;
        int lastRaw = prefs.getInt(KEY_LAST_RAW_STEPS, 0);
        return new StepSnapshot(true, cached, lastRaw, today, "hardware_pedometer_cached");
    }

    public static void sampleOnce(Context context, long timeoutMs, StepCallback callback) {
        Context appContext = context.getApplicationContext();
        scheduleMidnightRollover(appContext);

        if (!hasStepPermission(appContext)) {
            callback.onResult(new StepSnapshot(false, 0, 0, getTodayIso(), "permission_denied"));
            return;
        }

        SensorManager sensorManager =
            (SensorManager) appContext.getSystemService(Context.SENSOR_SERVICE);
        if (sensorManager == null) {
            callback.onResult(new StepSnapshot(false, 0, 0, getTodayIso(), "unavailable"));
            return;
        }

        Sensor stepSensor = sensorManager.getDefaultSensor(Sensor.TYPE_STEP_COUNTER);
        if (stepSensor == null) {
            callback.onResult(new StepSnapshot(false, 0, 0, getTodayIso(), "unavailable"));
            return;
        }

        final Handler handler = new Handler(Looper.getMainLooper());
        final boolean[] resolved = { false };

        final SensorEventListener listener = new SensorEventListener() {
            @Override
            public void onSensorChanged(SensorEvent event) {
                if (resolved[0] || event == null || event.values == null || event.values.length == 0) {
                    return;
                }
                resolved[0] = true;
                sensorManager.unregisterListener(this);
                int rawBootSteps = Math.round(event.values[0]);
                StepSnapshot snapshot = recordRawSteps(appContext, rawBootSteps);
                callback.onResult(snapshot);
            }

            @Override
            public void onAccuracyChanged(Sensor sensor, int accuracy) {
                // No-op
            }
        };

        try {
            boolean registered =
                sensorManager.registerListener(listener, stepSensor, SensorManager.SENSOR_DELAY_FASTEST, handler);
            if (!registered) {
                resolved[0] = true;
                callback.onResult(getCachedTodaySnapshot(appContext));
                return;
            }
        } catch (Exception ignored) {
            resolved[0] = true;
            callback.onResult(getCachedTodaySnapshot(appContext));
            return;
        }

        handler.postDelayed(() -> {
            if (!resolved[0]) {
                resolved[0] = true;
                sensorManager.unregisterListener(listener);
                callback.onResult(getCachedTodaySnapshot(appContext));
            }
        }, Math.max(250L, timeoutMs));
    }

    public static void scheduleMidnightRollover(Context context) {
        try {
            Context appContext = context.getApplicationContext();
            AlarmManager alarmManager =
                (AlarmManager) appContext.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager == null) {
                return;
            }
            Intent intent = new Intent(appContext, StepRolloverReceiver.class);
            intent.setAction(ACTION_MIDNIGHT_ROLLOVER);
            PendingIntent pendingIntent = PendingIntent.getBroadcast(
                appContext,
                4041,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            long nextMidnightMs = getNextMidnightMs();
            alarmManager.setWindow(
                AlarmManager.RTC,
                nextMidnightMs,
                ROLLOVER_WINDOW_MS,
                pendingIntent
            );
        } catch (Exception ignored) {
            // Best-effort scheduling; never crash app lifecycle.
        }
    }
}
