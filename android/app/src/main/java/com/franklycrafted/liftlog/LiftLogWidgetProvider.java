package com.franklycrafted.liftlog;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

import java.text.NumberFormat;
import java.util.Locale;

public class LiftLogWidgetProvider extends AppWidgetProvider {

    public static final String WIDGET_PREFS = "liftlog_widget_prefs";
    public static final String ACTION_TOGGLE_WIDGET_CAL_MODE =
        "com.franklycrafted.liftlog.ACTION_TOGGLE_WIDGET_CAL_MODE";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent != null && ACTION_TOGGLE_WIDGET_CAL_MODE.equals(intent.getAction())) {
            SharedPreferences prefs =
                context.getSharedPreferences(WIDGET_PREFS, Context.MODE_PRIVATE);
            boolean showEaten = prefs.getBoolean("showCaloriesEaten", false);
            prefs.edit().putBoolean("showCaloriesEaten", !showEaten).apply();
            updateAllWidgets(context);
            return;
        }
        super.onReceive(context, intent);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateSingleWidget(context, appWidgetManager, appWidgetId);
        }

        final Context appContext = context.getApplicationContext();
        final boolean hasHc =
            HealthConnectStepsHelper.hasReadStepsPermission(appContext) &&
            (LiftLogNativePlugin.isAppForeground ||
                HealthConnectStepsHelper.hasBackgroundReadPermission(appContext));
        final boolean hasHw =
            StepTracker.hasStepPermission(appContext) && StepTracker.hasStepSensor(appContext);

        if (!hasHc && !hasHw) {
            return;
        }

        final PendingResult pendingResult = goAsync();
        if (hasHc) {
            final String today = StepTracker.getTodayIso();
            HealthConnectStepsHelper.readStepsForDate(appContext, today, result -> {
                if (result.available && result.steps > 0) {
                    try {
                        SharedPreferences prefs =
                            appContext.getSharedPreferences(WIDGET_PREFS, Context.MODE_PRIVATE);
                        prefs.edit()
                            .putString("date", today)
                            .putInt("steps", result.steps)
                            .apply();
                        updateAllWidgets(appContext);
                    } finally {
                        pendingResult.finish();
                    }
                    return;
                }

                if (hasHw) {
                    StepTracker.sampleOnce(appContext, 1500L, snapshot -> {
                        try {
                            if (snapshot.available) {
                                updateAllWidgets(appContext);
                            }
                        } finally {
                            pendingResult.finish();
                        }
                    });
                } else {
                    pendingResult.finish();
                }
            });
        } else {
            StepTracker.sampleOnce(appContext, 1500L, snapshot -> {
                try {
                    if (snapshot.available) {
                        updateAllWidgets(appContext);
                    }
                } finally {
                    pendingResult.finish();
                }
            });
        }
    }

    public static void updateAllWidgets(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName component = new ComponentName(context, LiftLogWidgetProvider.class);
        int[] ids = manager.getAppWidgetIds(component);
        if (ids != null && ids.length > 0) {
            for (int id : ids) {
                updateSingleWidget(context, manager, id);
            }
        }
    }

    private static PendingIntent buildQuickActionIntent(
        Context context,
        int requestCode,
        String quickAction
    ) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (quickAction != null) {
            intent.putExtra(MainActivity.EXTRA_WIDGET_ACTION, quickAction);
        }
        return PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static void updateSingleWidget(
        Context context,
        AppWidgetManager appWidgetManager,
        int appWidgetId
    ) {
        SharedPreferences prefs = context.getSharedPreferences(WIDGET_PREFS, Context.MODE_PRIVATE);
        NumberFormat nf = NumberFormat.getIntegerInstance(Locale.US);

        String today = StepTracker.getTodayIso();
        String savedDate = prefs.getString("date", "");
        boolean rolledOver = !savedDate.isEmpty() && !today.equals(savedDate);

        int calGoal = prefs.getInt("caloriesGoal", 2200);
        int calFood = prefs.getInt("caloriesFood", 0);
        int calBurn = prefs.getInt("caloriesBurn", 0);
        int workoutBurn = prefs.getInt("workoutBurn", 0);
        int protein = prefs.getInt("protein", 0);
        int proteinGoal = prefs.getInt("proteinGoal", 150);
        int steps = prefs.getInt("steps", 0);
        float weightLb = prefs.getFloat("weightLb", 180f);
        String weight = prefs.getString("weight", "—");
        String updatedAt = prefs.getString("updatedAt", "Tap to sync");

        if (rolledOver) {
            calFood = 0;
            protein = 0;
            workoutBurn = 0;
            steps = StepTracker.getCachedTodaySnapshot(context).steps;
            updatedAt = "New day";
            prefs.edit()
                .putString("date", today)
                .putInt("caloriesFood", 0)
                .putInt("protein", 0)
                .putInt("workoutBurn", 0)
                .putInt("steps", steps)
                .putString("updatedAt", updatedAt)
                .apply();
        }

        boolean showEaten = prefs.getBoolean("showCaloriesEaten", false);
        float safeWeightLb = (weightLb > 60f && weightLb < 500f) ? weightLb : 180f;
        int stepBurn = Math.round(Math.max(0, steps) * safeWeightLb * 0.00022f);
        if (rolledOver || prefs.contains("workoutBurn")) {
            calBurn = stepBurn + Math.max(0, workoutBurn);
        }
        int calLeft = calGoal - calFood;

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_liftlog);

        String calHeading = showEaten
            ? nf.format(calFood)
            : (calLeft >= 0 ? nf.format(calLeft) : nf.format(Math.abs(calLeft)));
        String calSubLabel = showEaten
            ? "kcal eaten"
            : (calLeft >= 0 ? "kcal left" : "kcal over");

        views.setTextViewText(R.id.widget_updated, updatedAt);
        views.setTextViewText(R.id.widget_cal_value, calHeading);
        views.setTextViewText(R.id.widget_cal_label, calSubLabel);
        views.setTextViewText(
            R.id.widget_cal_breakdown,
            "Goal " + nf.format(calGoal) + " · " +
                (showEaten
                    ? (calLeft >= 0 ? "Left " + nf.format(calLeft) : "Over " + nf.format(Math.abs(calLeft)))
                    : "Eaten " + nf.format(calFood)) +
                " · Burn " + nf.format(calBurn)
        );
        views.setTextViewText(R.id.widget_protein_value, protein + "g / " + proteinGoal + "g");
        views.setTextViewText(R.id.widget_steps_value, nf.format(steps) + " steps");
        views.setTextViewText(R.id.widget_weight_value, weight + (weight.equals("—") ? "" : " lb"));

        views.setOnClickPendingIntent(R.id.widget_root, buildQuickActionIntent(context, 4050, null));
        views.setOnClickPendingIntent(
            R.id.widget_scan_btn,
            buildQuickActionIntent(context, 4051, "barcode")
        );
        views.setOnClickPendingIntent(
            R.id.widget_log_btn,
            buildQuickActionIntent(context, 4052, "photo")
        );

        Intent toggleCalIntent = new Intent(context, LiftLogWidgetProvider.class);
        toggleCalIntent.setAction(ACTION_TOGGLE_WIDGET_CAL_MODE);
        PendingIntent togglePendingIntent = PendingIntent.getBroadcast(
            context,
            4043,
            toggleCalIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_cal_box, togglePendingIntent);

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }
}
