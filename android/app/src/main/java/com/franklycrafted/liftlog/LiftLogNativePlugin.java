package com.franklycrafted.liftlog;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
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
            alias = "healthStepsBg",
            strings = {
                HealthConnectStepsHelper.PERMISSION_READ_STEPS,
                HealthConnectStepsHelper.PERMISSION_READ_HEALTH_BACKGROUND
            }
        ),
        @Permission(
            alias = "notifications",
            strings = { Manifest.permission.POST_NOTIFICATIONS }
        )
    }
)
public class LiftLogNativePlugin extends Plugin {

    public static volatile boolean isAppForeground = false;
    private static volatile LiftLogNativePlugin activeInstance = null;
    private static volatile String pendingWidgetAction = null;

    private SensorManager sensorManager;
    private SensorEventListener liveStepListener;
    private int lastEmittedSteps = -1;
    private int lastWidgetRefreshSteps = -1;

    public static void deliverWidgetQuickAction(String action) {
        if (action == null || action.isEmpty()) {
            return;
        }
        LiftLogNativePlugin inst = activeInstance;
        if (inst != null && isAppForeground) {
            JSObject payload = new JSObject();
            payload.put("action", action);
            inst.notifyListeners("widgetQuickAction", payload);
        } else {
            pendingWidgetAction = action;
        }
    }

    public static void deliverRestTimerAction(String action, long endTimeMs) {
        LiftLogNativePlugin inst = activeInstance;
        if (inst != null) {
            JSObject payload = new JSObject();
            payload.put("action", action);
            if (endTimeMs > 0L) {
                payload.put("endTimeMs", (double) endTimeMs);
            }
            inst.notifyListeners("restTimerAction", payload);
        }
    }

