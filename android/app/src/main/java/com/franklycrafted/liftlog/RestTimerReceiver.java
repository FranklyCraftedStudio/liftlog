package com.franklycrafted.liftlog;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

public class RestTimerReceiver extends BroadcastReceiver {

    public static final String CHANNEL_ID = "liftlog_rest_timer_v1";
    public static final int NOTIFICATION_ID = 4042;
    public static final String ACTION_REST_TIMER_DONE =
        "com.franklycrafted.liftlog.ACTION_REST_TIMER_DONE";
    public static final String EXTRA_SOUND_ENABLED = "soundEnabled";
    public static final String EXTRA_HAPTICS_ENABLED = "hapticsEnabled";

    private static final long[] VIBRATION_PATTERN = new long[] { 0, 250, 120, 250 };

    @Override
    public void onReceive(Context context, Intent intent) {
        if (LiftLogNativePlugin.isAppForeground) {
            return;
        }

        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            return;
        }

        boolean soundEnabled = intent == null || intent.getBooleanExtra(EXTRA_SOUND_ENABLED, true);
        boolean hapticsEnabled =
            intent == null || intent.getBooleanExtra(EXTRA_HAPTICS_ENABLED, true);

        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) {
            return;
        }

        String channelId = CHANNEL_ID + (soundEnabled ? "_s" : "") + (hapticsEnabled ? "_v" : "");
        ensureChannel(manager, channelId, soundEnabled, hapticsEnabled);

        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            NOTIFICATION_ID,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, channelId)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("Rest Complete — Next Set Ready")
            .setContentText("Tap to return to LiftLog")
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

    private static void ensureChannel(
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
