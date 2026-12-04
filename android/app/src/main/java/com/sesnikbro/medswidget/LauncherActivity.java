package com.sesnikbro.medswidget;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.os.Bundle;

/**
 * Opening the app the first time asks to place the big widget on the home screen.
 * Once the widget is there, opening the app just opens the medication app.
 */
public class LauncherActivity extends Activity {
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        AppWidgetManager mgr = AppWidgetManager.getInstance(this);
        ComponentName widget = new ComponentName(this, MedsWidget.class);
        boolean placed = mgr.getAppWidgetIds(widget).length > 0;
        if (!placed && mgr.isRequestPinAppWidgetSupported()) {
            mgr.requestPinAppWidget(widget, null, null);
        } else {
            startActivity(MedsWidget.openAppIntent(this));
        }
        finish();
    }
}