    @Override
    public void load() {
        super.load();
        activeInstance = this;
        isAppForeground = true;
        StepTracker.scheduleMidnightRollover(getContext());
        startLiveStepListenerIfPermitted();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        activeInstance = this;
        isAppForeground = true;
        RestTimerReceiver.clearCompletedAlertNotification(getContext());
        StepTracker.scheduleMidnightRollover(getContext());
        startLiveStepListenerIfPermitted();

        if (pendingWidgetAction != null) {
            String act = pendingWidgetAction;
            pendingWidgetAction = null;
            JSObject payload = new JSObject();
            payload.put("action", act);
            notifyListeners("widgetQuickAction", payload);
        }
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
        if (activeInstance == this) {
            activeInstance = null;
        }
        stopLiveStepListener();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getHealthStatus(PluginCall call) {
        Context context = getContext();
        JSObject res = new JSObject();
        res.put("supported", HealthConnectStepsHelper.isSupported(context));
        res.put("healthPermissionGranted", HealthConnectStepsHelper.hasReadStepsPermission(context));
        res.put(
            "backgroundPermissionGranted",
            HealthConnectStepsHelper.hasBackgroundReadPermission(context)
        );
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

        if (
            HealthConnectStepsHelper.hasReadStepsPermission(context) &&
            HealthConnectStepsHelper.hasBackgroundReadPermission(context)
        ) {
            resolveConnectedHealthSteps(call);
            return;
        }

        String permAlias = Build.VERSION.SDK_INT >= 35 ? "healthStepsBg" : "healthSteps";
        requestPermissionForAlias(permAlias, call, "healthStepsPermsCallback");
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

            String permAlias = Build.VERSION.SDK_INT >= 35 ? "healthStepsBg" : "healthSteps";
            if (!isToday) {
                if (promptPermission) {
                    requestPermissionForAlias(permAlias, call, "getStepsHealthPermsCallback");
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
                requestPermissionForAlias(permAlias, call, "getStepsHealthPermsCallback");
                return;
            }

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
        String exerciseName = call.getString("exerciseName", "");

        if (endTimeMs <= System.currentTimeMillis()) {
            JSObject res = new JSObject();
            res.put("ok", true);
            call.resolve(res);
            return;
        }

        RestTimerReceiver.scheduleAlarmAndOngoingNotification(
            getContext(),
            endTimeMs,
            soundEnabled,
            hapticsEnabled,
            exerciseName
        );

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            PermissionState state = getPermissionState("notifications");
            if (
                state == PermissionState.PROMPT ||
                state == PermissionState.PROMPT_WITH_RATIONALE
            ) {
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
        Context context = getContext();
        SharedPreferences prefs =
            context.getSharedPreferences(RestTimerReceiver.REST_PREFS, Context.MODE_PRIVATE);
        long activeEnd = prefs.getLong("activeEndTimeMs", 0L);
        if (activeEnd > System.currentTimeMillis()) {
            RestTimerReceiver.scheduleAlarmAndOngoingNotification(
                context,
                activeEnd,
                prefs.getBoolean("soundEnabled", true),
                prefs.getBoolean("hapticsEnabled", true),
                prefs.getString("exerciseName", "")
            );
        }
        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    @PluginMethod
    public void cancelRestNotification(PluginCall call) {
        RestTimerReceiver.cancelAll(getContext());
        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    @PluginMethod
    public void consumePendingActions(PluginCall call) {
        Context context = getContext();
        JSObject res = new JSObject();

        if (pendingWidgetAction != null) {
            res.put("widgetAction", pendingWidgetAction);
            pendingWidgetAction = null;
        }

        SharedPreferences restPrefs =
            context.getSharedPreferences(RestTimerReceiver.REST_PREFS, Context.MODE_PRIVATE);
        boolean restSkipped = restPrefs.getBoolean("pendingSkipped", false);
        long updatedEnd = restPrefs.getLong("pendingUpdatedEndTimeMs", 0L);
        if (restSkipped || updatedEnd > 0L) {
            restPrefs.edit()
                .remove("pendingSkipped")
                .remove("pendingUpdatedEndTimeMs")
                .apply();
            if (restSkipped) {
                res.put("restSkipped", true);
            } else if (updatedEnd > 0L) {
                res.put("restEndTimeMs", (double) updatedEnd);
            }
        }

        call.resolve(res);
    }

    @PluginMethod
    public void exportBackupJson(PluginCall call) {
        String rawFilename = call.getString("filename", "liftlog-backup.json");
        String content = call.getString("content", "");
        if (content == null || content.isEmpty()) {
            JSObject res = new JSObject();
            res.put("ok", false);
            call.resolve(res);
            return;
        }

        String safeName = (rawFilename != null ? rawFilename : "liftlog-backup.json")
            .replaceAll("[^a-zA-Z0-9._-]", "_");
        if (!safeName.endsWith(".json")) {
            safeName = safeName + ".json";
        }

        try {
            Context context = getContext();
            File outFile = new File(context.getCacheDir(), safeName);
            try (FileOutputStream fos = new FileOutputStream(outFile, false)) {
                fos.write(content.getBytes(StandardCharsets.UTF_8));
                fos.flush();
            }

            Uri uri = FileProvider.getUriForFile(
                context,
                context.getPackageName() + ".fileprovider",
                outFile
            );

            Intent shareIntent = new Intent(Intent.ACTION_SEND);
            shareIntent.setType("application/json");
            shareIntent.putExtra(Intent.EXTRA_STREAM, uri);
            shareIntent.putExtra(Intent.EXTRA_SUBJECT, safeName);
            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            Intent chooser = Intent.createChooser(shareIntent, "Save or Share LiftLog Backup");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(chooser);

            JSObject res = new JSObject();
            res.put("ok", true);
            call.resolve(res);
        } catch (Exception e) {
            JSObject res = new JSObject();
            res.put("ok", false);
            call.resolve(res);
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
        float weightLb = call.getFloat("weightLb", 180f);
        int roundedProtein = Math.round(call.getFloat("protein", 0f));

        prefs.edit()
            .putString("date", date)
            .putInt("caloriesLeft", call.getInt("caloriesLeft", 2200))
            .putInt("caloriesGoal", call.getInt("caloriesGoal", 2200))
            .putInt("caloriesFood", call.getInt("caloriesFood", 0))
            .putInt("caloriesBurn", call.getInt("caloriesBurn", 0))
            .putInt("workoutBurn", call.getInt("workoutBurn", 0))
            .putInt("protein", roundedProtein)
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
