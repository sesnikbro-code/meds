package com.sesnikbro.medswidget;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Locale;

/** One dose of one medication at one time on one day. */
public class Dose {
    String date, time, medId, name, text, pid = "main", pname = "";
    double dose = 1;
    boolean hasStock;

    String key() { return date + "_" + medId + "_" + time.replace(":", ""); }

    static String ymd(Calendar c) { return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(c.getTime()); }

    static String amount(JSONObject m, double n) {
        String form = m.optString("form", "tablet");
        String num = (n == Math.floor(n)) ? String.valueOf((long) n) : String.valueOf(n);
        switch (form) {
            case "capsule": return num + (n == 1 ? " קפסולה" : " קפסולות");
            case "drops": return num + " טיפות";
            case "injection": return num + (n == 1 ? " זריקה" : " זריקות");
            case "liquid": return num + " מ\"ל";
            case "patch": return num + (n == 1 ? " מדבקה" : " מדבקות");
            case "oxygen": return num + " ליטר לדקה";
            default: return num + (n == 1 ? " טבליה" : " טבליות");
        }
    }

    /** Doses due on a date at a time (HH:MM), from the saved medication list. */
    static List<Dose> dueAt(JSONArray meds, String date, String time) {
        List<Dose> out = new ArrayList<>();
        for (int i = 0; i < meds.length(); i++) {
            JSONObject m = meds.optJSONObject(i);
            if (m == null || !m.optBoolean("active", true) || m.optBoolean("prn", false)) continue;
            if (!dueOn(meds, m, date, 0)) continue;
            JSONArray times = m.optJSONArray("times");
            if (times == null) continue;
            for (int t = 0; t < times.length(); t++) {
                if (!time.equals(times.optString(t))) continue;
                Dose d = new Dose();
                d.date = date; d.time = time; d.medId = m.optString("id"); d.name = m.optString("name");
                d.dose = m.optDouble("dose", 1);
                if (Double.isNaN(d.dose) || d.dose <= 0) d.dose = 1;
                d.hasStock = m.has("stock") && !m.isNull("stock");
                d.pid = m.optString("_pid", "main"); d.pname = m.optString("_pname", "");
                d.text = (m.optBoolean("_multi", false) && !d.pname.isEmpty() ? d.pname + " · " : "") + d.name + " – " + amount(m, d.dose);
                out.add(d);
            }
        }
        return out;
    }

    /** Same rule as the web app: start/end dates, repeat, and "only on the days of another medication". */
    static boolean dueOn(JSONArray meds, JSONObject m, String date, int depth) {
        String start = m.optString("start", ""), end = m.optString("end", "");
        if (start.equals("null")) start = "";
        if (!start.isEmpty() && date.compareTo(start) < 0) return false;
        if (!end.isEmpty() && !end.equals("null") && date.compareTo(end) > 0) return false;
        String with = m.optString("withMed", "");
        if (!with.isEmpty() && !with.equals("null") && depth < 3) {
            JSONObject other = null;
            for (int i = 0; i < meds.length(); i++) { JSONObject o = meds.optJSONObject(i); if (o != null && with.equals(o.optString("id"))) other = o; }
            if (other == null || !other.optBoolean("active", true) || !dueOn(meds, other, date, depth + 1)) return false;
        }
        return repeats(m.optString("repeat", "daily"), start, date);
    }

    /** Weekly / monthly / yearly medications, counted from the start date (same rule as the web app). */
    static boolean repeats(String r, String start, String date) {
        if (r == null || r.equals("daily") || start == null || start.isEmpty()) return true;
        try {
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
            Calendar d = Calendar.getInstance(), s = Calendar.getInstance();
            d.setTime(f.parse(date)); s.setTime(f.parse(start));
            if (r.equals("d2") || r.equals("d3")) {
                long diff = Math.round((d.getTimeInMillis() - s.getTimeInMillis()) / 86400000.0);
                return diff % (r.equals("d2") ? 2 : 3) == 0;
            }
            if (r.equals("weekly")) return d.get(Calendar.DAY_OF_WEEK) == s.get(Calendar.DAY_OF_WEEK);
            int last = d.getActualMaximum(Calendar.DAY_OF_MONTH);
            boolean sameDay = d.get(Calendar.DAY_OF_MONTH) == Math.min(s.get(Calendar.DAY_OF_MONTH), last);
            if (r.equals("monthly")) return sameDay;
            if (r.equals("yearly")) return sameDay && d.get(Calendar.MONTH) == s.get(Calendar.MONTH);
        } catch (Exception e) { return true; }
        return true;
    }

    /** The next moment (after now) when any medication is due: [millis, date, time] or null. */
    static Object[] next(JSONArray meds) {
        Calendar now = Calendar.getInstance();
        for (int day = 0; day < 370; day++) {
            Calendar c = Calendar.getInstance();
            c.add(Calendar.DAY_OF_YEAR, day);
            String date = ymd(c);
            java.util.TreeSet<String> times = new java.util.TreeSet<>();
            for (int i = 0; i < meds.length(); i++) {
                JSONObject m = meds.optJSONObject(i);
                JSONArray ts = m == null ? null : m.optJSONArray("times");
                if (ts != null) for (int t = 0; t < ts.length(); t++) times.add(ts.optString(t));
            }
            for (String t : times) {
                if (!t.matches("\\d{2}:\\d{2}") || dueAt(meds, date, t).isEmpty()) continue;
                Calendar at = (Calendar) c.clone();
                at.set(Calendar.HOUR_OF_DAY, Integer.parseInt(t.substring(0, 2)));
                at.set(Calendar.MINUTE, Integer.parseInt(t.substring(3, 5)));
                at.set(Calendar.SECOND, 0); at.set(Calendar.MILLISECOND, 0);
                if (at.getTimeInMillis() > now.getTimeInMillis() + 20000) return new Object[]{at.getTimeInMillis(), date, t};
            }
        }
        return null;
    }
}
