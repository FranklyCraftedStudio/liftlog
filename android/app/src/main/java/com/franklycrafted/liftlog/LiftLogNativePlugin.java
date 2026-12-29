package com.franklycrafted.liftlog;

import android.Manifest;
import android.content.Context;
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
        )
    }
)
public class LiftLogNativePlugin extends Plugin {

    private SensorManager sensorManager;
    private SensorEventListener liveStepListener;
    private int lastEmittedSteps = -1;
    private int lastWidgetRefreshSteps = -1;

    @Override
    public void load() {
        super.load();
        StepTracker.scheduleMidnightRollover(getContext());
        startLiveStepListenerIfPermitted();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        StepTracker.scheduleMidnightRollover(getContext());
        startLiveStepListenerIfPermitted();
    }

    @Override
    protected void handleOnPause() {
        stopLiveStepListener();
        super.handleOnPause();
    }

    @Override
    protected void handleOnDestroy() {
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

        prefs.edit()
            .putInt("caloriesLeft", call.getInt("caloriesLeft", 2200))
            .putInt("caloriesGoal", call.getInt("caloriesGoal", 2200))
            .putInt("caloriesFood", call.getInt("caloriesFood", 0))
            .putInt("caloriesBurn", call.getInt("caloriesBurn", 0))
            .putInt("protein", call.getInt("protein", 0))
            .putInt("proteinGoal", call.getInt("proteinGoal", 150))
            .putInt("steps", call.getInt("steps", 0))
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
