package com.sesnikbro.medswidget;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/** Sets the phone's exact alarm for the next medication time (and a regular background sync). */
public class Alarms {
    static final int REQ_NEXT = 1, REQ_SNOOZE = 2, REQ_SYNC = 3;

    static PendingIntent pi(Context c, int req, Intent i) {
        return PendingIntent.getBroadcast(c, req, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static boolean canExact(Context c) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        return Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms();
    }

    static String schedule(Context c) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        // background sync every ~15 minutes: changes made by others, and the widget's bubble
        Intent sync = new Intent(c, AlarmReceiver.class).setAction(AlarmReceiver.ACTION_SYNC);
        am.setInexactRepeating(AlarmManager.RTC, System.currentTimeMillis() + AlarmManager.INTERVAL_FIFTEEN_MINUTES,
                AlarmManager.INTERVAL_FIFTEEN_MINUTES, pi(c, REQ_SYNC, sync));

        Intent ring = new Intent(c, AlarmReceiver.class).setAction(AlarmReceiver.ACTION_RING);
        if (!Cloud.prefs(c).getBoolean("enabled", true)) { am.cancel(pi(c, REQ_NEXT, ring)); return null; }
        Object[] next = Dose.next(Cloud.cachedMeds(c));
        if (next == null) { am.cancel(pi(c, REQ_NEXT, ring)); return null; }
        long at = (Long) next[0];
        ring.putExtra("date", (String) next[1]).putExtra("time", (String) next[2]);
        set(c, at, pi(c, REQ_NEXT, ring));
        return next[1] + " " + next[2];
    }

    static void snooze(Context c, String date, String time, int minutes) { snooze(c, date, time, minutes, System.currentTimeMillis()); }
    /** since = when this dose first rang; repeated nagging stops 3 hours after that. */
    static void snooze(Context c, String date, String time, int minutes, long since) {
        Intent ring = new Intent(c, AlarmReceiver.class).setAction(AlarmReceiver.ACTION_RING)
                .putExtra("date", date).putExtra("time", time).putExtra("snooze", true).putExtra("since", since);
        set(c, System.currentTimeMillis() + minutes * 60000L, pi(c, REQ_SNOOZE, ring));
    }

    static void cancelSnooze(Context c) {
        Intent ring = new Intent(c, AlarmReceiver.class).setAction(AlarmReceiver.ACTION_RING);
        c.getSystemService(AlarmManager.class).cancel(pi(c, REQ_SNOOZE, ring));
    }

    static void set(Context c, long at, PendingIntent op) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        Intent show = new Intent(c, MainActivity.class);
        PendingIntent showPi = PendingIntent.getActivity(c, 9, show, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (canExact(c)) am.setAlarmClock(new AlarmManager.AlarmClockInfo(at, showPi), op);
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, op);
    }
}
