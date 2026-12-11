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
                    try { announceGiven(c); } catch (Exception ignored) { }
                    try { announceRx(c); } catch (Exception ignored) { }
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
                long since = intent.getLongExtra("since", System.currentTimeMillis());
                if (!pending.isEmpty()) {
                    // safety net: if nobody answers the ringing screen at all, ring again in 6 minutes (for up to 3 hours)
                    if (System.currentTimeMillis() - since < AlarmActivity.NAG_FOR) Alarms.snooze(c, date, time, AlarmActivity.NAG_MIN + 1, since);
                    ring(c, date, time, pending, false, since);
                }
                MedsWidget.refresh(c);
            } finally {
                pr.finish();
            }
        }).start();
    }

    /** Someone else marked a dose as given since the last check: a quiet heads-up on this phone. */
    static void announceGiven(Context c) throws Exception {
        android.content.SharedPreferences p = Cloud.prefs(c);
        if (!p.getBoolean("givenAlerts", true)) return;
        long last = p.getLong("givenSeenAt", 0), now = System.currentTimeMillis();
        if (last == 0) { p.edit().putLong("givenSeenAt", now).apply(); return; } // first run: start from now
        String me = p.getString("name", "");
        java.util.Calendar cal = java.util.Calendar.getInstance();
        String today = String.format(java.util.Locale.US, "%04d-%02d-%02d", cal.get(java.util.Calendar.YEAR), cal.get(java.util.Calendar.MONTH) + 1, cal.get(java.util.Calendar.DAY_OF_MONTH));
        org.json.JSONArray log = Cloud.logOn(c, today);
        org.json.JSONArray meds = Cloud.cachedMeds(c);
        java.util.Map<String, String> names = new java.util.HashMap<>();
        for (int i = 0; i < meds.length(); i++) { org.json.JSONObject m = meds.optJSONObject(i); if (m != null) names.put(m.optString("id"), m.optString("name")); }
        java.util.Map<String, StringBuilder> byWho = new java.util.LinkedHashMap<>();
        java.util.Map<String, Integer> count = new java.util.HashMap<>();
        long newest = last;
        for (int i = 0; i < log.length(); i++) {
            org.json.JSONObject e = log.getJSONObject(i);
            long at = (long) e.optDouble("at", 0);
            String by = e.optString("by", "");
            if (at <= last || by.isEmpty() || by.equals(me)) continue;
            newest = Math.max(newest, at);
            String name = names.containsKey(e.optString("medId")) ? names.get(e.optString("medId")) : "תרופה";
            StringBuilder sb = byWho.computeIfAbsent(by, k -> new StringBuilder());
            if (sb.length() > 0) sb.append("\n");
            sb.append(name).append(e.optBoolean("prn", false) ? " (לפי הצורך)" : " (של " + e.optString("time") + ")");
            count.put(by, count.getOrDefault(by, 0) + 1);
        }
        p.edit().putLong("givenSeenAt", Math.max(newest, last)).apply();
        if (byWho.isEmpty()) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("meds-given", "כשמישהו נותן תרופה", NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent openApp = PendingIntent.getActivity(c, 9, MedsWidget.openAppIntent(c), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        int id = 900;
        for (java.util.Map.Entry<String, StringBuilder> w : byWho.entrySet()) {
            int n = count.get(w.getKey());
            String text = w.getValue().toString();
            nm.notify(id++, new Notification.Builder(c, "meds-given")
                    .setSmallIcon(android.R.drawable.checkbox_on_background)
                    .setContentTitle("✓ אבא קיבל " + (n > 1 ? n + " תרופות" : "תרופה") + " · סומן ע\"י " + w.getKey())
                    .setContentText(text)
                    .setStyle(new Notification.BigTextStyle().bigText(text))
                    .setContentIntent(openApp)
                    .setAutoCancel(true)
                    .build());
        }
    }

    /** A prescription is about to run out and nobody pressed "בוצע": ring once a day (sound + notification). */
    static void announceRx(Context c) throws Exception {
        android.content.SharedPreferences p = Cloud.prefs(c);
        if (!p.getBoolean("rxAlerts", true)) return;
        org.json.JSONArray rx = Cloud.list(c, "rx");
        java.util.Calendar today = java.util.Calendar.getInstance();
        today.set(java.util.Calendar.HOUR_OF_DAY, 12); today.set(java.util.Calendar.MINUTE, 0); today.set(java.util.Calendar.SECOND, 0);
        java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US);
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        NotificationChannel ch = new NotificationChannel("meds-rx", "מרשם שעומד להיגמר", NotificationManager.IMPORTANCE_HIGH);
        ch.setSound(android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_NOTIFICATION),
                new android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION).build());
        ch.enableVibration(true);
        nm.createNotificationChannel(ch);
        long now = System.currentTimeMillis();
        for (int i = 0; i < rx.length(); i++) {
            org.json.JSONObject r = rx.getJSONObject(i);
            if (r.optBoolean("done", false) || r.optString("expiry").isEmpty()) continue;
            java.util.Date exp = f.parse(r.optString("expiry"));
            long left = Math.round((exp.getTime() + 12 * 3600e3 - today.getTimeInMillis()) / 864e5);
            int lead = (int) r.optDouble("lead", 14);
            if (left > lead) continue;
            String id = r.optString("id");
            if (now - p.getLong("rxNotified_" + id, 0) < 24 * 3600e3) continue;
            p.edit().putLong("rxNotified_" + id, now).apply();
            String when = left < 0 ? "פג לפני " + (-left) + " ימים" : left == 0 ? "פג היום" : left == 1 ? "נגמר מחר" : "נגמר בעוד " + left + " ימים";
            String[] d = r.optString("expiry").split("-");
            String text = when + " (בתוקף עד " + d[2] + "." + d[1] + "." + d[0] + "). כשמחדשים, לוחצים \"בוצע\" בעמוד המרשמים.";
            PendingIntent openApp = PendingIntent.getActivity(c, 11, MedsWidget.openAppIntent(c), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            nm.notify(1100 + (id.hashCode() & 0xff), new Notification.Builder(c, "meds-rx")
                    .setSmallIcon(android.R.drawable.ic_dialog_alert)
                    .setContentTitle("מרשם צריך חידוש: " + r.optString("name"))
                    .setContentText(text)
                    .setStyle(new Notification.BigTextStyle().bigText(text))
                    .setContentIntent(openApp)
                    .setAutoCancel(true)
                    .build());
        }
    }

    static void ring(Context c, String date, String time, List<Dose> pending, boolean test) { ring(c, date, time, pending, test, System.currentTimeMillis()); }
    static void ring(Context c, String date, String time, List<Dose> pending, boolean test, long since) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        NotificationChannel ch = new NotificationChannel(CHANNEL, "שעון מעורר לתרופות", NotificationManager.IMPORTANCE_HIGH);
        ch.setSound(null, null); // the alarm screen plays the alarm sound itself
        ch.enableVibration(true);
        ch.setBypassDnd(true);
        nm.createNotificationChannel(ch);

        StringBuilder sb = new StringBuilder();
        for (Dose d : pending) { if (sb.length() > 0) sb.append("\n"); sb.append(d.text); }
        Intent open = new Intent(c, AlarmActivity.class).putExtra("date", date).putExtra("time", time).putExtra("test", test).putExtra("since", since)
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
