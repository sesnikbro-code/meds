package com.sesnikbro.medswidget;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

/** Talks to the family's Firestore (the same data the web app uses), through the REST API. */
public class Cloud {
    static final String API_KEY = "AIzaSyASjBOlNBWpXJ5wXCufxBn4la2-uGIoFxk";
    static final String PROJECT = "meds-aba";
    static final String FAMILY = "aba-M12xEF856yWKOCxe";
    static final String DOCS = "projects/" + PROJECT + "/databases/(default)/documents";
    static final String BASE = "https://firestore.googleapis.com/v1/" + DOCS + "/families/" + FAMILY;

    /** Several patients: the first (אבא, id "main") at the family root as before, others under patients/{id}. */
    static String path(String pid) { return "families/" + FAMILY + (pid == null || pid.isEmpty() || pid.equals("main") ? "" : "/patients/" + pid); }
    static String base(String pid) { return "https://firestore.googleapis.com/v1/" + DOCS + "/" + path(pid); }

    /** [ [id, name], ... ] — from the family's patients list (default: only אבא). */
    static java.util.List<String[]> patients(Context c) {
        java.util.List<String[]> out = new java.util.ArrayList<>();
        try {
            String res = http("GET", BASE + "/patients?pageSize=50", null, token(c), null);
            JSONArray docs = res == null ? null : new JSONObject(res).optJSONArray("documents");
            java.util.List<JSONObject> l = new java.util.ArrayList<>();
            if (docs != null) for (int i = 0; i < docs.length(); i++) {
                JSONObject d = docs.getJSONObject(i), f = d.optJSONObject("fields");
                if (f == null) continue;
                String n = d.optString("name");
                JSONObject p = new JSONObject().put("id", n.substring(n.lastIndexOf('/') + 1))
                        .put("name", String.valueOf(value(f.optJSONObject("name"))))
                        .put("order", value(f.optJSONObject("order")) instanceof Double ? (Double) value(f.optJSONObject("order")) : 99);
                l.add(p);
            }
            l.sort((a, b) -> Double.compare(a.optDouble("order", 99), b.optDouble("order", 99)));
            JSONArray save = new JSONArray();
            for (JSONObject p : l) save.put(p);
            if (save.length() > 0) prefs(c).edit().putString("patients", save.toString()).apply();
        } catch (Exception ignored) { /* use the saved list */ }
        try {
            JSONArray a = new JSONArray(prefs(c).getString("patients", "[]"));
            for (int i = 0; i < a.length(); i++) out.add(new String[]{a.getJSONObject(i).optString("id"), a.getJSONObject(i).optString("name")});
        } catch (Exception ignored) { }
        if (out.isEmpty()) out.add(new String[]{"main", "אבא"});
        return out;
    }

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("meds", Context.MODE_PRIVATE); }

    static String http(String method, String url, String body, String token, String contentType) throws Exception {
        HttpURLConnection con = (HttpURLConnection) new URL(url).openConnection();
        con.setRequestMethod(method);
        con.setConnectTimeout(15000);
        con.setReadTimeout(15000);
        if (token != null) con.setRequestProperty("Authorization", "Bearer " + token);
        if (body != null) {
            con.setDoOutput(true);
            con.setRequestProperty("Content-Type", contentType != null ? contentType : "application/json; charset=utf-8");
            try (OutputStream os = con.getOutputStream()) { os.write(body.getBytes(StandardCharsets.UTF_8)); }
        }
        int code = con.getResponseCode();
        InputStream is = code < 400 ? con.getInputStream() : con.getErrorStream();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        if (is != null) { byte[] buf = new byte[8192]; int n; while ((n = is.read(buf)) > 0) out.write(buf, 0, n); is.close(); }
        String res = out.toString("UTF-8");
        if (code == 404) return null;
        if (code >= 400) throw new Exception("HTTP " + code + ": " + res);
        return res;
    }

    /** Anonymous sign-in, kept between runs (refreshed when it expires). */
    static synchronized String token(Context c) throws Exception {
        SharedPreferences p = prefs(c);
        String id = p.getString("idToken", null);
        long exp = p.getLong("idExp", 0);
        if (id != null && exp > System.currentTimeMillis() + 60000) return id;
        String refresh = p.getString("refreshToken", null);
        JSONObject j;
        if (refresh != null) {
            try {
                j = new JSONObject(http("POST", "https://securetoken.googleapis.com/v1/token?key=" + API_KEY,
                        "grant_type=refresh_token&refresh_token=" + URLEncoder.encode(refresh, "UTF-8"), null,
                        "application/x-www-form-urlencoded"));
                id = j.getString("id_token");
                p.edit().putString("idToken", id).putString("refreshToken", j.getString("refresh_token"))
                        .putLong("idExp", System.currentTimeMillis() + Long.parseLong(j.getString("expires_in")) * 1000).apply();
                return id;
            } catch (Exception e) { /* sign up again */ }
        }
        j = new JSONObject(http("POST", "https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=" + API_KEY,
                "{\"returnSecureToken\":true}", null, null));
        id = j.getString("idToken");
        p.edit().putString("idToken", id).putString("refreshToken", j.getString("refreshToken"))
                .putLong("idExp", System.currentTimeMillis() + Long.parseLong(j.getString("expiresIn")) * 1000).apply();
        return id;
    }

    static Object value(JSONObject v) {
        if (v == null) return null;
        if (v.has("stringValue")) return v.optString("stringValue");
        if (v.has("integerValue")) return Double.parseDouble(v.optString("integerValue"));
        if (v.has("doubleValue")) return v.optDouble("doubleValue");
        if (v.has("booleanValue")) return v.optBoolean("booleanValue");
        if (v.has("arrayValue")) {
            JSONArray out = new JSONArray();
            JSONArray a = v.optJSONObject("arrayValue").optJSONArray("values");
            if (a != null) for (int i = 0; i < a.length(); i++) out.put(value(a.optJSONObject(i)));
            return out;
        }
        if (v.has("nullValue")) return JSONObject.NULL;
        return null;
    }

    /** All documents of a collection under the family, as plain JSON objects. */
    static JSONArray list(Context c, String col) throws Exception { return list(c, col, "main"); }
    static JSONArray list(Context c, String col, String pid) throws Exception {
        String res = http("GET", base(pid) + "/" + col + "?pageSize=300", null, token(c), null);
        JSONArray out = new JSONArray();
        if (res == null) return out;
        JSONArray docs = new JSONObject(res).optJSONArray("documents");
        if (docs != null) for (int i = 0; i < docs.length(); i++) {
            JSONObject f = docs.getJSONObject(i).optJSONObject("fields");
            if (f == null) continue;
            JSONObject m = new JSONObject();
            java.util.Iterator<String> it = f.keys();
            while (it.hasNext()) { String k = it.next(); Object v = value(f.optJSONObject(k)); if (v != null) m.put(k, v); }
            out.put(m);
        }
        return out;
    }

    /** Downloads the medication list and saves it on the phone (used even without internet). */
    static void syncMeds(Context c) throws Exception {
        java.util.List<String[]> pts = patients(c);
        JSONArray meds = new JSONArray();
        for (String[] pt : pts) {
        String res = http("GET", base(pt[0]) + "/meds?pageSize=300", null, token(c), null);
        if (res != null) {
            JSONArray docs = new JSONObject(res).optJSONArray("documents");
            if (docs != null) for (int i = 0; i < docs.length(); i++) {
                JSONObject f = docs.getJSONObject(i).optJSONObject("fields");
                if (f == null) continue;
                JSONObject m = new JSONObject();
                java.util.Iterator<String> it = f.keys();
                while (it.hasNext()) { String k = it.next(); Object v = value(f.optJSONObject(k)); if (v != null) m.put(k, v); }
                m.put("_pid", pt[0]).put("_pname", pt[1]).put("_multi", pts.size() > 1);
                meds.put(m);
            }
        }
        }
        prefs(c).edit().putString("meds", meds.toString()).putLong("syncedAt", System.currentTimeMillis()).apply();
    }

    static JSONArray cachedMeds(Context c) {
        try { return new JSONArray(prefs(c).getString("meds", "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    static boolean isTaken(Context c, String key) throws Exception {
        return http("GET", BASE + "/log/" + key, null, token(c), null) != null;
    }
    static boolean isTaken(Context c, Dose d) throws Exception {
        return http("GET", base(d.pid) + "/log/" + d.key(), null, token(c), null) != null;
    }

    /** Keys of everything marked as taken on a date (one query). */
    static java.util.Set<String> takenOn(Context c, String date) throws Exception {
        java.util.Set<String> keys = new java.util.HashSet<>();
        for (String[] pt : patients(c)) keys.addAll(takenOn(c, date, pt[0]));
        return keys;
    }
    static java.util.Set<String> takenOn(Context c, String date, String pid) throws Exception {
        String body = "{\"structuredQuery\":{\"from\":[{\"collectionId\":\"log\"}],\"where\":{\"fieldFilter\":{\"field\":{\"fieldPath\":\"date\"},\"op\":\"EQUAL\",\"value\":{\"stringValue\":\"" + date + "\"}}}}}";
        String res = http("POST", base(pid) + ":runQuery", body, token(c), null);
        java.util.Set<String> keys = new java.util.HashSet<>();
        JSONArray arr = new JSONArray(res == null ? "[]" : res);
        for (int i = 0; i < arr.length(); i++) {
            JSONObject d = arr.getJSONObject(i).optJSONObject("document");
            if (d != null) { String n = d.optString("name"); keys.add(n.substring(n.lastIndexOf('/') + 1)); }
        }
        return keys;
    }

    /** Full log entries of a date (for "someone gave a medication" alerts). */
    static JSONArray logOn(Context c, String date) throws Exception { return logOn(c, date, "main"); }
    static JSONArray logOn(Context c, String date, String pid) throws Exception {
        String body = "{\"structuredQuery\":{\"from\":[{\"collectionId\":\"log\"}],\"where\":{\"fieldFilter\":{\"field\":{\"fieldPath\":\"date\"},\"op\":\"EQUAL\",\"value\":{\"stringValue\":\"" + date + "\"}}}}}";
        String res = http("POST", base(pid) + ":runQuery", body, token(c), null);
        JSONArray out = new JSONArray();
        JSONArray arr = new JSONArray(res == null ? "[]" : res);
        for (int i = 0; i < arr.length(); i++) {
            JSONObject d = arr.getJSONObject(i).optJSONObject("document");
            if (d == null || d.optJSONObject("fields") == null) continue;
            JSONObject f = d.getJSONObject("fields"), e = new JSONObject();
            java.util.Iterator<String> it = f.keys();
            while (it.hasNext()) { String k = it.next(); Object v = value(f.optJSONObject(k)); if (v != null) e.put(k, v); }
            out.put(e);
        }
        return out;
    }

    static JSONObject str(String s) throws Exception { return new JSONObject().put("stringValue", s); }

    /** Marks doses as taken, exactly like the "לקחתי" button in the web app. */
    static void markTaken(Context c, Dose d, String by) throws Exception {
        JSONObject fields = new JSONObject()
                .put("date", str(d.date)).put("medId", str(d.medId)).put("time", str(d.time))
                .put("at", new JSONObject().put("integerValue", String.valueOf(System.currentTimeMillis())))
                .put("by", str(by));
        JSONArray writes = new JSONArray();
        writes.put(new JSONObject().put("update", new JSONObject().put("name", DOCS + "/" + path(d.pid) + "/log/" + d.key()).put("fields", fields)));
        if (d.hasStock) {
            writes.put(new JSONObject().put("transform", new JSONObject()
                    .put("document", DOCS + "/" + path(d.pid) + "/meds/" + d.medId)
                    .put("fieldTransforms", new JSONArray().put(new JSONObject().put("fieldPath", "stock")
                            .put("increment", new JSONObject().put("doubleValue", -d.dose))))));
        }
        http("POST", "https://firestore.googleapis.com/v1/" + DOCS + ":commit", new JSONObject().put("writes", writes).toString(), token(c), null);
    }
}
