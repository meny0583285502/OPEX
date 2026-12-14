package il.kaspeibayit.app;

import android.content.Context;
import android.content.SharedPreferences;

final class Prefs {
    private static SharedPreferences p(Context c) { return c.getSharedPreferences("kb", Context.MODE_PRIVATE); }
    static String token(Context c) { return p(c).getString("token", ""); }
    static void setToken(Context c, String t) { p(c).edit().putString("token", t).apply(); }
    static String last(Context c) { return p(c).getString("last", ""); }
    static void setLast(Context c, String j) { p(c).edit().putString("last", j).apply(); }
}
