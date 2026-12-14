package il.kaspeibayit.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.NumberFormat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** ווידג'ט: יתרה, אשראי החודש, אחרי האשראי וההוראות, מזומן. המספרים מגיעים מהשרת (מה שהאתר חישב בפעם האחרונה) */
public class BalanceWidget extends AppWidgetProvider {
    static final String API = "https://opex.meny85502.workers.dev/api/summary";
    static final String REFRESH = "il.kaspeibayit.app.REFRESH";

    static void refreshAll(Context c) {
        Intent i = new Intent(c, BalanceWidget.class).setAction(REFRESH);
        c.sendBroadcast(i);
    }

    @Override public void onUpdate(Context c, AppWidgetManager m, int[] ids) { load(c, goAsync()); }

    @Override public void onReceive(Context c, Intent i) {
        super.onReceive(c, i);
        if (REFRESH.equals(i.getAction())) {
            draw(c, null, "מעדכן…");
            load(c, goAsync());
        }
    }

    private void load(Context c, PendingResult pr) {
        final Context ctx = c.getApplicationContext();
        new Thread(() -> {
            try {
                String tok = Prefs.token(ctx);
                if (tok.isEmpty()) { draw(ctx, null, "פתח את האפליקציה והתחבר"); return; }
                HttpURLConnection h = (HttpURLConnection) new URL(API).openConnection();
                h.setConnectTimeout(5000); h.setReadTimeout(7000); // חייב להסתיים בתוך 10 שניות של הווידג'ט
                h.setRequestProperty("Authorization", "Bearer " + tok);
                int code = h.getResponseCode();
                if (code == 401) { draw(ctx, null, "צריך להתחבר מחדש באפליקציה"); return; }
                InputStream in = code < 400 ? h.getInputStream() : h.getErrorStream();
                ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] buf = new byte[4096]; int n;
                while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
                String body = o.toString("UTF-8");
                if (code >= 400) { draw(ctx, null, "שגיאה מהשרת (" + code + ")"); return; }
                JSONObject j = new JSONObject(body);
                if (j.optBoolean("empty")) { draw(ctx, null, "פתח את האתר פעם אחת כדי לחשב"); return; }
                Prefs.setLast(ctx, body);
                draw(ctx, j, null);
            } catch (Throwable e) {
                // אין רשת: מציגים את מה שנשמר בפעם האחרונה, ואת סיבת התקלה בקצרה
                String why = e.getClass().getSimpleName().replace("Exception", "");
                try { String last = Prefs.last(ctx); draw(ctx, last.isEmpty() ? null : new JSONObject(last), "אין חיבור (" + why + ")"); }
                catch (Throwable e2) { draw(ctx, null, "אין חיבור (" + why + ")"); }
            } finally { if (pr != null) pr.finish(); }
        }).start();
    }

    private static String money(JSONObject j, String k) {
        if (j == null || j.isNull(k) || !j.has(k)) return "—";
        long v = j.optLong(k);
        String s = NumberFormat.getIntegerInstance(new Locale("he", "IL")).format(Math.abs(v));
        return (v < 0 ? "−" : "") + "₪" + s;
    }

    static void draw(Context c, JSONObject j, String msg) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        if (j == null) { try { String last = Prefs.last(c); if (!last.isEmpty()) j = new JSONObject(last); } catch (Exception e) { } } // משאירים את המספרים האחרונים על המסך
        if (j != null) {
            v.setTextViewText(R.id.balance, money(j, "balance"));
            v.setTextViewText(R.id.l1, "אשראי עד " + j.optString("month_end", "סוף החודש"));
            v.setTextViewText(R.id.v1, money(j, "credit_month"));
            v.setTextViewText(R.id.v2, money(j, "after"));
            v.setTextViewText(R.id.v3, money(j, "cash"));
        }
        String st = msg;
        if (st == null && j != null) {
            String bu = j.optString("bank_updated", "");
            st = "בנק עודכן " + when(bu) + " · נבדק " + new SimpleDateFormat("HH:mm", Locale.US).format(new Date());
        }
        v.setTextViewText(R.id.status, st == null ? "" : st);
        int fl = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        v.setOnClickPendingIntent(R.id.root, PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class), fl));
        v.setOnClickPendingIntent(R.id.refresh, PendingIntent.getBroadcast(c, 1, new Intent(c, BalanceWidget.class).setAction(REFRESH), fl));
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        m.updateAppWidget(new ComponentName(c, BalanceWidget.class), v);
    }

    private static String when(String iso) {
        try {
            if (iso == null || iso.isEmpty()) return "—";
            SimpleDateFormat in = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US);
            in.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
            Date d = in.parse(iso.length() > 19 ? iso.substring(0, 19) : iso);
            long min = (System.currentTimeMillis() - d.getTime()) / 60000;
            if (min < 2) return "עכשיו";
            if (min < 60) return "לפני " + min + " דק׳";
            if (min < 48 * 60) return "לפני " + (min / 60) + " שע׳";
            return "לפני " + (min / 1440) + " ימים";
        } catch (Exception e) { return "—"; }
    }
}
