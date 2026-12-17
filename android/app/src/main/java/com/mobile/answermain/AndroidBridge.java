package com.mobile.answermain;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

public class AndroidBridge {

    private final MainActivity activity;

    public AndroidBridge(MainActivity activity) {
        this.activity = activity;
    }

    @JavascriptInterface
    public void showToast(String msg) {
        if (msg == null || msg.isEmpty()) return;
        activity.runOnUiThread(() ->
                Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show()
        );
    }

    @JavascriptInterface
    public void reloadApp() {
        activity.runOnUiThread(activity::forceReloadLatest);
    }

    @JavascriptInterface
    public void startVoice() {
        activity.runOnUiThread(activity::launchVoiceInput);
    }

    @JavascriptInterface
    public void copyToClipboard(String text) {
        if (text == null) return;
        activity.runOnUiThread(() -> {
            ClipboardManager clipboard = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard != null) {
                ClipData clip = ClipData.newPlainText("MobileAnswerBackup", text);
                clipboard.setPrimaryClip(clip);
            }
        });
    }

    @JavascriptInterface
    public void saveVoucherImage() {
        showToast("ဘောက်ချာပုံ သိမ်းဆည်းနေပါသည်...");
    }

    @JavascriptInterface
    public void saveVoucherBase64(String base64DataUrl, String fileName) {
        if (base64DataUrl == null || base64DataUrl.isEmpty()) {
            showToast("ဘောက်ချာပုံ Data မရှိပါ");
            return;
        }
        String safeName = sanitizeFileName(
                (fileName == null || fileName.isEmpty()) ? ("MobileAnswer_VR_" + System.currentTimeMillis() + ".png") : fileName
        );
        if (!safeName.toLowerCase().endsWith(".png")) {
            safeName = safeName + ".png";
        }

        try {
            String pureBase64 = base64DataUrl;
            int commaIdx = base64DataUrl.indexOf(',');
            if (commaIdx >= 0) {
                pureBase64 = base64DataUrl.substring(commaIdx + 1);
            }
            byte[] imageBytes = Base64.decode(pureBase64, Base64.DEFAULT);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = activity.getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Images.Media.DISPLAY_NAME, safeName);
                values.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
                values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/MobileAnswer");
                values.put(MediaStore.Images.Media.IS_PENDING, 1);

                Uri uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (uri == null) {
                    throw new IllegalStateException("MediaStore URI failed");
                }
                try (OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) throw new IllegalStateException("Cannot open output stream");
                    out.write(imageBytes);
                }
                values.clear();
                values.put(MediaStore.Images.Media.IS_PENDING, 0);
                resolver.update(uri, values, null, null);
            } else {
                File picDir = new File(activity.getExternalFilesDir(Environment.DIRECTORY_PICTURES), "MobileAnswer");
                if (!picDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    picDir.mkdirs();
                }
                File outFile = new File(picDir, safeName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(imageBytes);
                }
                MediaScannerConnection.scanFile(activity, new String[]{outFile.getAbsolutePath()}, new String[]{"image/png"}, null);
            }

            showToast("ဘောက်ချာပုံ Gallery (Pictures/MobileAnswer) ထဲသိမ်းပြီးပါပြီ");
        } catch (Exception e) {
            showToast("ဘောက်ချာပုံ သိမ်း၍မရပါ: " + e.getMessage());
        }
    }

    @JavascriptInterface
    public void saveCsvFile(String csvContent, String fileName) {
        saveBackupFile(csvContent, fileName, "text/csv");
    }

    @JavascriptInterface
    public void saveBackupFile(String content, String fileName, String mimeType) {
        if (content == null) return;
        String safeName = sanitizeFileName(
                (fileName == null || fileName.isEmpty()) ? ("MobileAnswer_Backup_" + System.currentTimeMillis() + ".txt") : fileName
        );
        String cleanMime = (mimeType == null || mimeType.isEmpty()) ? "text/plain" : mimeType.split(";")[0].trim();

        try {
            byte[] data = content.getBytes(StandardCharsets.UTF_8);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = activity.getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                values.put(MediaStore.Downloads.MIME_TYPE, cleanMime);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/MobileAnswer");
                values.put(MediaStore.Downloads.IS_PENDING, 1);

                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) {
                    throw new IllegalStateException("MediaStore Downloads URI failed");
                }
                try (OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) throw new IllegalStateException("Cannot open output stream");
                    out.write(data);
                }
                values.clear();
                values.put(MediaStore.Downloads.IS_PENDING, 0);
                resolver.update(uri, values, null, null);
            } else {
                File dlDir = new File(activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "MobileAnswer");
                if (!dlDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    dlDir.mkdirs();
                }
                File outFile = new File(dlDir, safeName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(data);
                }
            }

            showToast("Downloads/MobileAnswer ထဲ သိမ်းပြီးပါပြီ: " + safeName);
        } catch (Exception e) {
            showToast("ဖိုင်သိမ်း၍မရပါ: " + e.getMessage());
        }
    }

    @JavascriptInterface
    public void shareTextOrFile(String content, String fileName, String mimeType) {
        if (content == null) return;
        String safeName = sanitizeFileName(
                (fileName == null || fileName.isEmpty()) ? ("MobileAnswer_Share_" + System.currentTimeMillis() + ".md") : fileName
        );
        String cleanMime = (mimeType == null || mimeType.isEmpty()) ? "text/plain" : mimeType.split(";")[0].trim();

        activity.runOnUiThread(() -> {
            try {
                File exportDir = new File(activity.getCacheDir(), "exports");
                if (!exportDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    exportDir.mkdirs();
                }
                File shareFile = new File(exportDir, safeName);
                try (FileOutputStream fos = new FileOutputStream(shareFile)) {
                    fos.write(content.getBytes(StandardCharsets.UTF_8));
                }

                Uri fileUri = FileProvider.getUriForFile(
                        activity,
                        activity.getPackageName() + ".fileprovider",
                        shareFile
                );

                Intent shareIntent = new Intent(Intent.ACTION_SEND);
                shareIntent.setType(cleanMime);
                shareIntent.putExtra(Intent.EXTRA_STREAM, fileUri);
                shareIntent.putExtra(Intent.EXTRA_SUBJECT, safeName);
                if (content.length() <= 40000) {
                    shareIntent.putExtra(Intent.EXTRA_TEXT, content);
                }
                shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                activity.startActivity(Intent.createChooser(shareIntent, "Share Backup / AI Audit Pack"));
            } catch (Exception e) {
                Toast.makeText(activity, "Share မအောင်မြင်ပါ: " + e.getMessage(), Toast.LENGTH_SHORT).show();
            }
        });
    }

    private String sanitizeFileName(String raw) {
        return raw.replaceAll("[^a-zA-Z0-9._-]", "_");
    }
}
