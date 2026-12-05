package com.sesnikbro.medswidget;

import android.app.Activity;
import android.app.NotificationManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.media.AudioAttributes;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.List;

/** The ringing screen: who needs which medication now, with "taken" and "snooze". */
public class AlarmActivity extends Activity {
    Ringtone tone;
    Vibrator vib;
    final Handler h = new Handler(Looper.getMainLooper());
    List<Dose> pending = new ArrayList<>();
    String date, time;
    TextView list;
    boolean test;
    long since;
    boolean decided; // taken / snoozed / stopped — otherwise it rings again in 5 minutes
    static final int NAG_MIN = 5;
    static final long NAG_FOR = 3 * 60 * 60 * 1000L;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        date = getIntent().getStringExtra("date");
        time = getIntent().getStringExtra("time");
        test = getIntent().getBooleanExtra("test", false);
        since = getIntent().getLongExtra("since", System.currentTimeMillis());
        if (test) {
            Dose d = new Dose(); d.text = "זו בדיקה של הצלצול"; pending.add(d);
        } else pending = Dose.dueAt(Cloud.cachedMeds(this), date, time);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        root.setGravity(Gravity.CENTER);
        root.setPadding(48, 48, 48, 48);
        root.setBackgroundColor(Color.parseColor("#009C3B"));

        TextView title = new TextView(this);
        title.setText("⏰ הגיע הזמן לתרופות\n" + time);
        title.setTextSize(30); title.setTypeface(null, Typeface.BOLD);
        title.setTextColor(Color.WHITE); title.setGravity(Gravity.CENTER);
        root.addView(title);

        list = new TextView(this);
        list.setTextSize(24); list.setTextColor(Color.parseColor("#FFDF00"));
        list.setGravity(Gravity.CENTER); list.setPadding(0, 40, 0, 40);
        root.addView(list);
        showList();

        Button take = button("לקחתי ✓", "#FFDF00", "#002776");
        take.setOnClickListener(v -> takeAll());
        root.addView(take);
        Button snooze = button("דחה 10 דקות", "#FFFFFF", "#009C3B");
        snooze.setOnClickListener(v -> { decided = true; if (test) { finishAlarm(); return; } Alarms.snooze(this, date, time, 10, since); Toast.makeText(this, "יצלצל שוב בעוד 10 דקות", Toast.LENGTH_LONG).show(); finishAlarm(); });
        root.addView(snooze);
        Button close = button("השתק (יזכיר שוב בעוד " + NAG_MIN + " דק׳)", "#00843A", "#FFFFFF");
        close.setOnClickListener(v -> { nag(); finishAlarm(); });
        root.addView(close);
        Button stop = button("עצור את התזכורת", "#B3261E", "#FFFFFF");
        stop.setOnClickListener(v -> { decided = true; Alarms.cancelSnooze(this); Toast.makeText(this, "התזכורת נעצרה. התרופה עדיין לא סומנה", Toast.LENGTH_LONG).show(); finishAlarm(); });
        root.addView(stop);
        setContentView(root);

        startRinging();
        h.postDelayed(() -> { nag(); finishAlarm(); }, 60 * 1000); // rings for a minute; if ignored, again in 5 minutes
        if (!test) h.postDelayed(this::pollTaken, 15000);
    }

    Button button(String text, String bg, String fg) {
        Button bt = new Button(this);
        bt.setText(text); bt.setTextSize(24); bt.setAllCaps(false);
        bt.setBackgroundColor(Color.parseColor(bg)); bt.setTextColor(Color.parseColor(fg));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 170);
        lp.setMargins(0, 18, 0, 0);
        bt.setLayoutParams(lp);
        return bt;
    }

    void showList() {
        StringBuilder sb = new StringBuilder();
        for (Dose d : pending) { if (sb.length() > 0) sb.append("\n"); sb.append(d.text); }
        list.setText(sb.toString());
    }

    void startRinging() {
        try {
            Uri u = RingtoneManager.getActualDefaultRingtoneUri(this, RingtoneManager.TYPE_ALARM);
            if (u == null) u = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            tone = RingtoneManager.getRingtone(this, u);
            tone.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            if (android.os.Build.VERSION.SDK_INT >= 28) tone.setLooping(true);
            tone.play();
        } catch (Exception ignored) { }
        try {
            vib = getSystemService(Vibrator.class);
            vib.vibrate(VibrationEffect.createWaveform(new long[]{0, 800, 600}, 0));
        } catch (Exception ignored) { }
    }

    // If someone else marked it meanwhile, stop ringing.
    void pollTaken() {
        new Thread(() -> {
            List<Dose> still = new ArrayList<>();
            for (Dose d : pending) {
                try { if (!Cloud.isTaken(this, d.key())) still.add(d); } catch (Exception e) { still.add(d); }
            }
            h.post(() -> {
                if (isFinishing()) return;
                pending = still;
                if (pending.isEmpty()) { decided = true; Alarms.cancelSnooze(this); Toast.makeText(this, "כבר סומן שנלקח", Toast.LENGTH_LONG).show(); finishAlarm(); }
                else { showList(); h.postDelayed(this::pollTaken, 15000); }
            });
        }).start();
    }

    /** Nobody answered: ring again in 5 minutes (only if still not taken), for up to 3 hours. */
    void nag() {
        if (decided || test || date == null) return;
        decided = true;
        if (System.currentTimeMillis() - since > NAG_FOR) return;
        Alarms.snooze(this, date, time, NAG_MIN, since);
    }

    void takeAll() {
        decided = true;
        if (!test) Alarms.cancelSnooze(this);
        if (test) { Toast.makeText(this, "הבדיקה עברה ✓", Toast.LENGTH_LONG).show(); finishAlarm(); return; }
        String by = Cloud.prefs(this).getString("name", "");
        final List<Dose> todo = new ArrayList<>(pending);
        stopRinging();
        new Thread(() -> {
            boolean ok = true;
            for (Dose d : todo) { try { Cloud.markTaken(this, d, by); } catch (Exception e) { ok = false; } }
            final boolean fine = ok;
            MedsWidget.refresh(getApplicationContext());
            h.post(() -> {
                Toast.makeText(this, fine ? "סומן שנלקח ✓" : "אין אינטרנט – סמן באפליקציה", Toast.LENGTH_LONG).show();
                finishAlarm();
            });
        }).start();
    }

    void stopRinging() {
        try { if (tone != null) tone.stop(); } catch (Exception ignored) { }
        try { if (vib != null) vib.cancel(); } catch (Exception ignored) { }
    }

    void finishAlarm() {
        stopRinging();
        h.removeCallbacksAndMessages(null);
        getSystemService(NotificationManager.class).cancel(AlarmReceiver.NOTIF_ID);
        finish();
    }

    @Override
    protected void onDestroy() { nag(); stopRinging(); super.onDestroy(); }
}
