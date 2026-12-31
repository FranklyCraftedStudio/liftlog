package com.franklycrafted.liftlog;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.health.connect.AggregateRecordsRequest;
import android.health.connect.AggregateRecordsResponse;
import android.health.connect.HealthConnectException;
import android.health.connect.HealthConnectManager;
import android.health.connect.TimeInstantRangeFilter;
import android.health.connect.datatypes.DataOrigin;
import android.health.connect.datatypes.StepsRecord;
import android.os.Build;
import android.os.OutcomeReceiver;
import androidx.annotation.NonNull;
import androidx.annotation.RequiresApi;
import androidx.core.content.ContextCompat;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * Pure-Java Android 14+ (API 34+) Health Connect helper that reads Samsung Health
 * step totals (phone + Galaxy Watch) directly from the framework HealthConnectManager
 * without requiring Kotlin or external Jetpack dependencies.
 */
public final class HealthConnectStepsHelper {

    public static final String PERMISSION_READ_STEPS = "android.permission.health.READ_STEPS";
    public static final String PERMISSION_READ_HEALTH_BACKGROUND =
        "android.permission.health.READ_HEALTH_DATA_IN_BACKGROUND";
    public static final String SAMSUNG_HEALTH_PACKAGE = "com.sec.android.app.shealth";
    public static final String HEALTH_CONNECT_APK_PACKAGE = "com.google.android.apps.healthdata";

    public static final class DayStepResult {
        public final boolean available;
        public final int steps;
        public final String date;
        public final String source;
        public final String error;

        public DayStepResult(boolean available, int steps, String date, String source, String error) {
            this.available = available;
            this.steps = steps;
            this.date = date;
            this.source = source;
            this.error = error;
        }
    }

    public interface DayStepCallback {
        void onResult(DayStepResult result);
    }

    public interface HistoryCallback {
        void onResult(boolean available, List<DayStepResult> days);
    }

    private HealthConnectStepsHelper() {}

