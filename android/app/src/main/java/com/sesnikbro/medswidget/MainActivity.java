package com.sesnikbro.medswidget;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.List;

/** Settings screen of the alarm app: turn the alarm on, name, status, test ring, widget. */
public class MainActivity extends Activity {
    TextView status;
    final Handler h = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        root.setPadding(48, 64, 48, 48);
        root.setBackgroundColor(Color.WHITE);

        TextView title = text("ניהול תרופות אבא", 28, "#009C3B");
        title.setTypeface(null, Typeface.BOLD);
        root.addView(title);
        root.addView(text("שעון מעורר לתרופות: הטלפון יצלצל בשעת כל תרופה, גם כשהאפליקציה סגורה. אם מישהו כבר סימן שנתן את התרופה, הוא לא יצלצל.", 16, "#333333"));

        Switch on = new Switch(this);
        on.setText("צלצול פעיל בטלפון הזה");
        on.setTextSize(20);
        on.setChecked(Cloud.prefs(this).getBoolean("enabled", true));
        on.setPadding(0, 32, 0, 16);
        on.setOnCheckedChangeListener((v, checked) -> { Cloud.prefs(this).edit().putBoolean("enabled", checked).apply(); refresh(); });
        root.addView(on);

        Switch given = new Switch(this);
        given.setText("התראה כשמישהו אחר נותן תרופה");
        given.setTextSize(18);
        given.setChecked(Cloud.prefs(this).getBoolean("givenAlerts", true));
        given.setPadding(0, 8, 0, 16);
        given.setOnCheckedChangeListener((v, checked) -> Cloud.prefs(this).edit().putBoolean("givenAlerts", checked).apply());
        root.addView(given);

        Switch rxSw = new Switch(this);
        rxSw.setText("צלצול כשמרשם או מלאי עומדים להיגמר");
        rxSw.setTextSize(18);
        rxSw.setChecked(Cloud.prefs(this).getBoolean("rxAlerts", true));
        rxSw.setPadding(0, 8, 0, 16);
        rxSw.setOnCheckedChangeListener((v, checked) -> Cloud.prefs(this).edit().putBoolean("rxAlerts", checked).apply());
        root.addView(rxSw);

        root.addView(text("השם שיופיע ליד סימון \"לקחתי\" מהצלצול:", 16, "#333333"));
        EditText name = new EditText(this);
        name.setText(Cloud.prefs(this).getString("name", ""));
        name.setHint("למשל: נועה");
        name.setOnFocusChangeListener((v, f) -> { if (!f) Cloud.prefs(this).edit().putString("name", name.getText().toString().trim()).apply(); });
        root.addView(name);

        status = text("בודק…", 18, "#002776");
        status.setPadding(0, 32, 0, 32);
        root.addView(status);

        Button openApp = button("פתח את אפליקציית התרופות");
        openApp.setOnClickListener(v -> { saveName(name); startActivity(MedsWidget.openAppIntent(this)); });
        root.addView(openApp);
        Button test = button("בדיקת צלצול");
        test.setOnClickListener(v -> { saveName(name); testRing(); });
        root.addView(test);
        Button widget = button("הוסף וידג'ט גדול למסך הבית");
        widget.setOnClickListener(v -> {
            AppWidgetManager mgr = AppWidgetManager.getInstance(this);
            if (mgr.isRequestPinAppWidgetSupported()) mgr.requestPinAppWidget(new ComponentName(this, MedsWidget.class), null, null);
        });
        root.addView(widget);
        Button perms = button("הרשאות (אם לא מצלצל)");
        perms.setOnClickListener(v -> askPermissions(true));
        root.addView(perms);

        ScrollView sv = new ScrollView(this);
        sv.addView(root);
        setContentView(sv);
        askPermissions(false);
    }

    void saveName(EditText name) { Cloud.prefs(this).edit().putString("name", name.getText().toString().trim()).apply(); }

    TextView text(String s, int size, String color) {
        TextView t = new TextView(this);
        t.setText(s); t.setTextSize(size); t.setTextColor(Color.parseColor(color));
        t.setGravity(Gravity.START); t.setPadding(0, 12, 0, 12);
        return t;
    }

    Button button(String s) {
        Button bt = new Button(this);
        bt.setText(s); bt.setAllCaps(false); bt.setTextSize(18);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.setMargins(0, 12, 0, 0);
        bt.setLayoutParams(lp);
        return bt;
    }

    void askPermissions(boolean openSettings) {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
        if (!openSettings) return;
        try {
            if (!Alarms.canExact(this) && Build.VERSION.SDK_INT >= 31) {
                startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + getPackageName())));
                return;
            }
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (Build.VERSION.SDK_INT >= 34 && !nm.canUseFullScreenIntent()) {
                startActivity(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + getPackageName())));
                return;
            }
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
        } catch (Exception e) {
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
        }
    }

    @Override
    protected void onResume() { super.onResume(); refresh(); }

    void refresh() {
        status.setText("מתעדכן מהענן…");
        new Thread(() -> {
            String err = null;
            try { Cloud.syncMeds(this); } catch (Exception e) { err = "אין חיבור לענן כרגע. משתמש ברשימה השמורה."; }
            String next = Alarms.schedule(this);
            MedsWidget.refresh(getApplicationContext());
            int count = Cloud.cachedMeds(this).length();
            final String msg = (!Cloud.prefs(this).getBoolean("enabled", true) ? "הצלצול כבוי בטלפון הזה."
                    : next == null ? "אין תרופות מתוזמנות."
                    : "הצלצול הבא: " + niceNext(next)) + "\n" + count + " תרופות ברשימה." + (err != null ? "\n" + err : "");
            h.post(() -> status.setText(msg));
        }).start();
    }

    String niceNext(String next) {
        String[] p = next.split(" ");
        String today = Dose.ymd(java.util.Calendar.getInstance());
        java.util.Calendar t = java.util.Calendar.getInstance(); t.add(java.util.Calendar.DAY_OF_YEAR, 1);
        String day = p[0].equals(today) ? "היום" : p[0].equals(Dose.ymd(t)) ? "מחר" : p[0];
        return day + " ב-" + p[1];
    }

    void testRing() {
        Dose d = new Dose();
        d.date = Dose.ymd(java.util.Calendar.getInstance()); d.time = "בדיקה"; d.medId = "test"; d.text = "זו בדיקה של הצלצול";
        Toast.makeText(this, "מצלצל בעוד 5 שניות. אפשר לנעול את המסך.", Toast.LENGTH_LONG).show();
        h.postDelayed(() -> {
            List<Dose> l = new ArrayList<>(); l.add(d);
            AlarmReceiver.ring(getApplicationContext(), d.date, d.time, l, true);
        }, 5000);
    }
}
