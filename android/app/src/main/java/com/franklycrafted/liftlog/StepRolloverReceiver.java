package com.franklycrafted.liftlog;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class StepRolloverReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        StepTracker.scheduleMidnightRollover(context);

        if (!StepTracker.hasStepPermission(context) || !StepTracker.hasStepSensor(context)) {
            return;
        }

        final PendingResult pendingResult = goAsync();
        final Context appContext = context.getApplicationContext();
        StepTracker.sampleOnce(appContext, 1500L, snapshot -> {
            try {
                LiftLogWidgetProvider.updateAllWidgets(appContext);
            } finally {
                pendingResult.finish();
            }
        });
    }
}
