package com.sesnikbro.medswidget;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import java.util.ArrayList;
import java.util.List;

/** Fires at medication time: rings only for doses nobody has marked as taken yet. */
public class AlarmReceiver extends BroadcastReceiver {
    static final String ACTION_RING = "com.sesnikbro.medswidget.RING";
    static final String ACTION_SYNC = "com.sesnikbro.medswidget.SYNC";
    static final String CHANNEL = "meds-alarm";
    static final int NOTIF_ID = 77;

    @Override
    public void onReceive(Context c, Intent intent) {
        final PendingResult pr = goAsync();
        new Thread(() -> {
            try {
                if (ACTION_SYNC.equals(intent.getAction())) {
                    MedsWidget.refresh(c);
                    Alarms.schedule(c);
                    return;
                }
                String date = intent.getStringExtra("date"), time = intent.getStringExtra("time");
                try { Cloud.syncMeds(c); } catch (Exception ignored) { }
                if (!intent.getBooleanExtra("snooze", false)) Alarms.schedule(c);
                if (date == null || time == null || !Cloud.prefs(c).getBoolean("enabled", true)) return;
                List<Dose> due = Dose.dueAt(Cloud.cachedMeds(c), date, time);
                List<Dose> pending = new ArrayList<>();
                for (Dose d : due) {
                    boolean taken = false;
                    try { taken = Cloud.isTaken(c, d.key()); } catch (Exception ignored) { /* no internet: ring anyway */ }
                    if (!taken) pending.add(d);
                }
                if (!pending.isEmpty()) ring(c, date, time, pending, false);
                MedsWidget.refresh(c);
            } finally {
                pr.finish();
            }
        }).start();
    }

    static void ring(Context c, String date, String time, List<Dose> pending, boolean test) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        NotificationChannel ch = new NotificationChannel(CHANNEL, "שעון מעורר לתרופות", NotificationManager.IMPORTANCE_HIGH);
        ch.setSound(null, null); // the alarm screen plays the alarm sound itself
        ch.enableVibration(true);
        ch.setBypassDnd(true);
        nm.createNotificationChannel(ch);

        StringBuilder sb = new StringBuilder();
        for (Dose d : pending) { if (sb.length() > 0) sb.append("\n"); sb.append(d.text); }
        Intent open = new Intent(c, AlarmActivity.class).putExtra("date", date).putExtra("time", time).putExtra("test", test)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent full = PendingIntent.getActivity(c, 5, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(c, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle("הגיע הזמן לתרופות (" + time + ")")
                .setContentText(sb.toString())
                .setStyle(new Notification.BigTextStyle().bigText(sb.toString()))
                .setCategory(Notification.CATEGORY_ALARM)
                .setFullScreenIntent(full, true)
                .setContentIntent(full)
                .setOngoing(true)
                .build();
        nm.notify(NOTIF_ID, n);
        try { c.startActivity(open); } catch (Exception ignored) { /* the full-screen notification opens it */ }
    }
}
