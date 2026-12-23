package com.trpgnote.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/** The WebView supplies bytes. Only the system document picker supplies a destination. */
public final class ExportBridge {
    private static final int CREATE_DOCUMENT = 7321;
    private final Activity activity;
    private final WebView view;
    private File pending;
    private FileOutputStream output;
    private boolean closed;

    ExportBridge(Activity activity, WebView view) {
        this.activity = activity;
        this.view = view;
    }

    @JavascriptInterface
    public synchronized boolean begin() {
        if (closed || pending != null) return false;
        try {
            pending = File.createTempFile("trpg-export-", ".tmp", activity.getCacheDir());
            output = new FileOutputStream(pending);
            return true;
        } catch (IOException e) {
            clear();
            return false;
        }
    }

    @JavascriptInterface
    public synchronized boolean append(String part) {
        if (output == null || part == null || part.length() > 256 * 1024) return false;
        try {
            output.write(Base64.decode(part, Base64.NO_WRAP));
            return true;
        } catch (IOException | IllegalArgumentException e) {
            clear();
            return false;
        }
    }

    @JavascriptInterface
    public synchronized void abort() {
        if (output != null) clear();
    }

    @JavascriptInterface
    public synchronized boolean save(String name, String mime) {
        if (output == null) return false;
        try {
            output.close();
            output = null;
        } catch (IOException e) {
            clear();
            return false;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(mime)
                .putExtra(Intent.EXTRA_TITLE, name.replace('/', '_').replace('\\', '_'));
        activity.runOnUiThread(() -> {
            if (closed) return;
            try {
                activity.startActivityForResult(intent, CREATE_DOCUMENT);
            } catch (RuntimeException e) {
                finish("failed");
            }
        });
        return true;
    }

    synchronized boolean onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode != CREATE_DOCUMENT) return false;
        if (pending == null || output != null) return true;
        Uri uri = data == null ? null : data.getData();
        if (resultCode != Activity.RESULT_OK) {
            finish("cancelled");
        } else if (uri == null || !"content".equals(uri.getScheme())) {
            finish("failed");
        } else {
            File source = pending;
            new Thread(() -> {
                boolean saved = copyDocument(source, uri);
                activity.runOnUiThread(() -> finish(saved ? "saved" : "failed"));
            }, "trpg-export").start();
        }
        return true;
    }

    private boolean copyDocument(File source, Uri uri) {
        try (FileInputStream in = new FileInputStream(source);
             OutputStream out = activity.getContentResolver().openOutputStream(uri)) {
            if (out == null) return false;
            byte[] buffer = new byte[64 * 1024];
            int size;
            while ((size = in.read(buffer)) != -1) out.write(buffer, 0, size);
            return true;
        } catch (IOException | RuntimeException e) {
            return false;
        }
    }

    private synchronized void finish(String status) {
        clear();
        if (!closed) {
            view.evaluateJavascript("window.dispatchEvent(new CustomEvent('trpg-export-result',{detail:'"
                    + status + "'}))", null);
        }
    }

    private void clear() {
        if (output != null) {
            try { output.close(); } catch (IOException ignored) {}
            output = null;
        }
        if (pending != null) {
            pending.delete();
            pending = null;
        }
    }

    synchronized void close() {
        closed = true;
        clear();
    }
}
