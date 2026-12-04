package com.sesnikbro.medswidget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;

/** Big, resizable home-screen widget that opens the medication app. */
public class MedsWidget extends AppWidgetProvider {
    static Intent openAppIntent(Context c) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(c.getString(R.string.app_url)));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return i;
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager mgr, int[] ids) {
        PendingIntent pi = PendingIntent.getActivity(c, 0, openAppIntent(c),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        for (int id : ids) {
            RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
            v.setOnClickPendingIntent(R.id.root, pi);
            mgr.updateAppWidget(id, v);
        }
    }
}
