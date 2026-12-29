package com.franklycrafted.liftlog;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Build;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

@CapacitorPlugin(
    name = "LiftLogNative",
    permissions = {
        @Permission(
            alias = "activity",
            strings = { Manifest.permission.ACTIVITY_RECOGNITION }
        ),
        @Permission(
            alias = "healthSteps",
            strings = { HealthConnectStepsHelper.PERMISSION_READ_STEPS }
        ),
        @Permission(
            alias = "notifications",
            strings = { Manifest.permission.POST_NOTIFICATIONS }
        )
    }
)
public class LiftLogNativePlugin extends Plugin {

    public static volatile boolean isAppForeground = false;

    private static final int REST_ALARM_REQUEST_CODE = 4042;
    private static final long REST_ALARM_WINDOW_MS = 1500L;

    private SensorManager sensorManager;
    private SensorEventListener liveStepListener;
    private int lastEmittedSteps = -1;
    private int lastWidgetRefreshSteps = -1;

    @Override
    public void load() {
        super.load();
        isAppForeground = true;
        StepTracker.scheduleMidnightRollover(getContext());
        startLiveStepListenerIfPermitted();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        isAppForeground = true;
        clearRestNotification(getContext());
        StepTracker.scheduleMidnightRollover(getContext());
        startLiveStepListenerIfPermitted();
    }

    @Override
    protected void handleOnPause() {
        isAppForeground = false;
        stopLiveStepListener();
        super.handleOnPause();
    }

