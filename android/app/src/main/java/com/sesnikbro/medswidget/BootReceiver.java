package com.sesnikbro.medswidget;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** After a restart or an update, set the alarm again. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        final PendingResult pr = goAsync();
        new Thread(() -> {
            try { try { Cloud.syncMeds(c); } catch (Exception ignored) { } Alarms.schedule(c); MedsWidget.refresh(c); }
            finally { pr.finish(); }
        }).start();
    }
}
