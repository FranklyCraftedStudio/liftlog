package com.franklycrafted.liftlog;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

public class RestTimerReceiver extends BroadcastReceiver {

    public static final String REST_PREFS = "liftlog_rest_prefs";
    public static final String CHANNEL_ID = "liftlog_rest_timer_v1";
    public static final String ONGOING_CHANNEL_ID = "liftlog_rest_ongoing_v1";

    public static final int NOTIFICATION_ID = 4042;
    public static final int ONGOING_NOTIFICATION_ID = 4044;
    public static final int REST_ALARM_REQUEST_CODE = 4042;
    public static final int ADD_30S_REQUEST_CODE = 4045;
    public static final int SKIP_REQUEST_CODE = 4046;

    public static final String ACTION_REST_TIMER_DONE =
        "com.franklycrafted.liftlog.ACTION_REST_TIMER_DONE";
    public static final String ACTION_REST_ADD_30S =
        "com.franklycrafted.liftlog.ACTION_REST_ADD_30S";
    public static final String ACTION_REST_SKIP =
        "com.franklycrafted.liftlog.ACTION_REST_SKIP";

    public static final String EXTRA_SOUND_ENABLED = "soundEnabled";
    public static final String EXTRA_HAPTICS_ENABLED = "hapticsEnabled";
    public static final String EXTRA_EXERCISE_NAME = "exerciseName";

