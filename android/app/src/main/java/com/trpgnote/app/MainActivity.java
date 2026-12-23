package com.trpgnote.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ProgressBar;

import java.io.ByteArrayInputStream;
import java.io.IOException;

public final class MainActivity extends Activity {
    private static final int OPEN_DOCUMENT = 7320;
    private WebView webView;
    private ProgressBar spinner;
    private ValueCallback<Uri[]> picker;
    private ExportBridge exports;
    private volatile LocalServer server;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xfffaf9fd);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                Insets p = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(p.left, p.top, p.right, p.bottom);
                return WindowInsets.CONSUMED;
            });
            root.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
        webView = new WebView(this);
        root.addView(webView);
        spinner = new ProgressBar(this);
        root.addView(spinner, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
        setContentView(root);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportMultipleWindows(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false);
        exports = new ExportBridge(this, webView);
        webView.addJavascriptInterface(exports, "TRPGExport");
        webView.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result,
                                                        FileChooserParams options) {
                if (picker != null) picker.onReceiveValue(null);
                picker = result;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, options.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE)
                    .putExtra(Intent.EXTRA_LOCAL_ONLY, true);
                try {
                    startActivityForResult(intent, OPEN_DOCUMENT);
                } catch (android.content.ActivityNotFoundException ex) {
                    picker.onReceiveValue(null);
                    picker = null;
                }
                return true;
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            private boolean allowed(WebResourceRequest req) {
                Uri uri = req.getUrl();
                LocalServer local = server;
                return local != null && local.origin.equals(uri.getScheme() + "://" + uri.getEncodedAuthority())
                    && (!req.isForMainFrame() || !uri.getPath().startsWith("/api/"));
            }

            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return !req.isForMainFrame() || !allowed(req);
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                if (allowed(req)) return null;
                return new WebResourceResponse("text/plain", "utf-8", 403, "Offline",
                    null, new ByteArrayInputStream(new byte[0]));
            }

            @Override public void onPageFinished(WebView view, String url) {
                spinner.setVisibility(View.GONE);
            }
        });
        connect();
    }

    private void connect() {
        spinner.setVisibility(View.VISIBLE);
        new Thread(() -> {
            try {
                LocalServer local = LocalServer.start(getApplicationContext());
                runOnUiThread(() -> {
                    if (isDestroyed() || isFinishing()) return;
                    server = local;
                    CookieManager.getInstance().setCookie(local.origin,
                        "trpg_app=" + local.session + "; Path=/; HttpOnly; SameSite=Lax", accepted -> {
                            if (isDestroyed() || isFinishing()) return;
                            if (accepted) webView.loadUrl(local.origin + "/web/");
                            else showFailure();
                        });
                });
            } catch (IOException e) {
                runOnUiThread(this::showFailure);
            }
        }, "trpg-start").start();
    }

    private void showFailure() {
        if (isDestroyed() || isFinishing()) return;
        spinner.setVisibility(View.GONE);
        new AlertDialog.Builder(this).setTitle("无法打开本机笔记")
            .setMessage("请检查设备剩余空间后重试。请勿卸载或清除应用数据，以免丢失未备份的资料。")
            .setPositiveButton("重试", (dialog, which) -> connect())
            .setNegativeButton("退出", (dialog, which) -> finish()).setCancelable(false).show();
    }

    @Override protected void onResume() {
        super.onResume();
        if (server != null && !server.alive()) connect();
    }

    @Override protected void onActivityResult(int code, int status, Intent data) {
        if (exports.onActivityResult(code, status, data)) return;
        if (code == OPEN_DOCUMENT && picker != null) {
            Uri[] result = null;
            if (status == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    result = new Uri[data.getClipData().getItemCount()];
                    for (int i = 0; i < result.length; i++) result[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) result = new Uri[]{data.getData()};
                if (result != null) {
                    for (Uri uri : result) {
                        if (uri == null || !"content".equals(uri.getScheme())) { result = null; break; }
                    }
                }
            }
            picker.onReceiveValue(result);
            picker = null;
            return;
        }
        super.onActivityResult(code, status, data);
    }

    @Override public void onBackPressed() {
        if (webView.canGoBack()) webView.goBack();
        else moveTaskToBack(true);
    }

    @Override protected void onDestroy() {
        if (picker != null) picker.onReceiveValue(null);
        exports.close();
        webView.destroy();
        super.onDestroy();
    }
}
