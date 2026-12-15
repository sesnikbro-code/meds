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
                    try { announceStock(c); } catch (Exception ignored) { }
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
                    try { taken = Cloud.isTaken(c, d); } catch (Exception ignored) { /* no internet: ring anyway */ }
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
        java.util.List<String[]> pts = Cloud.patients(c);
        org.json.JSONArray log = new org.json.JSONArray();
        for (String[] pt : pts) {
            org.json.JSONArray l = Cloud.logOn(c, today, pt[0]);
            for (int i = 0; i < l.length(); i++) log.put(l.getJSONObject(i).put("_pname", pts.size() > 1 ? pt[1] : ""));
        }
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
            if (!e.optString("_pname").isEmpty()) sb.append(e.optString("_pname")).append(": ");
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
                    .setContentTitle("✓ " + (pts.size() > 1 ? "סומנו " + (n > 1 ? n + " תרופות" : "תרופה") : "אבא קיבל " + (n > 1 ? n + " תרופות" : "תרופה")) + " · ע\"י " + w.getKey())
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
        java.util.List<String[]> pts = Cloud.patients(c);
        org.json.JSONArray rx = new org.json.JSONArray();
        for (String[] pt : pts) {
            org.json.JSONArray l = Cloud.list(c, "rx", pt[0]);
            for (int i = 0; i < l.length(); i++) rx.put(l.getJSONObject(i).put("_pname", pts.size() > 1 ? pt[1] : ""));
        }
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
                    .setContentTitle((r.optString("_pname").isEmpty() ? "" : r.optString("_pname") + " – ") + "מרשם צריך חידוש: " + r.optString("name"))
                    .setContentText(text)
                    .setStyle(new Notification.BigTextStyle().bigText(text))
                    .setContentIntent(openApp)
                    .setAutoCancel(true)
                    .build());
        }
    }

    /** Stock is low: once a day, say until when it lasts and whether a prescription is valid after that day. */
    static void announceStock(Context c) throws Exception {
        android.content.SharedPreferences p = Cloud.prefs(c);
        if (!p.getBoolean("rxAlerts", true)) return;
        try { Cloud.syncMeds(c); } catch (Exception ignored) { }
        org.json.JSONArray meds = Cloud.cachedMeds(c);
        java.util.Map<String, org.json.JSONArray> rxOf = new java.util.HashMap<>();
        for (String[] pt : Cloud.patients(c)) { try { rxOf.put(pt[0], Cloud.list(c, "rx", pt[0])); } catch (Exception e) { rxOf.put(pt[0], new org.json.JSONArray()); } }
        java.util.Calendar cal = java.util.Calendar.getInstance();
        String today = String.format(java.util.Locale.US, "%04d-%02d-%02d", cal.get(java.util.Calendar.YEAR), cal.get(java.util.Calendar.MONTH) + 1, cal.get(java.util.Calendar.DAY_OF_MONTH));
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        NotificationChannel ch = new NotificationChannel("meds-stock", "מלאי נגמר ומרשם", NotificationManager.IMPORTANCE_HIGH);
        ch.setSound(android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_NOTIFICATION),
                new android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION).build());
        ch.enableVibration(true);
        nm.createNotificationChannel(ch);
        for (int i = 0; i < meds.length(); i++) {
            org.json.JSONObject m = meds.optJSONObject(i);
            if (m == null || !m.optBoolean("active", true) || "oxygen".equals(m.optString("form")) || !m.has("stock") || m.isNull("stock")) continue;
            double stock = m.optDouble("stock", -1);
            if (stock < 0 || stock > m.optDouble("alertQty", 10)) continue;
            String id = m.optString("id"), name = m.optString("name");
            if (today.equals(p.getString("stockNotified_" + id, ""))) continue;
            // days left = stock / use per day (not for "as needed")
            org.json.JSONArray times = m.optJSONArray("times");
            String rep = m.optString("repeat", "daily");
            double f = rep.equals("d2") ? 0.5 : rep.equals("d3") ? 1 / 3.0 : rep.equals("weekly") ? 1 / 7.0 : rep.equals("monthly") ? 1 / 30.0 : rep.equals("yearly") ? 1 / 365.0 : 1;
            double perDay = m.optBoolean("prn", false) ? 0 : m.optDouble("dose", 1) * (times == null ? 0 : times.length()) * f;
            java.util.Calendar out = java.util.Calendar.getInstance();
            if (perDay > 0) out.add(java.util.Calendar.DAY_OF_MONTH, (int) Math.floor(stock / perDay));
            String outYmd = String.format(java.util.Locale.US, "%04d-%02d-%02d", out.get(java.util.Calendar.YEAR), out.get(java.util.Calendar.MONTH) + 1, out.get(java.util.Calendar.DAY_OF_MONTH));
            String outDm = out.get(java.util.Calendar.DAY_OF_MONTH) + "." + (out.get(java.util.Calendar.MONTH) + 1);
            // latest prescription expiry for this medication (same name, or same first word)
            String until = null;
            org.json.JSONArray rx = rxOf.containsKey(m.optString("_pid", "main")) ? rxOf.get(m.optString("_pid", "main")) : new org.json.JSONArray();
            for (int j = 0; j < rx.length(); j++) {
                org.json.JSONObject r = rx.optJSONObject(j);
                if (r == null || r.optString("expiry").isEmpty() || !sameMed(r.optString("name"), name)) continue;
                if (until == null || r.optString("expiry").compareTo(until) > 0) until = r.optString("expiry");
            }
            boolean ok = until != null && until.compareTo(outYmd) > 0;
            String untilDm = until == null ? "" : Integer.parseInt(until.substring(8)) + "." + Integer.parseInt(until.substring(5, 7));
            String head = stock <= 0 ? "נגמר!" : "נשארו " + fmt(stock) + ", מספיק עד " + outDm + ".";
            String tail = ok ? "יש מרשם בתוקף עד " + untilDm + ", אפשר לקנות."
                    : (until != null ? "המרשם בתוקף רק עד " + untilDm + ". " : "") + "אין מרשם בתוקף לאחרי " + outDm + ". צריך לבקש מרשם חדש מהרופא.";
            String text = head + " " + tail;
            p.edit().putString("stockNotified_" + id, today).apply();
            PendingIntent openApp = PendingIntent.getActivity(c, 12, MedsWidget.openAppIntent(c), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            nm.notify(1400 + (id.hashCode() & 0xff), new Notification.Builder(c, "meds-stock")
                    .setSmallIcon(android.R.drawable.ic_dialog_alert)
                    .setContentTitle((m.optBoolean("_multi", false) ? m.optString("_pname") + " – " : "") + (ok ? "מלאי נמוך: " + name : "⚠️ " + name + ": אין מרשם בתוקף"))
                    .setContentText(text)
                    .setStyle(new Notification.BigTextStyle().bigText(text))
                    .setContentIntent(openApp)
                    .setAutoCancel(true)
                    .build());
        }
    }
    static String fmt(double v) { return v == Math.floor(v) ? String.valueOf((long) v) : String.valueOf(v); }
    static boolean sameMed(String a, String b) {
        String x = a.trim().toLowerCase().replaceAll("\\s+", " "), y = b.trim().toLowerCase().replaceAll("\\s+", " ");
        if (x.isEmpty() || y.isEmpty()) return false;
        return x.equals(y) || x.startsWith(y) || y.startsWith(x) || x.split(" ")[0].equals(y.split(" ")[0]);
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
