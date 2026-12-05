package com.sesnikbro.medswidget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

/** Big, resizable home-screen widget: opens the app, and shows a red bubble with doses not taken yet today. */
public class MedsWidget extends AppWidgetProvider {
    static Intent openAppIntent(Context c) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(c.getString(R.string.app_url)));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return i;
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager mgr, int[] ids) {
        draw(c, null, null);
        final PendingResult pr = goAsync();
        new Thread(() -> { try { refresh(c); } finally { pr.finish(); } }).start();
    }

    /** Download the latest state and redraw (call from a background thread). */
    static void refresh(Context c) {
        try { Cloud.syncMeds(c); } catch (Exception ignored) { }
        Calendar now = Calendar.getInstance();
        String date = Dose.ymd(now);
        String hm = String.format(java.util.Locale.US, "%02d:%02d", now.get(Calendar.HOUR_OF_DAY), now.get(Calendar.MINUTE));
        JSONArray meds = Cloud.cachedMeds(c);
        TreeSet<String> times = new TreeSet<>();
        for (int i = 0; i < meds.length(); i++) {
            JSONObject m = meds.optJSONObject(i);
            JSONArray ts = m == null ? null : m.optJSONArray("times");
            if (ts != null) for (int t = 0; t < ts.length(); t++) times.add(ts.optString(t));
        }
        List<Dose> due = new ArrayList<>();
        for (String t : times) if (t.compareTo(hm) <= 0) due.addAll(Dose.dueAt(meds, date, t));
        List<Dose> pending = new ArrayList<>();
        try {
            Set<String> taken = Cloud.takenOn(c, date);
            for (Dose d : due) if (!taken.contains(d.key())) pending.add(d);
        } catch (Exception e) {
            draw(c, null, null); // offline: keep it simple
            return;
        }
        Object[] next = Dose.next(meds);
        String nextTxt = next == null ? "" : ((String) next[1]).equals(date) ? "הבא: " + next[2] : "הבא: מחר " + next[2];
        String status;
        if (pending.isEmpty()) status = "הכל נלקח ✓" + (nextTxt.isEmpty() ? "" : " · " + nextTxt);
        else {
            StringBuilder sb = new StringBuilder("לא נלקח: ");
            for (int i = 0; i < pending.size(); i++) {
                if (i > 0) sb.append(", ");
                if (i == 4) { sb.append("ועוד ").append(pending.size() - 4); break; }
                sb.append(pending.get(i).name).append(" ").append(pending.get(i).time);
            }
            status = sb.toString();
        }
        draw(c, pending.isEmpty() ? null : String.valueOf(pending.size()), status);
    }

    static void draw(Context c, String badge, String status) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(c);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(c, MedsWidget.class));
        if (ids.length == 0) return;
        PendingIntent pi = PendingIntent.getActivity(c, 0, openAppIntent(c),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        v.setOnClickPendingIntent(R.id.root, pi);
        if (badge != null) { v.setViewVisibility(R.id.badge, View.VISIBLE); v.setTextViewText(R.id.badge, badge); }
        else v.setViewVisibility(R.id.badge, View.GONE);
        if (status != null) v.setTextViewText(R.id.status, status);
        for (int id : ids) mgr.updateAppWidget(id, v);
    }
}