    @Override
    protected void handleOnDestroy() {
        isAppForeground = false;
        stopLiveStepListener();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getHealthStatus(PluginCall call) {
        Context context = getContext();
        JSObject res = new JSObject();
        res.put("supported", HealthConnectStepsHelper.isSupported(context));
        res.put("healthPermissionGranted", HealthConnectStepsHelper.hasReadStepsPermission(context));
        res.put("samsungHealthInstalled", HealthConnectStepsHelper.isSamsungHealthInstalled(context));
        res.put("activityPermissionGranted", StepTracker.hasStepPermission(context));
        call.resolve(res);
    }

    @PluginMethod
    public void connectSamsungHealth(PluginCall call) {
        Context context = getContext();
        if (!HealthConnectStepsHelper.isSupported(context)) {
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("granted", false);
            res.put("reason", "unsupported_android_version");
            res.put("samsungHealthInstalled", HealthConnectStepsHelper.isSamsungHealthInstalled(context));
            call.resolve(res);
            return;
        }

        if (HealthConnectStepsHelper.hasReadStepsPermission(context)) {
            resolveConnectedHealthSteps(call);
            return;
        }

        requestPermissionForAlias("healthSteps", call, "healthStepsPermsCallback");
    }

    @PermissionCallback
    private void healthStepsPermsCallback(PluginCall call) {
        Context context = getContext();
        if (HealthConnectStepsHelper.hasReadStepsPermission(context)) {
            resolveConnectedHealthSteps(call);
            return;
        }

        boolean openedSettings = HealthConnectStepsHelper.openHealthConnectPermissions(context);
        JSObject res = new JSObject();
        res.put("ok", false);
        res.put("granted", false);
        res.put("openedSettings", openedSettings);
        res.put("samsungHealthInstalled", HealthConnectStepsHelper.isSamsungHealthInstalled(context));
        call.resolve(res);
    }

    private void resolveConnectedHealthSteps(PluginCall call) {
        Context context = getContext();
        String today = StepTracker.getTodayIso();
        boolean shealthInstalled = HealthConnectStepsHelper.isSamsungHealthInstalled(context);
        HealthConnectStepsHelper.readStepsForDate(context, today, result -> {
            if (result.available && result.steps > 0) {
                updateWidgetStepsIfHigher(context, today, result.steps);
            }
            JSObject res = new JSObject();
            res.put("ok", result.available);
            res.put("granted", true);
            res.put("steps", result.steps);
            res.put("date", result.date);
            res.put("source", result.source);
            res.put("samsungHealthInstalled", shealthInstalled);
            if (result.error != null) {
                res.put("error", result.error);
            }
            call.resolve(res);
        });
    }

    @PluginMethod
    public void openHealthConnectSettings(PluginCall call) {
        boolean opened = HealthConnectStepsHelper.openHealthConnectPermissions(getContext());
        JSObject res = new JSObject();
        res.put("ok", opened);
        call.resolve(res);
    }

    @PluginMethod
    public void openSamsungHealth(PluginCall call) {
        boolean opened = HealthConnectStepsHelper.openSamsungHealth(getContext());
        JSObject res = new JSObject();
        res.put("ok", opened);
        call.resolve(res);
    }

    @PluginMethod
    public void getStepsHistory(PluginCall call) {
        Context context = getContext();
        int days = Math.max(1, Math.min(14, call.getInt("days", 7)));
        if (!HealthConnectStepsHelper.hasReadStepsPermission(context)) {
            JSObject res = new JSObject();
            res.put("available", false);
            res.put("days", new JSArray());
            call.resolve(res);
            return;
        }

        HealthConnectStepsHelper.readStepsHistory(context, days, (available, list) -> {
            JSArray arr = new JSArray();
            for (HealthConnectStepsHelper.DayStepResult item : list) {
                JSObject obj = new JSObject();
                obj.put("date", item.date);
                obj.put("steps", item.steps);
                obj.put("source", item.source);
                obj.put("available", item.available);
                arr.put(obj);
            }
            JSObject res = new JSObject();
            res.put("available", available);
            res.put("days", arr);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void getSteps(PluginCall call) {
        Context context = getContext();
        String today = StepTracker.getTodayIso();
        String targetDate = call.getString("date", today);
        if (targetDate == null || targetDate.trim().isEmpty()) {
            targetDate = today;
        }
        boolean isToday = today.equals(targetDate);
        boolean promptPermission = call.getBoolean("promptPermission", true);
        boolean shealthInstalled = HealthConnectStepsHelper.isSamsungHealthInstalled(context);

        if (HealthConnectStepsHelper.isSupported(context)) {
            if (HealthConnectStepsHelper.hasReadStepsPermission(context)) {
                readHealthConnectWithFallback(call, targetDate, isToday, promptPermission, shealthInstalled);
                return;
            }

            if (!isToday) {
                if (promptPermission) {
                    requestPermissionForAlias("healthSteps", call, "getStepsHealthPermsCallback");
                } else {
                    JSObject res = new JSObject();
                    res.put("available", false);
                    res.put("permissionDenied", true);
                    res.put("needsHealthConnect", true);
                    res.put("healthConnectGranted", false);
                    res.put("samsungHealthInstalled", shealthInstalled);
                    res.put("date", targetDate);
                    res.put("steps", 0);
                    call.resolve(res);
                }
                return;
            }

            if (promptPermission) {
                requestPermissionForAlias("healthSteps", call, "getStepsHealthPermsCallback");
                return;
            }

            // Silent background/resume check without Health Connect granted: use hardware pedometer fallback
            if (StepTracker.hasStepPermission(context)) {
                startLiveStepListenerIfPermitted();
                StepTracker.sampleOnce(context, 2500L, snapshot -> {
                    JSObject res = toJSObject(snapshot);
                    res.put("healthConnectGranted", false);
                    res.put("samsungHealthInstalled", shealthInstalled);
                    call.resolve(res);
                });
            } else {
                JSObject res = new JSObject();
                res.put("available", false);
                res.put("permissionDenied", true);
                res.put("needsHealthConnect", true);
                res.put("healthConnectGranted", false);
                res.put("samsungHealthInstalled", shealthInstalled);
                res.put("date", targetDate);
                res.put("steps", 0);
                call.resolve(res);
            }
            return;
        }

        // Pre-Android 14 fallback: hardware pedometer for today only
        if (!isToday) {
            JSObject res = new JSObject();
            res.put("available", false);
            res.put("date", targetDate);
            res.put("steps", 0);
            call.resolve(res);
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            if (getPermissionState("activity") != PermissionState.GRANTED) {
                if (promptPermission) {
                    requestPermissionForAlias("activity", call, "activityPermsCallback");
                } else {
                    JSObject res = new JSObject();
                    res.put("available", false);
                    res.put("permissionDenied", true);
                    res.put("steps", 0);
                    call.resolve(res);
                }
                return;
            }
        }
        startLiveStepListenerIfPermitted();
        StepTracker.sampleOnce(context, 2500L, snapshot -> call.resolve(toJSObject(snapshot)));
    }

    @PermissionCallback
    private void getStepsHealthPermsCallback(PluginCall call) {
        Context context = getContext();
        String today = StepTracker.getTodayIso();
        String targetDate = call.getString("date", today);
        if (targetDate == null || targetDate.trim().isEmpty()) {
            targetDate = today;
        }
        boolean isToday = today.equals(targetDate);
        boolean shealthInstalled = HealthConnectStepsHelper.isSamsungHealthInstalled(context);

        if (HealthConnectStepsHelper.hasReadStepsPermission(context)) {
            readHealthConnectWithFallback(call, targetDate, isToday, true, shealthInstalled);
            return;
        }

        if (!isToday) {
            JSObject res = new JSObject();
            res.put("available", false);
            res.put("permissionDenied", true);
            res.put("needsHealthConnect", true);
            res.put("healthConnectGranted", false);
            res.put("samsungHealthInstalled", shealthInstalled);
            res.put("date", targetDate);
            res.put("steps", 0);
            call.resolve(res);
            return;
        }

        // Fall back to hardware pedometer if user declined Health Connect
        if (StepTracker.hasStepPermission(context)) {
            startLiveStepListenerIfPermitted();
            StepTracker.sampleOnce(context, 2500L, snapshot -> {
                JSObject res = toJSObject(snapshot);
                res.put("healthConnectGranted", false);
                res.put("samsungHealthInstalled", shealthInstalled);
                call.resolve(res);
            });
        } else {
            JSObject res = new JSObject();
            res.put("available", false);
            res.put("permissionDenied", true);
            res.put("needsHealthConnect", true);
            res.put("healthConnectGranted", false);
            res.put("samsungHealthInstalled", shealthInstalled);
            res.put("date", targetDate);
            res.put("steps", 0);
            call.resolve(res);
        }
    }

    private void readHealthConnectWithFallback(
        PluginCall call,
        String targetDate,
        boolean isToday,
        boolean promptPermission,
        boolean shealthInstalled
    ) {
        Context context = getContext();
        HealthConnectStepsHelper.readStepsForDate(context, targetDate, result -> {
            if (result.available && (result.steps > 0 || !isToday)) {
                if (isToday && result.steps > 0) {
                    updateWidgetStepsIfHigher(context, targetDate, result.steps);
                }
                JSObject res = new JSObject();
                res.put("available", true);
                res.put("steps", result.steps);
                res.put("date", result.date);
                res.put("source", result.source);
                res.put("healthConnectGranted", true);
                res.put("samsungHealthInstalled", shealthInstalled);
                call.resolve(res);
                return;
            }

            // Today returned 0 from Health Connect (Samsung Health sync may not be enabled yet):
            // try hardware pedometer fallback so steps still track if available.
            if (isToday && StepTracker.hasStepPermission(context)) {
                startLiveStepListenerIfPermitted();
                StepTracker.sampleOnce(context, 2000L, snapshot -> {
                    JSObject res = toJSObject(snapshot);
                    res.put("healthConnectGranted", true);
                    res.put("healthConnectZero", true);
                    res.put("samsungHealthInstalled", shealthInstalled);
                    call.resolve(res);
                });
                return;
            }

            JSObject res = new JSObject();
            res.put("available", result.available);
            res.put("steps", 0);
            res.put("date", targetDate);
            res.put("source", result.source);
            res.put("healthConnectGranted", true);
            res.put("healthConnectZero", true);
            res.put("samsungHealthInstalled", shealthInstalled);
            if (!result.available && !promptPermission && result.error != null) {
                res.put("error", result.error);
            }
            call.resolve(res);
        });
    }

    private void updateWidgetStepsIfHigher(Context context, String today, int steps) {
        if (steps <= 0) return;
        SharedPreferences widgetPrefs =
            context.getSharedPreferences(LiftLogWidgetProvider.WIDGET_PREFS, Context.MODE_PRIVATE);
        String widgetDate = widgetPrefs.getString("date", "");
        if (!widgetDate.isEmpty() && !today.equals(widgetDate)) {
            widgetPrefs.edit()
                .putString("date", today)
                .putInt("caloriesFood", 0)
                .putInt("protein", 0)
                .putInt("workoutBurn", 0)
                .putInt("steps", steps)
                .apply();
            LiftLogWidgetProvider.updateAllWidgets(context);
        } else if (steps > widgetPrefs.getInt("steps", 0)) {
            widgetPrefs.edit()
                .putString("date", today)
                .putInt("steps", steps)
                .apply();
            LiftLogWidgetProvider.updateAllWidgets(context);
        }
    }

    @PermissionCallback
    private void activityPermsCallback(PluginCall call) {
        if (getPermissionState("activity") == PermissionState.GRANTED) {
            startLiveStepListenerIfPermitted();
            StepTracker.sampleOnce(
                getContext(),
                2500L,
                snapshot -> call.resolve(toJSObject(snapshot))
            );
        } else {
            JSObject res = new JSObject();
            res.put("available", false);
            res.put("permissionDenied", true);
            res.put("steps", 0);
            call.resolve(res);
        }
    }

    @PluginMethod
    public void scheduleRestNotification(PluginCall call) {
        double endTimeDouble = call.getDouble("endTimeMs", 0.0);
        long endTimeMs = Math.round(endTimeDouble);
        boolean soundEnabled = call.getBoolean("soundEnabled", true);
        boolean hapticsEnabled = call.getBoolean("hapticsEnabled", true);

        if (endTimeMs <= System.currentTimeMillis()) {
            JSObject res = new JSObject();
            res.put("ok", true);
            call.resolve(res);
            return;
        }

        scheduleRestAlarm(getContext(), endTimeMs, soundEnabled, hapticsEnabled);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (getPermissionState("notifications") == PermissionState.PROMPT) {
                requestPermissionForAlias("notifications", call, "notificationsPermsCallback");
                return;
            }
        }

        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    @PermissionCallback
    private void notificationsPermsCallback(PluginCall call) {
        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    @PluginMethod
    public void cancelRestNotification(PluginCall call) {
        Context context = getContext();
        cancelRestAlarm(context);
        clearRestNotification(context);
        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    private void scheduleRestAlarm(
        Context context,
        long endTimeMs,
        boolean soundEnabled,
        boolean hapticsEnabled
    ) {
        try {
            Context appContext = context.getApplicationContext();
            cancelRestAlarm(appContext);
            clearRestNotification(appContext);

            AlarmManager alarmManager =
                (AlarmManager) appContext.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager == null) {
                return;
            }

            Intent intent = new Intent(appContext, RestTimerReceiver.class);
            intent.setAction(RestTimerReceiver.ACTION_REST_TIMER_DONE);
            intent.putExtra(RestTimerReceiver.EXTRA_SOUND_ENABLED, soundEnabled);
            intent.putExtra(RestTimerReceiver.EXTRA_HAPTICS_ENABLED, hapticsEnabled);

            PendingIntent pendingIntent = PendingIntent.getBroadcast(
                appContext,
                REST_ALARM_REQUEST_CODE,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );

            alarmManager.setWindow(
                AlarmManager.RTC_WAKEUP,
                endTimeMs,
                REST_ALARM_WINDOW_MS,
                pendingIntent
            );
        } catch (Exception ignored) {
            // Never crash app lifecycle on alarm errors
        }
    }

    private void cancelRestAlarm(Context context) {
        try {
            Context appContext = context.getApplicationContext();
            AlarmManager alarmManager =
                (AlarmManager) appContext.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager == null) {
                return;
            }
            Intent intent = new Intent(appContext, RestTimerReceiver.class);
            intent.setAction(RestTimerReceiver.ACTION_REST_TIMER_DONE);
            PendingIntent pendingIntent = PendingIntent.getBroadcast(
                appContext,
                REST_ALARM_REQUEST_CODE,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            alarmManager.cancel(pendingIntent);
        } catch (Exception ignored) {
            // No-op
        }
    }

    private void clearRestNotification(Context context) {
        try {
            NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.cancel(RestTimerReceiver.NOTIFICATION_ID);
            }
        } catch (Exception ignored) {
            // No-op
        }
    }

    private void startLiveStepListenerIfPermitted() {
        if (liveStepListener != null) {
            return;
        }
        Context context = getContext();
        if (context == null || !StepTracker.hasStepPermission(context)) {
            return;
        }
        SensorManager manager = (SensorManager) context.getSystemService(Context.SENSOR_SERVICE);
        if (manager == null) {
            return;
        }
        Sensor stepSensor = manager.getDefaultSensor(Sensor.TYPE_STEP_COUNTER);
        if (stepSensor == null) {
            return;
        }

        final Context appContext = context.getApplicationContext();
        SensorEventListener listener = new SensorEventListener() {
            @Override
            public void onSensorChanged(SensorEvent event) {
                if (event == null || event.values == null || event.values.length == 0) {
                    return;
                }
                int rawBootSteps = Math.round(event.values[0]);
                StepTracker.StepSnapshot snapshot = StepTracker.recordRawSteps(appContext, rawBootSteps);

                if (snapshot.steps != lastEmittedSteps) {
                    lastEmittedSteps = snapshot.steps;
                    notifyListeners("stepsUpdated", toJSObject(snapshot));
                }

                if (
                    lastWidgetRefreshSteps < 0 ||
                    Math.abs(snapshot.steps - lastWidgetRefreshSteps) >= 50
                ) {
                    lastWidgetRefreshSteps = snapshot.steps;
                    LiftLogWidgetProvider.updateAllWidgets(appContext);
                }
            }

            @Override
            public void onAccuracyChanged(Sensor sensor, int accuracy) {
                // No-op
            }
        };

        try {
            boolean registered =
                manager.registerListener(listener, stepSensor, SensorManager.SENSOR_DELAY_NORMAL);
            if (registered) {
                sensorManager = manager;
                liveStepListener = listener;
            }
        } catch (Exception ignored) {
            sensorManager = null;
            liveStepListener = null;
        }
    }

    private void stopLiveStepListener() {
        if (sensorManager != null && liveStepListener != null) {
            try {
                sensorManager.unregisterListener(liveStepListener);
            } catch (Exception ignored) {
                // No-op
            }
        }
        liveStepListener = null;
    }

    private JSObject toJSObject(StepTracker.StepSnapshot snapshot) {
        JSObject res = new JSObject();
        res.put("available", snapshot.available);
        res.put("steps", snapshot.steps);
        res.put("rawBootSteps", snapshot.rawBootSteps);
        res.put("date", snapshot.date);
        res.put("source", snapshot.source);
        if ("permission_denied".equals(snapshot.source)) {
            res.put("permissionDenied", true);
        }
        return res;
    }

    @PluginMethod
    public void updateWidget(PluginCall call) {
        Context context = getContext();
        SharedPreferences prefs = context.getSharedPreferences(
            LiftLogWidgetProvider.WIDGET_PREFS,
            Context.MODE_PRIVATE
        );

        String timeNow = new SimpleDateFormat("h:mm a", Locale.US).format(new Date());
        String date = call.getString("date", StepTracker.getTodayIso());
        float weightLb = call.getFloat("weightLb", 202.5f);

        prefs.edit()
            .putString("date", date)
            .putInt("caloriesLeft", call.getInt("caloriesLeft", 2200))
            .putInt("caloriesGoal", call.getInt("caloriesGoal", 2200))
            .putInt("caloriesFood", call.getInt("caloriesFood", 0))
            .putInt("caloriesBurn", call.getInt("caloriesBurn", 0))
            .putInt("workoutBurn", call.getInt("workoutBurn", 0))
            .putInt("protein", call.getInt("protein", 0))
            .putInt("proteinGoal", call.getInt("proteinGoal", 150))
            .putInt("steps", call.getInt("steps", 0))
            .putFloat("weightLb", weightLb)
            .putString("weight", call.getString("weight", "—"))
            .putString("updatedAt", timeNow)
            .apply();

        LiftLogWidgetProvider.updateAllWidgets(context);
        StepTracker.scheduleMidnightRollover(context);

        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }
}
