package com.franklycrafted.liftlog;

import android.Manifest;
import android.content.Context;
import android.content.SharedPreferences;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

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

    private static final String STEP_PREFS = "liftlog_step_prefs";
    private static final String KEY_BASELINE_DATE = "baseline_date";
    private static final String KEY_BASELINE_RAW = "baseline_raw";
    private static final String KEY_LAST_TODAY_STEPS = "last_today_steps";

    @PluginMethod
    public void getSteps(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            if (getPermissionState("activity") != PermissionState.GRANTED) {
                requestPermissionForAlias("activity", call, "activityPermsCallback");
                return;
            }
        }
        readHardwareStepCounter(call);
    }

    @PermissionCallback
    private void activityPermsCallback(PluginCall call) {
        if (getPermissionState("activity") == PermissionState.GRANTED) {
            readHardwareStepCounter(call);
        } else {
            JSObject res = new JSObject();
            res.put("available", false);
            res.put("permissionDenied", true);
            res.put("steps", 0);
            call.resolve(res);
        }
    }

    private void readHardwareStepCounter(PluginCall call) {
        Context context = getContext();
        SensorManager sensorManager = (SensorManager) context.getSystemService(Context.SENSOR_SERVICE);
        if (sensorManager == null) {
            resolveUnavailable(call);
            return;
        }

        Sensor stepSensor = sensorManager.getDefaultSensor(Sensor.TYPE_STEP_COUNTER);
        if (stepSensor == null) {
            resolveUnavailable(call);
            return;
        }

        final String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
        final SharedPreferences prefs = context.getSharedPreferences(STEP_PREFS, Context.MODE_PRIVATE);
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
                String savedDate = prefs.getString(KEY_BASELINE_DATE, "");
                int savedBaseline = prefs.getInt(KEY_BASELINE_RAW, -1);

                int todaySteps;
                if (!today.equals(savedDate) || savedBaseline < 0 || rawBootSteps < savedBaseline) {
                    // First reading of the day or after a device reboot
                    prefs.edit()
                        .putString(KEY_BASELINE_DATE, today)
                        .putInt(KEY_BASELINE_RAW, rawBootSteps)
                        .putInt(KEY_LAST_TODAY_STEPS, 0)
                        .apply();
                    todaySteps = 0;
                } else {
                    todaySteps = Math.max(0, rawBootSteps - savedBaseline);
                    prefs.edit().putInt(KEY_LAST_TODAY_STEPS, todaySteps).apply();
                }

                JSObject res = new JSObject();
                res.put("available", true);
                res.put("steps", todaySteps);
                res.put("rawBootSteps", rawBootSteps);
                res.put("source", "hardware_pedometer");
                call.resolve(res);
            }

            @Override
            public void onAccuracyChanged(Sensor sensor, int accuracy) {
                // No-op
            }
        };

        sensorManager.registerListener(listener, stepSensor, SensorManager.SENSOR_DELAY_FASTEST);

        // Fallback timeout if phone is completely still and sensor doesn't emit immediately
        handler.postDelayed(() -> {
            if (!resolved[0]) {
                resolved[0] = true;
                sensorManager.unregisterListener(listener);
                String savedDate = prefs.getString(KEY_BASELINE_DATE, "");
                int cached = today.equals(savedDate) ? prefs.getInt(KEY_LAST_TODAY_STEPS, 0) : 0;
                JSObject res = new JSObject();
                res.put("available", true);
                res.put("steps", cached);
                res.put("source", "hardware_pedometer_cached");
                call.resolve(res);
            }
        }, 2500);
    }

    private void resolveUnavailable(PluginCall call) {
        JSObject res = new JSObject();
        res.put("available", false);
        res.put("steps", 0);
        call.resolve(res);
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

        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }
}
