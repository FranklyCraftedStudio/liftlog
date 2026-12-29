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
    public void getSteps(PluginCall call) {
        boolean promptPermission = call.getBoolean("promptPermission", true);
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
        StepTracker.sampleOnce(getContext(), 2500L, snapshot -> call.resolve(toJSObject(snapshot)));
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
