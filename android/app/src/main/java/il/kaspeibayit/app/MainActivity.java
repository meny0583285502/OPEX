package il.kaspeibayit.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** האפליקציה: האתר של כספי הבית בתוך חלון מלא, ושמירת החיבור בשביל הווידג'ט. חתומה במפתח קבוע */
public class MainActivity extends Activity {
    static final String SITE = "https://meny0583285502.github.io/OPEX/";
    private WebView web;
    private ValueCallback<Uri[]> fileCb;
    private final Handler h = new Handler(Looper.getMainLooper());
    private final Runnable grab = new Runnable() { public void run() { grabToken(); h.postDelayed(this, 10000); } };

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().setStatusBarColor(0xFF1C3B8F);
        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(false);
        s.setTextZoom(100);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl(); String sc = u.getScheme();
                if ("http".equals(sc) || "https".equals(sc)) {
                    if (u.toString().startsWith(SITE)) return false;
                    try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException e) { }
                    return true;
                }
                return true; // kaspeibayit:// (הגשר במחשב) לא רלוונטי בטלפון
            }
            @Override public void onPageFinished(WebView v, String url) { grabToken(); }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                try { startActivityForResult(p.createIntent(), 7); } catch (Exception e) { fileCb = null; return false; }
                return true;
            }
        });
        if (b != null) web.restoreState(b); else web.loadUrl(SITE);
    }

    /** קורא מהאתר את החיבור (טוקן) ושומר אותו לווידג'ט */
    private void grabToken() {
        if (web == null) return;
        web.evaluateJavascript("(function(){try{return localStorage.getItem('kb_token')||''}catch(e){return ''}})()", v -> {
            String t = v == null ? "" : v.replace("\"", "").trim();
            if ("null".equals(t)) t = "";
            String old = Prefs.token(this);
            if (!t.equals(old)) { Prefs.setToken(this, t); BalanceWidget.refreshAll(this); }
        });
    }

    @Override protected void onResume() { super.onResume(); h.post(grab); }
    @Override protected void onPause() { super.onPause(); h.removeCallbacks(grab); grabToken(); BalanceWidget.refreshAll(this); }
    @Override protected void onSaveInstanceState(Bundle o) { super.onSaveInstanceState(o); web.saveState(o); }
    @Override public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }
    @Override protected void onActivityResult(int req, int res, Intent data) {
        if (req == 7 && fileCb != null) { fileCb.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data)); fileCb = null; return; }
        super.onActivityResult(req, res, data);
    }
}