    private static final long[] VIBRATION_PATTERN = new long[] { 0, 250, 120, 250 };

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_REST_ADD_30S.equals(action)) {
            handleAdd30Seconds(context);
            return;
        }
        if (ACTION_REST_SKIP.equals(action)) {
            handleSkipTimer(context);
            return;
        }

        // Timer finished: clear ongoing countdown notification first
        SharedPreferences prefs = context.getSharedPreferences(REST_PREFS, Context.MODE_PRIVATE);
        prefs.edit().remove("activeEndTimeMs").apply();
        cancelOngoingCountdown(context);

        if (LiftLogNativePlugin.isAppForeground) {
            return;
        }

        if (!hasNotificationPermission(context)) {
            return;
        }

        boolean soundEnabled = intent == null || intent.getBooleanExtra(EXTRA_SOUND_ENABLED, true);
        boolean hapticsEnabled =
            intent == null || intent.getBooleanExtra(EXTRA_HAPTICS_ENABLED, true);
        String exerciseName = intent != null ? intent.getStringExtra(EXTRA_EXERCISE_NAME) : null;

        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) {
            return;
        }

        String channelId = CHANNEL_ID + (soundEnabled ? "_s" : "") + (hapticsEnabled ? "_v" : "");
        ensureAlertChannel(manager, channelId, soundEnabled, hapticsEnabled);

        PendingIntent contentIntent = buildLaunchPendingIntent(context);
        String bodyText = (exerciseName != null && !exerciseName.trim().isEmpty())
            ? "Next set: " + exerciseName.trim()
            : "Tap to return to LiftLog";

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, channelId)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("Rest Complete — Next Set Ready")
            .setContentText(bodyText)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setAutoCancel(true)
            .setContentIntent(contentIntent);

        if (soundEnabled) {
            Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            if (soundUri != null) {
                builder.setSound(soundUri);
            }
        }
        if (hapticsEnabled) {
            builder.setVibrate(VIBRATION_PATTERN);
        }

        manager.notify(NOTIFICATION_ID, builder.build());
    }

    private static void handleAdd30Seconds(Context context) {
        Context appContext = context.getApplicationContext();
        SharedPreferences prefs = appContext.getSharedPreferences(REST_PREFS, Context.MODE_PRIVATE);
        long now = System.currentTimeMillis();
        long currentEnd = prefs.getLong("activeEndTimeMs", now);
        long nextEnd = Math.max(now, currentEnd) + 30_000L;
        boolean sound = prefs.getBoolean("soundEnabled", true);
        boolean haptics = prefs.getBoolean("hapticsEnabled", true);
        String exerciseName = prefs.getString("exerciseName", "");

        scheduleAlarmAndOngoingNotification(appContext, nextEnd, sound, haptics, exerciseName);
        prefs.edit().putLong("pendingUpdatedEndTimeMs", nextEnd).putBoolean("pendingSkipped", false).apply();
        LiftLogNativePlugin.deliverRestTimerAction("add30s", nextEnd);
    }

    private static void handleSkipTimer(Context context) {
        Context appContext = context.getApplicationContext();
        cancelAll(appContext);
        SharedPreferences prefs = appContext.getSharedPreferences(REST_PREFS, Context.MODE_PRIVATE);
        prefs.edit().remove("pendingUpdatedEndTimeMs").putBoolean("pendingSkipped", true).apply();
        LiftLogNativePlugin.deliverRestTimerAction("skip", 0L);
    }

    public static void scheduleAlarmAndOngoingNotification(
        Context context,
        long endTimeMs,
        boolean soundEnabled,
        boolean hapticsEnabled,
        String exerciseName
    ) {
        try {
            Context appContext = context.getApplicationContext();
            cancelAlarmOnly(appContext);
            clearCompletedAlertNotification(appContext);

            String cleanEx = exerciseName != null ? exerciseName.trim() : "";
            SharedPreferences prefs =
                appContext.getSharedPreferences(REST_PREFS, Context.MODE_PRIVATE);
            prefs.edit()
                .putLong("activeEndTimeMs", endTimeMs)
                .putBoolean("soundEnabled", soundEnabled)
                .putBoolean("hapticsEnabled", hapticsEnabled)
                .putString("exerciseName", cleanEx)
                .putBoolean("pendingSkipped", false)
                .remove("pendingUpdatedEndTimeMs")
                .apply();

            AlarmManager alarmManager =
                (AlarmManager) appContext.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager != null) {
                Intent doneIntent = new Intent(appContext, RestTimerReceiver.class);
                doneIntent.setAction(ACTION_REST_TIMER_DONE);
                doneIntent.putExtra(EXTRA_SOUND_ENABLED, soundEnabled);
                doneIntent.putExtra(EXTRA_HAPTICS_ENABLED, hapticsEnabled);
                doneIntent.putExtra(EXTRA_EXERCISE_NAME, cleanEx);

                PendingIntent donePendingIntent = PendingIntent.getBroadcast(
                    appContext,
                    REST_ALARM_REQUEST_CODE,
                    doneIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                );

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    if (alarmManager.canScheduleExactAlarms()) {
                        alarmManager.setExactAndAllowWhileIdle(
                            AlarmManager.RTC_WAKEUP,
                            endTimeMs,
                            donePendingIntent
                        );
                    } else {
                        alarmManager.setAndAllowWhileIdle(
                            AlarmManager.RTC_WAKEUP,
                            endTimeMs,
                            donePendingIntent
                        );
                    }
                } else {
                    alarmManager.setExactAndAllowWhileIdle(
                        AlarmManager.RTC_WAKEUP,
                        endTimeMs,
                        donePendingIntent
                    );
                }
            }

            postOngoingCountdownNotification(appContext, endTimeMs, cleanEx);
        } catch (Exception ignored) {
            // Never crash app lifecycle on alarm/notification errors
        }
    }

    private static void postOngoingCountdownNotification(
        Context context,
        long endTimeMs,
        String exerciseName
    ) {
        if (!hasNotificationPermission(context)) {
            return;
        }
        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) {
            return;
        }
        ensureOngoingChannel(manager);

        Intent add30Intent = new Intent(context, RestTimerReceiver.class);
        add30Intent.setAction(ACTION_REST_ADD_30S);
        PendingIntent add30Pi = PendingIntent.getBroadcast(
            context,
            ADD_30S_REQUEST_CODE,
            add30Intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent skipIntent = new Intent(context, RestTimerReceiver.class);
        skipIntent.setAction(ACTION_REST_SKIP);
        PendingIntent skipPi = PendingIntent.getBroadcast(
            context,
            SKIP_REQUEST_CODE,
            skipIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String title = (exerciseName != null && !exerciseName.isEmpty())
            ? "Resting · " + exerciseName
            : "Rest Timer Active";

        NotificationCompat.Builder builder = new NotificationCompat.Builder(
            context,
            ONGOING_CHANNEL_ID
        )
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(title)
            .setContentText("Countdown active — tap +30s or Skip")
            .setWhen(endTimeMs)
            .setShowWhen(true)
            .setUsesChronometer(true)
            .setChronometerCountDown(true)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(buildLaunchPendingIntent(context))
            .addAction(0, "+30s", add30Pi)
            .addAction(0, "Skip", skipPi);

        manager.notify(ONGOING_NOTIFICATION_ID, builder.build());
    }

    public static void cancelAll(Context context) {
        Context appContext = context.getApplicationContext();
        SharedPreferences prefs = appContext.getSharedPreferences(REST_PREFS, Context.MODE_PRIVATE);
        prefs.edit().remove("activeEndTimeMs").apply();
        cancelAlarmOnly(appContext);
        cancelOngoingCountdown(appContext);
        clearCompletedAlertNotification(appContext);
    }

    private static void cancelAlarmOnly(Context context) {
        try {
            AlarmManager alarmManager =
                (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager == null) {
                return;
            }
            Intent intent = new Intent(context, RestTimerReceiver.class);
            intent.setAction(ACTION_REST_TIMER_DONE);
            PendingIntent pendingIntent = PendingIntent.getBroadcast(
                context,
                REST_ALARM_REQUEST_CODE,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            alarmManager.cancel(pendingIntent);
        } catch (Exception ignored) {
            // No-op
        }
    }

    public static void cancelOngoingCountdown(Context context) {
        try {
            NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.cancel(ONGOING_NOTIFICATION_ID);
            }
        } catch (Exception ignored) {
            // No-op
        }
    }

    public static void clearCompletedAlertNotification(Context context) {
        try {
            NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.cancel(NOTIFICATION_ID);
            }
        } catch (Exception ignored) {
            // No-op
        }
    }

    private static PendingIntent buildLaunchPendingIntent(Context context) {
        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(
            context,
            NOTIFICATION_ID,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static boolean hasNotificationPermission(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return true;
        }
        return (
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        );
    }

    private static void ensureOngoingChannel(NotificationManager manager) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        if (manager.getNotificationChannel(ONGOING_CHANNEL_ID) != null) {
            return;
        }
        NotificationChannel channel = new NotificationChannel(
            ONGOING_CHANNEL_ID,
            "Active Rest Countdown",
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Silent lock-screen rest timer countdown with +30s and Skip buttons.");
        channel.setSound(null, null);
        channel.enableVibration(false);
        manager.createNotificationChannel(channel);
    }

    private static void ensureAlertChannel(
        NotificationManager manager,
        String channelId,
        boolean soundEnabled,
        boolean hapticsEnabled
    ) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        if (manager.getNotificationChannel(channelId) != null) {
            return;
        }
        NotificationChannel channel = new NotificationChannel(
            channelId,
            "Rest Timer Alerts",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Alerts when your gym rest timer finishes in the background.");
        if (hapticsEnabled) {
            channel.enableVibration(true);
            channel.setVibrationPattern(VIBRATION_PATTERN);
        } else {
            channel.enableVibration(false);
        }
        if (soundEnabled) {
            Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
            channel.setSound(soundUri, attrs);
        } else {
            channel.setSound(null, null);
        }
        manager.createNotificationChannel(channel);
    }
}