    public static boolean isSupported(Context context) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
            Api34Impl.hasManager(context);
    }

    public static boolean hasReadStepsPermission(Context context) {
        if (!isSupported(context)) {
            return false;
        }
        return (
            ContextCompat.checkSelfPermission(context, PERMISSION_READ_STEPS) ==
            PackageManager.PERMISSION_GRANTED
        );
    }

    public static boolean hasBackgroundReadPermission(Context context) {
        if (!isSupported(context)) {
            return false;
        }
        if (Build.VERSION.SDK_INT < 35) {
            return true;
        }
        return (
            ContextCompat.checkSelfPermission(context, PERMISSION_READ_HEALTH_BACKGROUND) ==
            PackageManager.PERMISSION_GRANTED
        );
    }

    public static boolean isSamsungHealthInstalled(Context context) {
        try {
            context.getPackageManager().getPackageInfo(SAMSUNG_HEALTH_PACKAGE, 0);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    public static boolean openHealthConnectPermissions(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            if (Api34Impl.launchManagePermissions(context)) {
                return true;
            }
        }
        String[] fallbackActions = new String[] {
            "android.health.connect.action.HEALTH_HOME_SETTINGS",
            "androidx.health.ACTION_HEALTH_CONNECT_SETTINGS",
        };
        for (String action : fallbackActions) {
            try {
                Intent intent = new Intent(action);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (intent.resolveActivity(context.getPackageManager()) != null) {
                    context.startActivity(intent);
                    return true;
                }
            } catch (Exception ignored) {
                // Try next fallback
            }
        }
        return false;
    }

    public static boolean openSamsungHealth(Context context) {
        try {
            Intent launchIntent =
                context.getPackageManager().getLaunchIntentForPackage(SAMSUNG_HEALTH_PACKAGE);
            if (launchIntent != null) {
                launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(launchIntent);
                return true;
            }
        } catch (Exception ignored) {
            // Not installed or blocked
        }
        return false;
    }

    public static void readStepsForDate(
        Context context,
        String dateIso,
        DayStepCallback callback
    ) {
        if (!hasReadStepsPermission(context)) {
            callback.onResult(
                new DayStepResult(false, 0, dateIso, "permission_denied", "Health Connect permission not granted")
            );
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            Api34Impl.readStepsForDate(context.getApplicationContext(), dateIso, callback);
        } else {
            callback.onResult(new DayStepResult(false, 0, dateIso, "unsupported", null));
        }
    }

    public static void readStepsHistory(
        Context context,
        int days,
        HistoryCallback callback
    ) {
        if (!hasReadStepsPermission(context)) {
            callback.onResult(false, new ArrayList<>());
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            Api34Impl.readStepsHistory(context.getApplicationContext(), days, callback);
        } else {
            callback.onResult(false, new ArrayList<>());
        }
    }

    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    private static final class Api34Impl {

        static boolean hasManager(Context context) {
            try {
                return context.getSystemService(HealthConnectManager.class) != null;
            } catch (Throwable ignored) {
                return false;
            }
        }

        static boolean launchManagePermissions(Context context) {
            try {
                Intent intent = new Intent(HealthConnectManager.ACTION_MANAGE_HEALTH_PERMISSIONS);
                intent.putExtra(Intent.EXTRA_PACKAGE_NAME, context.getPackageName());
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
                return true;
            } catch (Exception ignored) {
                return false;
            }
        }

        static void readStepsForDate(
            Context context,
            String dateIso,
            DayStepCallback callback
        ) {
            HealthConnectManager manager;
            try {
                manager = context.getSystemService(HealthConnectManager.class);
            } catch (Throwable t) {
                callback.onResult(new DayStepResult(false, 0, dateIso, "unavailable", t.getMessage()));
                return;
            }
            if (manager == null) {
                callback.onResult(new DayStepResult(false, 0, dateIso, "unavailable", null));
                return;
            }

            ZoneId zone = ZoneId.systemDefault();
            LocalDate today = LocalDate.now(zone);
            LocalDate targetDate;
            try {
                targetDate = (dateIso != null && !dateIso.trim().isEmpty())
                    ? LocalDate.parse(dateIso.trim())
                    : today;
            } catch (Exception ignored) {
                targetDate = today;
            }
            final String resolvedDate = targetDate.toString();

            Instant start = targetDate.atStartOfDay(zone).toInstant();
            Instant now = Instant.now();
            Instant end;
            if (targetDate.equals(today)) {
                end = now.isAfter(start) ? now : start.plusMillis(1);
            } else {
                Instant dayEnd = targetDate.plusDays(1).atStartOfDay(zone).toInstant();
                if (dayEnd.isAfter(now)) {
                    end = now.isAfter(start) ? now : start.plusMillis(1);
                } else {
                    end = dayEnd;
                }
            }

            final TimeInstantRangeFilter filter = new TimeInstantRangeFilter.Builder()
                .setStartTime(start)
                .setEndTime(end)
                .build();

            // 1. Prefer exact Samsung Health totals (phone + Galaxy Watch combined by Samsung Health)
            DataOrigin samsungOrigin = new DataOrigin.Builder()
                .setPackageName(SAMSUNG_HEALTH_PACKAGE)
                .build();
            AggregateRecordsRequest<Long> samsungRequest =
                new AggregateRecordsRequest.Builder<Long>(filter)
                    .addAggregationType(StepsRecord.STEPS_COUNT_TOTAL)
                    .addDataOriginsFilter(samsungOrigin)
                    .build();

            try {
                manager.aggregate(
                    samsungRequest,
                    ContextCompat.getMainExecutor(context),
                    new OutcomeReceiver<AggregateRecordsResponse<Long>, HealthConnectException>() {
                        @Override
                        public void onResult(@NonNull AggregateRecordsResponse<Long> response) {
                            Long samsungTotal = response.get(StepsRecord.STEPS_COUNT_TOTAL);
                            if (samsungTotal != null && samsungTotal > 0L) {
                                int steps = (int) Math.min(Integer.MAX_VALUE, samsungTotal);
                                callback.onResult(
                                    new DayStepResult(true, steps, resolvedDate, "samsung_health", null)
                                );
                                return;
                            }
                            // 2. Fallback to deduplicated aggregate across all Health Connect sources
                            readAllSourcesAggregate(manager, context, filter, resolvedDate, callback);
                        }

                        @Override
                        public void onError(@NonNull HealthConnectException error) {
                            callback.onResult(
                                new DayStepResult(
                                    false,
                                    0,
                                    resolvedDate,
                                    "health_connect_error",
                                    error.getMessage()
                                )
                            );
                        }
                    }
                );
            } catch (Throwable t) {
                callback.onResult(
                    new DayStepResult(false, 0, resolvedDate, "health_connect_error", t.getMessage())
                );
            }
        }

        private static void readAllSourcesAggregate(
            HealthConnectManager manager,
            Context context,
            TimeInstantRangeFilter filter,
            String resolvedDate,
            DayStepCallback callback
        ) {
            AggregateRecordsRequest<Long> allRequest =
                new AggregateRecordsRequest.Builder<Long>(filter)
                    .addAggregationType(StepsRecord.STEPS_COUNT_TOTAL)
                    .build();

            try {
                manager.aggregate(
                    allRequest,
                    ContextCompat.getMainExecutor(context),
                    new OutcomeReceiver<AggregateRecordsResponse<Long>, HealthConnectException>() {
                        @Override
                        public void onResult(@NonNull AggregateRecordsResponse<Long> response) {
                            Long allTotal = response.get(StepsRecord.STEPS_COUNT_TOTAL);
                            int steps = (allTotal != null && allTotal > 0L)
                                ? (int) Math.min(Integer.MAX_VALUE, allTotal)
                                : 0;

                            String source = "health_connect";
                            Set<DataOrigin> origins =
                                response.getDataOrigins(StepsRecord.STEPS_COUNT_TOTAL);
                            for (DataOrigin origin : origins) {
                                if (SAMSUNG_HEALTH_PACKAGE.equals(origin.getPackageName())) {
                                    source = "samsung_health";
                                    break;
                                }
                            }

                            callback.onResult(
                                new DayStepResult(true, steps, resolvedDate, source, null)
                            );
                        }

                        @Override
                        public void onError(@NonNull HealthConnectException error) {
                            callback.onResult(
                                new DayStepResult(
                                    false,
                                    0,
                                    resolvedDate,
                                    "health_connect_error",
                                    error.getMessage()
                                )
                            );
                        }
                    }
                );
            } catch (Throwable t) {
                callback.onResult(
                    new DayStepResult(false, 0, resolvedDate, "health_connect_error", t.getMessage())
                );
            }
        }

        static void readStepsHistory(Context context, int days, HistoryCallback callback) {
            ZoneId zone = ZoneId.systemDefault();
            LocalDate today = LocalDate.now(zone);
            List<String> dates = new ArrayList<>();
            for (int i = 0; i < days; i++) {
                dates.add(today.minusDays(i).toString());
            }
            List<DayStepResult> results = new ArrayList<>();
            fetchNextHistoryDay(context, dates, 0, results, callback);
        }

        private static void fetchNextHistoryDay(
            Context context,
            List<String> dates,
            int index,
            List<DayStepResult> results,
            HistoryCallback callback
        ) {
            if (index >= dates.size()) {
                callback.onResult(true, results);
                return;
            }
            readStepsForDate(context, dates.get(index), result -> {
                results.add(result);
                fetchNextHistoryDay(context, dates, index + 1, results, callback);
            });
        }
    }
}
