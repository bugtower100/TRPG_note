package com.trpgnote.app;

import android.content.Context;
import android.content.SharedPreferences;

import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;

final class LocalServer {
    private static Process process;
    private static LocalServer running;
    final String origin;
    final String session;

    private LocalServer(String port, String session) {
        this.origin = "http://127.0.0.1:" + port;
        this.session = session;
    }

    static synchronized LocalServer start(Context app) throws IOException {
        if (running != null && process.isAlive()) return running;
        SharedPreferences prefs = app.getSharedPreferences("trpg", Context.MODE_PRIVATE);
        File engine = new File(app.getApplicationInfo().nativeLibraryDir, "libtrpgnote.so");
        ProcessBuilder builder = new ProcessBuilder(engine.getAbsolutePath())
            .directory(app.getFilesDir()).redirectError(ProcessBuilder.Redirect.INHERIT);
        builder.environment().put("GIN_MODE", "release");
        builder.environment().put("BTR_PORT", prefs.getString("port", "0"));
        builder.environment().put("TMPDIR", app.getCacheDir().getAbsolutePath());
        builder.environment().put("HOME", app.getFilesDir().getAbsolutePath());
        Process child = builder.start();
        // Its stdin stays open for the lifetime of this app process.
        BufferedReader reader = new BufferedReader(new InputStreamReader(
                child.getInputStream(), StandardCharsets.US_ASCII));
        try {
            String line;
            while ((line = reader.readLine()) != null) {
                if (!line.matches("TRPG_READY [0-9]{1,5} [0-9a-f]{64}")) continue;
                String[] parts = line.split(" ");
                prefs.edit().putString("port", parts[1]).apply();
                process = child;
                running = new LocalServer(parts[1], parts[2]);
                // Keep draining late database diagnostics so the pipe cannot block a save.
                new Thread(() -> {
                    try (BufferedReader log = reader) {
                        while (log.readLine() != null) { /* private to this process */ }
                    } catch (IOException ignored) { /* child exited */ }
                }, "trpg-output").start();
                return running;
            }
            throw new IOException("Local database could not be opened");
        } catch (IOException error) {
            child.destroy();
            reader.close();
            throw error;
        }
    }

    boolean alive() {
        return process != null && process.isAlive();
    }
}
