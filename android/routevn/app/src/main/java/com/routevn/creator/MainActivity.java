package com.routevn.creator;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteStatement;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.provider.OpenableColumns;
import android.provider.MediaStore;
import android.provider.DocumentsContract;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.system.Os;
import android.util.Base64;
import android.util.Log;
import android.view.WindowInsets;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.view.View;
import android.view.Gravity;
import android.widget.Toast;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.JavaScriptReplyProxy;
import io.sentry.Sentry;
import io.sentry.SentryEvent;
import io.sentry.SentryLevel;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URLConnection;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONException;

public class MainActivity extends Activity {
    private static final String TAG = "RouteVNAndroid";
    private static final String APP_ASSET_HOST = "appassets.androidplatform.net";
    private static final String APP_URL = "https://" + APP_ASSET_HOST + "/web/index.html";
    private static final String DEV_SERVER_HOST = "127.0.0.1";
    private static final int DEV_SERVER_PORT = 3001;
    // The Android page with the local RouteVN API allowed by its CSP, made by
    // scripts/watch-android.sh. Packaged builds never load it.
    private static final String DEV_SERVER_PAGE = "/android/dev.html";
    private static final String DEV_SERVER_URL =
        "http://" + DEV_SERVER_HOST + ":" + DEV_SERVER_PORT + DEV_SERVER_PAGE;
    private static final String APP_ORIGIN = "https://" + APP_ASSET_HOST;
    private static final String DEV_SERVER_ORIGIN =
        "http://" + DEV_SERVER_HOST + ":" + DEV_SERVER_PORT;
    private static final String DEV_SERVER_INTENT_EXTRA =
        "routevnUseDevServer";
    private static final String ANDROID_BRIDGE_NAME = "RouteVNAndroid";
    private static final int ANDROID_BRIDGE_PROTOCOL_VERSION = 1;
    private static final int FILE_CHOOSER_REQUEST_CODE = 3711;
    private static final int ANDROID_FILE_PICKER_REQUEST_CODE = 3712;
    private static final int ANDROID_SAVE_FILE_PICKER_REQUEST_CODE = 3713;
    private static final int ANDROID_FOLDER_PICKER_REQUEST_CODE = 3714;
    private static final int ANDROID_ARCHIVE_PICKER_REQUEST_CODE = 3715;
    private static final long SPLASH_READY_TIMEOUT_MS = 5000L;
    private static final String DEBUG_VALIDATION_PREFS = "debug-validation";
    private static final String NATIVE_EXPORTER_SMOKE_LAST_UPDATE_KEY =
        "nativeExporterSmokeLastUpdateTime";
    private static final int PROJECT_FILE_WRITE_MAX_BASE64_CHUNK_CHARS =
        1024 * 1024;
    private static final int PROJECT_FILE_WRITE_MAX_ACTIVE_SESSIONS = 32;
    private static final long PROJECT_FILE_WRITE_SESSION_MAX_AGE_MS =
        10 * 60 * 1000L;
    private static final long PROJECT_FILE_WRITE_TEMP_MAX_AGE_MS =
        60 * 60 * 1000L;
    private static final String PROJECT_FILE_WRITE_TEMP_PREFIX =
        ".routevn-project-write-";
    private static final String APP_DATABASE_NAME = "app.db";
    private static final String USER_CONFIG_DB_KEY = "userConfig";
    private static final String AUTH_CONFIG_KEY = "auth";
    private static final String AUTH_SESSION_CONFIG_KEY = "session";
    private static final String AUTH_SECRET_PREFERENCES = "auth-secrets";
    private static final String AUTH_SECRET_VALUE_KEY = "session";
    private static final String AUTH_SECRET_KEY_ALIAS =
        "routevn.auth.session";
    private static final String PROJECT_DATABASE_NAME = "project.db";
    private static final String PROJECTS_DIRECTORY_NAME = "projects";
    private static final String EXPORT_INCOMPLETE_MARKER_NAME =
        "ROUTEVN_EXPORT_INCOMPLETE.txt";
    // Android's phone/tablet boundary, matching the sw600dp resource qualifier.
    static final int TABLET_MIN_SMALLEST_WIDTH_DP = 600;
    // The first Chromium that reads the theme's oklch() colours. Older WebViews
    // load the app as black text on the black WebView background.
    static final int MIN_WEBVIEW_MAJOR_VERSION = 111;

    private static final class ProjectFileWriteSession {
        private final String writeId;
        private final String projectId;
        private final String fileId;
        private final String mimeType;
        private final long expectedSize;
        private final long createdAt;
        private final File temporaryFile;
        private final File targetFile;
        private FileOutputStream output;
        private long bytesWritten;

        private ProjectFileWriteSession(
            String writeId,
            String projectId,
            String fileId,
            String mimeType,
            long expectedSize,
            long createdAt,
            File temporaryFile,
            File targetFile,
            FileOutputStream output
        ) {
            this.writeId = writeId;
            this.projectId = projectId;
            this.fileId = fileId;
            this.mimeType = mimeType;
            this.expectedSize = expectedSize;
            this.createdAt = createdAt;
            this.temporaryFile = temporaryFile;
            this.targetFile = targetFile;
            this.output = output;
            this.bytesWritten = 0;
        }
    }

    private WebView webView;
    private final RendererLossGuard rendererLossGuard = new RendererLossGuard();
    private boolean webViewRecoveryPending = false;
    private String lastReportedWindowMetrics = "";
    private BackupScheduler backupScheduler;
    private BackupScheduler.Host backupHost;
    private final Set<String> projectTransactions = java.util.concurrent.ConcurrentHashMap.newKeySet();
    private final Set<String> projectExports = java.util.concurrent.ConcurrentHashMap.newKeySet();
    private boolean appResumed = false;
    private boolean splashDismissRequested = false;
    private boolean splashReady = false;
    private boolean systemInsetsApplied = false;
    private WebViewAssetLoader assetLoader;
    private ValueCallback<Uri[]> fileChooserCallback;
    private volatile boolean canGoBackInWebApp = false;
    private Object backInvokedCallback;
    private String pendingAndroidFilePickerRequestId;
    private boolean pendingAndroidFilePickerMultiple = false;
    private String pendingAndroidSaveFilePickerRequestId;
    private String pendingAndroidFolderPickerRequestId;
    private String pendingAndroidArchivePickerRequestId;
    private final PickerRequests pickerRequests = new PickerRequests();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService bridgeExecutor =
        Executors.newSingleThreadExecutor();
    // Downloads and archive extraction can run for minutes; keep them off the
    // bridge thread so the rest of the app's bridge calls are not held up.
    private final ExecutorService importExecutor =
        Executors.newSingleThreadExecutor();
    // APK export packages and encrypts the whole game; it gets its own thread
    // for the same reason.
    private final ExecutorService apkExportExecutor =
        Executors.newSingleThreadExecutor();
    // Publisher builds and uploads run for minutes too. Cancelling an upload
    // is answered on the bridge thread while the upload runs here.
    private final ExecutorService publisherExecutor =
        Executors.newSingleThreadExecutor();
    private PublisherBuilds publisherBuilds;
    private final Object androidPlayerTemplateLock = new Object();
    private final Object windowsPlayerTemplateLock = new Object();
    private final Runnable finishSplashRunnable = this::finishSplash;
    private final Map<String, SQLiteDatabase> sqliteDatabases = new HashMap<>();
    // The page sets each database's synchronous mode once, when it opens it.
    // Native code also reopens databases (a backup snapshot closes the
    // connection), and a new connection would lose that durability setting.
    private final Map<String, String> synchronousModes = new HashMap<>();
    private final Map<String, ProjectFileWriteSession> projectFileWriteSessions =
        new HashMap<>();
    private final Set<String> pendingSaveDocumentUris = new HashSet<>();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        configureSplashState();
        SplashScreen splashScreen = SplashScreen.installSplashScreen(this);
        splashScreen.setKeepOnScreenCondition(() -> !splashReady);

        super.onCreate(savedInstanceState);
        if (savedInstanceState != null) {
            restorePickerRequests(savedInstanceState);
        }
        applyPhonePortraitLock();
        publisherBuilds = new PublisherBuilds(new File(getCacheDir(), "publisher-builds"));

        // Backups run on their own thread and only borrow the bridge thread,
        // which owns the project databases, for short snapshot steps. Nothing
        // here touches storage; backup work waits until the page is ready.
        backupScheduler = BackupScheduler.get(this);
        backupHost = new BackupScheduler.Host() {
            public JSONArray projects() throws Exception { return onBridgeThread(MainActivity.this::listProjectFolders); }
            public File root(String id) throws Exception { return getProjectRoot(id); }
            public String name(String id) throws Exception {
                return onBridgeThread(() -> {
                    JSONObject info = readProjectInfoFromDatabaseFile(getProjectDatabaseFile(id));
                    // optString turns a JSON null into the text "null".
                    return info.isNull("name") ? "" : info.optString("name", "");
                });
            }
            public String counter(String id) throws Exception { return onBridgeThread(() -> backupCounter(id)); }
            public ProjectBackup.Captured snapshot(String id, File database) throws Exception {
                return onBridgeThread(() -> snapshotProjectForBackup(id, database));
            }
        };
        backupScheduler.attach(backupHost, this::pushBackupStatus);
        validateNativeExporterSmoke();
        configureWindow();
        configureWebView();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerBackInvokedCallback();
        }
    }

    private void registerBackInvokedCallback() {
        OnBackInvokedCallback callback = this::handleBackPressed;
        backInvokedCallback = callback;
        getOnBackInvokedDispatcher()
            .registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                callback
            );
    }

    private void unregisterBackInvokedCallback() {
        if (backInvokedCallback instanceof OnBackInvokedCallback callback) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(callback);
            backInvokedCallback = null;
        }
    }

    private void validateNativeExporterSmoke() {
        if (!BuildConfig.DEBUG || !shouldRunNativeExporterSmoke()) {
            return;
        }

        try {
            Log.i(
                TAG,
                "Native exporter JNI smoke: " + NativeExporter.selfTest()
            );

            File smokeRoot = new File(getCacheDir(), "native-exporter-smoke");
            if (!smokeRoot.exists() && !smokeRoot.mkdirs()) {
                throw new IllegalStateException(
                    "Failed to create native exporter smoke directory."
                );
            }
            File smokeFile = File.createTempFile("smoke-", ".zip", smokeRoot);
            File smokePartFile = new File(smokeFile.getPath() + ".part");
            File smokeAssetA = new File(smokeRoot, "smoke-asset-a.png");
            File smokeAssetB = new File(smokeRoot, "smoke-asset-b.png");
            try {
                writeNativeExporterSmokePng(smokeAssetA, 28, 36, 0xffff5566);
                writeNativeExporterSmokePng(smokeAssetB, 136, 148, 0xff44aaff);

                JSONArray assets = new JSONArray();
                assets.put(
                    createNativeExporterSmokeAsset(
                        "smoke-asset-a",
                        smokeAssetA
                    )
                );
                assets.put(
                    createNativeExporterSmokeAsset(
                        "smoke-asset-b",
                        smokeAssetB
                    )
                );

                JSONObject payload = new JSONObject();
                payload.put("outputPath", smokeFile.getAbsolutePath());
                payload.put("assets", assets);
                payload.put("instructionsJson", "{}");
                payload.put("usePartFile", true);
                JSONObject stats = NativeExporter.createDistributionZipStreamed(
                    payload
                );
                Log.i(
                    TAG,
                    "Native exporter ZIP smoke: " +
                    stats.toString() +
                    ", zipFileBytes=" +
                    smokeFile.length()
                );
            } finally {
                deleteTemporaryFile(smokeFile);
                deleteTemporaryFile(smokePartFile);
                deleteTemporaryFile(smokeAssetA);
                deleteTemporaryFile(smokeAssetB);
            }
            markNativeExporterSmokeComplete();
        } catch (Throwable error) {
            Log.e(TAG, "Native exporter JNI smoke failed.", error);
        }
    }

    private boolean shouldRunNativeExporterSmoke() {
        try {
            long packageUpdatedAt = getPackageManager()
                .getPackageInfo(getPackageName(), 0)
                .lastUpdateTime;
            SharedPreferences preferences = getSharedPreferences(
                DEBUG_VALIDATION_PREFS,
                MODE_PRIVATE
            );
            return (
                preferences.getLong(
                    NATIVE_EXPORTER_SMOKE_LAST_UPDATE_KEY,
                    0L
                ) !=
                packageUpdatedAt
            );
        } catch (Exception error) {
            return true;
        }
    }

    private void markNativeExporterSmokeComplete() throws Exception {
        long packageUpdatedAt = getPackageManager()
            .getPackageInfo(getPackageName(), 0)
            .lastUpdateTime;
        getSharedPreferences(DEBUG_VALIDATION_PREFS, MODE_PRIVATE)
            .edit()
            .putLong(NATIVE_EXPORTER_SMOKE_LAST_UPDATE_KEY, packageUpdatedAt)
            .apply();
    }

    private void writeNativeExporterSmokePng(
        File file,
        int accentX,
        int accentY,
        int accentColor
    ) throws Exception {
        Bitmap bitmap = Bitmap.createBitmap(256, 256, Bitmap.Config.ARGB_8888);
        try {
            for (int y = 0; y < 256; y += 1) {
                for (int x = 0; x < 256; x += 1) {
                    int noise = ((x * 31) ^ (y * 17) ^ ((x * y) % 251)) & 0xff;
                    bitmap.setPixel(
                        x,
                        y,
                        Color.argb(
                            255,
                            noise,
                            (noise + 37) & 0xff,
                            (noise + 91) & 0xff
                        )
                    );
                }
            }

            for (int y = 24; y < 232; y += 1) {
                for (int x = 20; x < 236; x += 1) {
                    if ((x + y) % 7 == 0) {
                        bitmap.setPixel(x, y, Color.argb(255, 240, 240, 240));
                    }
                }
            }

            for (int y = accentY; y < accentY + 40; y += 1) {
                for (int x = accentX; x < accentX + 40; x += 1) {
                    bitmap.setPixel(x, y, accentColor);
                }
            }

            ByteArrayOutputStream output = new ByteArrayOutputStream();
            if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, output)) {
                throw new IllegalStateException(
                    "Failed to encode native exporter smoke PNG."
                );
            }
            writeBytes(file, output.toByteArray());
        } finally {
            bitmap.recycle();
        }
    }

    private JSONObject createNativeExporterSmokeAsset(String id, File file)
        throws Exception {
        JSONObject asset = new JSONObject();
        asset.put("id", safePathSegment(id));
        asset.put("path", file.getAbsolutePath());
        asset.put("mime", "image/png");
        return asset;
    }

    private void configureWindow() {
        Window window = getWindow();
        WindowCompat.enableEdgeToEdge(window);
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(
            window, window.getDecorView()
        );
        // The native root paints a black background behind both system bars,
        // independently of the device's light/dark theme.
        controller.setAppearanceLightStatusBars(false);
        controller.setAppearanceLightNavigationBars(false);
    }

    private void configureSplashState() {
        splashDismissRequested = false;
        splashReady = false;
        systemInsetsApplied = false;
        mainHandler.postDelayed(finishSplashRunnable, SPLASH_READY_TIMEOUT_MS);
    }

    private void configureWebView() {
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);

        assetLoader =
            new WebViewAssetLoader.Builder()
                .setDomain(APP_ASSET_HOST)
                .addPathHandler(
                    "/android-files/",
                    new RouteVNInternalFilePathHandler()
                )
                .addPathHandler("/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        webView = new WebView(this);
        webView.addOnLayoutChangeListener((view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> publishWindowMetrics(false));
        webView.setLayoutParams(
            new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        );
        webView.setBackgroundColor(Color.BLACK);
        configureWebSettings(webView.getSettings());
        configureCookies();
        if (isWebViewTooOld(AppDeviceInfo.webViewVersion(this))
            || !configureSecureAndroidBridge()) {
            showUnsupportedWebViewError();
            return;
        }

        addErrorReportingConfig();
        webView.setWebViewClient(new RouteVNWebViewClient());
        webView.setWebChromeClient(new RouteVNWebChromeClient());
        // A replacement WebView starts a new page with nothing reported to it.
        lastReportedWindowMetrics = "";
        canGoBackInWebApp = false;
        rendererLossGuard.pageLoadStarted(SystemClock.elapsedRealtime());
        webView.loadUrl(getInitialAppUrl());

        FrameLayout rootView = new FrameLayout(this);
        rootView.setBackgroundColor(Color.BLACK);
        rootView.addView(webView);
        applySystemBarInsets(rootView);
        setContentView(rootView);
        rootView.requestApplyInsets();
    }

    private void requestSplashDismiss() {
        if (splashDismissRequested) {
            return;
        }

        splashDismissRequested = true;
        finishSplashIfReady();
    }

    private void finishSplashIfReady() {
        if (!splashDismissRequested || !systemInsetsApplied) {
            return;
        }

        finishSplash();
    }

    private void finishSplash() {
        mainHandler.removeCallbacks(finishSplashRunnable);
        splashReady = true;
        if (webView != null) {
            webView.invalidate();
        }
    }

    private void configureWebSettings(WebSettings settings) {
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setTextZoom(100);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }

        if (shouldUseDebugDevServer()) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        } else {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        }
    }

    @SuppressWarnings("deprecation") // API 28 has no builder that can clear a display cutout.
    private void applySystemBarInsets(View targetView) {
        ViewCompat.setOnApplyWindowInsetsListener(targetView, (view, insets) -> {
            Insets safeArea = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            view.setPadding(
                safeArea.left,
                safeArea.top,
                safeArea.right,
                safeArea.bottom
            );
            systemInsetsApplied = true;
            finishSplashIfReady();
            // The WebView already sits inside this safe area. Pass only the
            // remaining insets so it does not apply system bars/cutouts twice.
            WindowInsetsCompat remaining = insets.inset(
                safeArea.left, safeArea.top, safeArea.right, safeArea.bottom
            );
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                // Chromium measures the keyboard inset from the window bottom
                // and intersects it with its own bounds. Reducing it by the
                // navigation bar would subtract that bar twice and leave the
                // visual viewport extending behind the keyboard.
                remaining = new WindowInsetsCompat.Builder(remaining)
                    .setInsets(
                        WindowInsetsCompat.Type.ime(),
                        insets.getInsets(WindowInsetsCompat.Type.ime())
                    )
                    .build();
            }
            if (Build.VERSION.SDK_INT == Build.VERSION_CODES.P) {
                // Compat.inset() cannot adjust display cutouts on Android 9.
                return remaining.consumeDisplayCutout();
            }
            return remaining;
        });
    }

    @Override
    public void onConfigurationChanged(android.content.res.Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        // Folding or unfolding a device changes its display.
        applyPhonePortraitLock();
    }

    // Phones stay portrait so only tablets reach the touch landscape layout.
    // Measure the display, not this window: split screen shrinks the window,
    // and a tablet must not stay locked after leaving it.
    private void applyPhonePortraitLock() {
        int orientation = requestedOrientationFor(smallestDisplayWidthDp());
        if (getRequestedOrientation() != orientation) {
            setRequestedOrientation(orientation);
        }
    }

    private int smallestDisplayWidthDp() {
        return smallestDisplayWidthDp(this);
    }

    // The display's smallest width in dp from maximum window metrics on
    // API 30+, so split-screen does not count, and from the real display
    // size before that. Shared with the update-check form factor.
    @SuppressWarnings("deprecation") // getMaximumWindowMetrics() starts at API 30.
    static int smallestDisplayWidthDp(android.content.Context context) {
        android.graphics.Rect bounds;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            bounds = context.getSystemService(android.view.WindowManager.class)
                .getMaximumWindowMetrics().getBounds();
        } else {
            android.graphics.Point size = new android.graphics.Point();
            context.getSystemService(android.view.WindowManager.class)
                .getDefaultDisplay().getRealSize(size);
            bounds = new android.graphics.Rect(0, 0, size.x, size.y);
        }
        float density = context.getResources().getDisplayMetrics().density;
        return Math.round(Math.min(bounds.width(), bounds.height()) / density);
    }

    static int requestedOrientationFor(int smallestDisplayWidthDp) {
        return smallestDisplayWidthDp < TABLET_MIN_SMALLEST_WIDTH_DP
            ? android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            : android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
    }

    private JSONObject currentWindowMetrics() throws JSONException {
        JSONObject result = new JSONObject();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            android.view.WindowMetrics metrics = getWindowManager().getCurrentWindowMetrics();
            android.graphics.Rect bounds = metrics.getBounds();
            android.graphics.Insets bars = metrics.getWindowInsets().getInsetsIgnoringVisibility(
                WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
            );
            float density = getResources().getDisplayMetrics().density;
            result.put("width", (bounds.width() - bars.left - bars.right) / density);
            result.put("height", (bounds.height() - bars.top - bars.bottom) / density);
        } else {
            // Configuration dimensions follow multi-window bounds and do not
            // shrink with adjustResize when the software keyboard opens.
            android.content.res.Configuration configuration = getResources().getConfiguration();
            result.put("width", configuration.screenWidthDp);
            result.put("height", configuration.screenHeightDp);
        }
        return result;
    }

    private void publishWindowMetrics(boolean force) {
        if (webView == null) return;
        try {
            String metrics = currentWindowMetrics().toString();
            if (!force && metrics.equals(lastReportedWindowMetrics)) return;
            lastReportedWindowMetrics = metrics;
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('routevn:window-metrics', {detail:" + metrics + "}))",
                null
            );
        } catch (JSONException error) {
            Log.e(TAG, "Could not publish window metrics", error);
        }
    }

    private void configureCookies() {
        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, false);
    }

    private boolean configureSecureAndroidBridge() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            return false;
        }

        WebViewCompat.addWebMessageListener(
            webView,
            ANDROID_BRIDGE_NAME,
            pageOriginRules(),
            (view, message, sourceOrigin, isMainFrame, replyProxy) -> {
                if (!isMainFrame || !isAllowedBridgeOrigin(sourceOrigin)) {
                    Log.w(TAG, "Rejected Android bridge message from " + sourceOrigin);
                    return;
                }

                String messageData = message.getData();
                if (messageData == null) {
                    postBridgeResponse(
                        view,
                        replyProxy,
                        bridgeFailure(
                            new IllegalArgumentException(
                                "Android bridge message is invalid."
                            )
                        )
                    );
                    return;
                }

                boolean accepted = ExecutorGuard.submit(bridgeExecutor, () -> {
                    dispatchAndroidBridgeMessage(messageData, response ->
                        postBridgeResponse(view, replyProxy, response)
                    );
                });
                if (!accepted) {
                    // onDestroy already shut the executor down, so the page that
                    // posted this message is gone and nobody can read a reply.
                    Log.w(TAG, "Dropped an Android bridge message after the activity was destroyed.");
                }
            }
        );
        return true;
    }

    /** An unreadable version is allowed; the bridge feature check still applies. */
    static boolean isWebViewTooOld(String webViewMajorVersion) {
        return webViewMajorVersion != null
            && Integer.parseInt(webViewMajorVersion) < MIN_WEBVIEW_MAJOR_VERSION;
    }

    private void showUnsupportedWebViewError() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }

        TextView message = new TextView(this);
        message.setText(
            "RouteVN Creator needs a newer Android System WebView. " +
            "Update Android System WebView or Google Chrome, then reopen the app."
        );
        message.setTextColor(Color.WHITE);
        message.setTextSize(18);
        message.setGravity(Gravity.CENTER);
        message.setPadding(48, 48, 48, 48);

        FrameLayout rootView = new FrameLayout(this);
        rootView.setBackgroundColor(Color.BLACK);
        rootView.addView(
            message,
            new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        );
        applySystemBarInsets(rootView);
        setContentView(rootView);
        rootView.requestApplyInsets();
        requestSplashDismiss();
    }

    private boolean isAllowedBridgeOrigin(Uri sourceOrigin) {
        if (sourceOrigin == null) {
            return false;
        }

        String origin = sourceOrigin.toString();
        return APP_ORIGIN.equals(origin) ||
            (shouldUseDebugDevServer() && DEV_SERVER_ORIGIN.equals(origin));
    }

    private void postBridgeResponse(
        WebView source,
        JavaScriptReplyProxy replyProxy,
        String response
    ) {
        mainHandler.post(() -> {
            // Replies to a page whose renderer was lost are dropped.
            if (webView == source) {
                replyProxy.postMessage(response);
            }
        });
    }

    private String getInitialAppUrl() {
        if (shouldUseDebugDevServer()) {
            Log.i(TAG, "Loading Android dev server URL: " + DEV_SERVER_URL);
            return DEV_SERVER_URL;
        }

        Log.i(TAG, "Loading packaged Android app URL: " + APP_URL);
        return APP_URL;
    }

    // The origins the app's own page is loaded from.
    private Set<String> pageOriginRules() {
        Set<String> allowedOriginRules = new HashSet<>();
        allowedOriginRules.add(APP_ORIGIN);
        if (shouldUseDebugDevServer()) {
            allowedOriginRules.add(DEV_SERVER_ORIGIN);
        }
        return allowedOriginRules;
    }

    // Gives the page's JavaScript error reporter its configuration before any
    // page script runs. Without it, as in builds that do not report, the page
    // reports nothing.
    private void addErrorReportingConfig() {
        String script = NativeCrashReporting.webViewConfigScript(this);
        if (script == null
            || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            return;
        }
        WebViewCompat.addDocumentStartJavaScript(webView, script, pageOriginRules());
    }

    private boolean shouldUseDebugDevServer() {
        return BuildConfig.DEBUG &&
            getIntent().getBooleanExtra(DEV_SERVER_INTENT_EXTRA, false);
    }

    private boolean isAppAssetUrl(Uri uri) {
        return (
            uri != null &&
            "https".equals(uri.getScheme()) &&
            APP_ASSET_HOST.equals(uri.getHost())
        );
    }

    private boolean isDebugDevServerUrl(Uri uri) {
        return (
            shouldUseDebugDevServer() &&
            uri != null &&
            "http".equals(uri.getScheme()) &&
            DEV_SERVER_HOST.equals(uri.getHost()) &&
            uri.getPort() == DEV_SERVER_PORT
        );
    }

    private boolean isTrustedAppDocumentUrl(Uri uri) {
        if (isAppAssetUrl(uri)) {
            return "/web/index.html".equals(uri.getPath());
        }
        return isDebugDevServerUrl(uri) &&
            DEV_SERVER_PAGE.equals(uri.getPath());
    }

    private boolean openExternalUri(Uri uri) {
        if (uri == null) {
            return false;
        }

        // Web pages, and mailto: for the support email in Chat Support.
        String scheme = uri.getScheme();
        if (
            !"http".equals(scheme) &&
            !"https".equals(scheme) &&
            !"mailto".equals(scheme)
        ) {
            return false;
        }

        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
            return true;
        } catch (ActivityNotFoundException error) {
            Toast
                .makeText(this, "No app can open this link.", Toast.LENGTH_SHORT)
                .show();
            return true;
        }
    }

    private void handleBackPressed() {
        if (webView == null) {
            moveTaskToBack(true);
            return;
        }

        webView.evaluateJavascript(
            "(function(){return Boolean(window.routeVNNativeBack && window.routeVNNativeBack());})()",
            value -> {
                if (!"true".equals(value)) {
                    moveTaskToBack(true);
                }
            }
        );
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        handleBackPressed();
    }

    @Override
    protected void onResume() {
        super.onResume();
        appResumed = true;
        // Android also resumes this activity for a moment, then pauses it, when it
        // makes it again behind a picker that leaves it visible. Check once that
        // is over, or the open picker's request would be dropped.
        mainHandler.post(() -> {
            if (appResumed) {
                pickerRequests.activityInFront();
            }
        });
        if (webViewRecoveryPending) {
            webViewRecoveryPending = false;
            configureWebView();
        } else if (webView != null) {
            webView.onResume();
            notifyAudioLifecycle();
        }
        backupScheduler.setVisible(true);
    }

    @Override
    protected void onPause() {
        appResumed = false;
        rendererLossGuard.appLeftForeground();
        notifyAudioLifecycle();
        // BackupJob keeps the process running for a backup that is running or
        // due once the app has left the screen.
        backupScheduler.setVisible(false);
        if (webView != null) {
            webView.onPause();
        }
        super.onPause();
    }

    private void notifyAudioLifecycle() {
        if (webView != null) {
            webView.evaluateJavascript(
                "window.routeVNSetAppActive?.(" + appResumed + ")",
                null
            );
        }
    }

    // Android can destroy this activity, or end the whole process, while a
    // picker is in front, and still delivers the picker's result to the
    // activity that replaces this one. That activity needs to know the request.
    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        pickerRequests.save(outState);
        outState.putString("filePickerRequestId", pendingAndroidFilePickerRequestId);
        outState.putBoolean("filePickerMultiple", pendingAndroidFilePickerMultiple);
        outState.putString("saveFilePickerRequestId", pendingAndroidSaveFilePickerRequestId);
        outState.putString("folderPickerRequestId", pendingAndroidFolderPickerRequestId);
        outState.putString("archivePickerRequestId", pendingAndroidArchivePickerRequestId);
    }

    private void restorePickerRequests(Bundle savedInstanceState) {
        pickerRequests.restore(savedInstanceState);
        pendingAndroidFilePickerRequestId = savedInstanceState.getString("filePickerRequestId");
        pendingAndroidFilePickerMultiple = savedInstanceState.getBoolean("filePickerMultiple");
        pendingAndroidSaveFilePickerRequestId = savedInstanceState.getString("saveFilePickerRequestId");
        pendingAndroidFolderPickerRequestId = savedInstanceState.getString("folderPickerRequestId");
        pendingAndroidArchivePickerRequestId = savedInstanceState.getString("archivePickerRequestId");
    }

    @Override
    protected void onDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            unregisterBackInvokedCallback();
        }

        // A backup that is already copying keeps going; it no longer needs
        // this activity. Snapshots wait for the next activity.
        backupScheduler.detach(backupHost);
        importExecutor.shutdownNow();
        apkExportExecutor.shutdownNow();
        publisherBuilds.cancelRunning();
        publisherExecutor.shutdownNow();
        // Cancellation is immediate; cleanup must wait behind storage work on
        // its own thread, not hold Activity destruction on media copies/hashes.
        bridgeExecutor.execute(() -> {
            closeSqliteDatabases();
            closeProjectFileWriteSessions();
            cleanupPendingSaveDocuments();
        });
        bridgeExecutor.shutdown();

        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        mainHandler.removeCallbacks(finishSplashRunnable);

        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);

        if (requestCode == ANDROID_FILE_PICKER_REQUEST_CODE) {
            handleAndroidFilePickerActivityResult(resultCode, data);
            return;
        }

        if (requestCode == ANDROID_SAVE_FILE_PICKER_REQUEST_CODE) {
            handleAndroidSaveFilePickerActivityResult(resultCode, data);
            return;
        }

        if (requestCode == ANDROID_FOLDER_PICKER_REQUEST_CODE) {
            handleAndroidFolderPickerActivityResult(resultCode, data);
            return;
        }

        if (requestCode == ANDROID_ARCHIVE_PICKER_REQUEST_CODE) {
            handleAndroidArchivePickerActivityResult(resultCode, data);
            return;
        }

        if (requestCode != FILE_CHOOSER_REQUEST_CODE || fileChooserCallback == null) {
            return;
        }

        Uri[] results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
        fileChooserCallback.onReceiveValue(results);
        fileChooserCallback = null;
    }

    // Android kills the WebView renderer to reclaim memory, and the renderer can
    // also crash, while the app keeps running. Unhandled, Chromium aborts the
    // app. Load the app again in a new WebView instead (see "WebView renderer
    // loss" in docs/mobile-crash-reporting.md). Only a renderer crash is
    // reported. If the renderer keeps dying right after its page starts
    // loading while the app stays in the foreground, crash with an exception
    // that names the cause, so a page that cannot start does not reload
    // forever (see RendererLossGuard).
    private boolean recoverFromRenderProcessGone(WebView deadView, boolean didCrash) {
        // The dead WebView can never be drawn or used again.
        if (deadView.getParent() instanceof ViewGroup parent) {
            parent.removeView(deadView);
        }
        deadView.destroy();
        webView = null;
        fileChooserCallback = null;
        pickerRequests.pageLost();

        RuntimeException loss = didCrash
            ? new WebViewRendererCrashedException()
            : new WebViewRendererKilledException();
        if (rendererLossGuard.lossMeansPageCannotStart(SystemClock.elapsedRealtime())) {
            // Throw from the main looper, not from inside WebView's callback.
            mainHandler.post(() -> {
                throw loss;
            });
            return true;
        }

        // The app keeps running, so this is recorded at level error, not fatal.
        // The SDK sets a level only on crashes, so set it here.
        if (didCrash) {
            SentryEvent event = new SentryEvent(loss);
            event.setLevel(SentryLevel.ERROR);
            Sentry.captureEvent(event);
        }
        resetDeadPageState();
        if (appResumed) {
            configureWebView();
        } else {
            webViewRecoveryPending = true;
        }
        return true;
    }

    // Undo what only the dead page could have finished, as a fresh launch
    // would. This runs on the bridge thread, so it comes after every call the
    // dead page made and before any call from the new page.
    private void resetDeadPageState() {
        // After onDestroy the executor is shut down and onDestroy's own cleanup
        // has already run this work, so a rejected task needs no retry.
        ExecutorGuard.submit(bridgeExecutor, () -> {
            rollBackOpenTransactions();
            closeProjectFileWriteSessions();
            cleanupPendingSaveDocuments();
        });
    }

    private synchronized void rollBackOpenTransactions() {
        for (String dbPath : projectTransactions.toArray(new String[0])) {
            SQLiteDatabase database = sqliteDatabases.get(dbPath);
            if (database != null) {
                rollBackTransactions(database);
            }
            projectTransactions.remove(dbPath);
        }
    }

    static final class WebViewRendererCrashedException extends RuntimeException {}

    static final class WebViewRendererKilledException extends RuntimeException {}

    static final class TestCrashException extends RuntimeException {}

    // Crashes the app on purpose so crash reporting can be checked on release
    // builds, where no debugger or shell signal can do it. Only a project created
    // with a test crash name reaches this (see src/internal/testCrashes.js).
    // Returns false for an unknown kind, so the app carries on normally.
    private boolean triggerTestCrash(String kind) {
        switch (kind) {
            case "panic":
                NativeExporter.testCrash(0);
                break;
            case "native":
                NativeExporter.testCrash(1);
                break;
            case "app":
                runOnUiThread(() -> {
                    throw new TestCrashException();
                });
                break;
            case "webview":
                // Chromium crashes the renderer, which onRenderProcessGone reports.
                runOnUiThread(() -> {
                    if (webView != null) webView.loadUrl("chrome://crash");
                });
                break;
            default:
                return false;
        }
        return true;
    }

    private final class RouteVNWebViewClient extends WebViewClient {
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            return recoverFromRenderProcessGone(view, detail.didCrash());
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            publishWindowMetrics(true);
            notifyAudioLifecycle();
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(
            WebView view,
            WebResourceRequest request
        ) {
            Uri uri = request.getUrl();
            String path = uri.getPath();
            if ("https".equals(uri.getScheme()) && APP_ASSET_HOST.equals(uri.getHost())
                && path != null && path.startsWith("/android-files/")) {
                String range = null;
                for (Map.Entry<String, String> header : request.getRequestHeaders().entrySet()) {
                    if ("Range".equalsIgnoreCase(header.getKey())) {
                        range = header.getValue();
                        break;
                    }
                }
                return createInternalFileResponse(path.substring("/android-files/".length()), range);
            }
            return assetLoader.shouldInterceptRequest(uri);
        }

        @Override
        @SuppressWarnings("deprecation")
        public WebResourceResponse shouldInterceptRequest(WebView view, String url) {
            return assetLoader.shouldInterceptRequest(Uri.parse(url));
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (isTrustedAppDocumentUrl(uri)) {
                return false;
            }

            if (isAppAssetUrl(uri) || isDebugDevServerUrl(uri)) {
                return true;
            }

            openExternalUri(uri);
            return true;
        }

        @Override
        @SuppressWarnings("deprecation")
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            Uri uri = Uri.parse(url);
            if (isTrustedAppDocumentUrl(uri)) {
                return false;
            }

            if (isAppAssetUrl(uri) || isDebugDevServerUrl(uri)) {
                return true;
            }

            openExternalUri(uri);
            return true;
        }

        @Override
        public void onReceivedError(
            WebView view,
            WebResourceRequest request,
            WebResourceError error
        ) {
            super.onReceivedError(view, request, error);
            Log.e(
                TAG,
                "WebView error " +
                error.getErrorCode() +
                " for " +
                request.getUrl() +
                ": " +
                error.getDescription()
            );
        }
    }

    private final class RouteVNWebChromeClient extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(
            WebView webView,
            ValueCallback<Uri[]> filePathCallback,
            FileChooserParams fileChooserParams
        ) {
            if (fileChooserCallback != null) {
                fileChooserCallback.onReceiveValue(null);
            }

            fileChooserCallback = filePathCallback;

            try {
                startActivityForResult(
                    fileChooserParams.createIntent(),
                    FILE_CHOOSER_REQUEST_CODE
                );
                return true;
            } catch (ActivityNotFoundException error) {
                fileChooserCallback = null;
                Toast
                    .makeText(
                        MainActivity.this,
                        "No file picker is available.",
                        Toast.LENGTH_SHORT
                    )
                    .show();
                return false;
            }
        }

        @Override
        public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
            if (BuildConfig.DEBUG) {
                Log.d(
                    TAG,
                    "console " +
                    consoleMessage.messageLevel() +
                    " " +
                    consoleMessage.sourceId() +
                    ":" +
                    consoleMessage.lineNumber() +
                    " " +
                    consoleMessage.message()
                );
            }
            return super.onConsoleMessage(consoleMessage);
        }
    }

    private final class RouteVNInternalFilePathHandler
        implements WebViewAssetLoader.PathHandler {
        @Override
        public WebResourceResponse handle(String path) {
            return createInternalFileResponse(path, null);
        }
    }

    private WebResourceResponse createInternalFileResponse(String path, String range) {
        try {
            String normalizedPath = normalizeInternalStoragePath(path);
            File file = resolveInternalStorageFileForPath(normalizedPath);
            if (!file.isFile()) {
                return null;
            }

            String mimeType = readMimeTypeForInternalPath(normalizedPath, file);
            Map<String, String> headers = createInternalFileResponseHeaders();
            ByteRangeResponse response = ByteRangeResponse.open(file, range);
            try {
                headers.putAll(response.headers);
                return new WebResourceResponse(
                    mimeType, null, response.status, response.reason, headers, response.body
                );
            } catch (Exception error) {
                response.body.close();
                throw error;
            }
        } catch (Exception error) {
            return null;
        }
    }

    private Map<String, String> createInternalFileResponseHeaders() {
        Map<String, String> headers = new HashMap<>();
        headers.put(
            "Access-Control-Allow-Origin",
            shouldUseDebugDevServer() ? DEV_SERVER_ORIGIN : APP_ORIGIN
        );
        headers.put("Access-Control-Allow-Methods", "GET, OPTIONS");
        headers.put("Access-Control-Allow-Headers", "Origin, Range, Accept, Content-Type");
        headers.put("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges");
        headers.put(
            "Cross-Origin-Resource-Policy",
            shouldUseDebugDevServer() ? "cross-origin" : "same-origin"
        );
        headers.put("Content-Security-Policy", "default-src 'none'; sandbox");
        headers.put("X-Content-Type-Options", "nosniff");
        return headers;
    }

    private void dispatchAndroidBridgeMessage(String messageData, Consumer<String> reply) {
        String requestId = "";
        try {
            JSONObject request = new JSONObject(messageData);
            requestId = request.getString("id");
            if (requestId.isEmpty() || requestId.length() > 64) {
                throw new IllegalArgumentException(
                    "Android bridge request id is invalid."
                );
            }
            if (
                request.getInt("version") != ANDROID_BRIDGE_PROTOCOL_VERSION
            ) {
                throw new IllegalArgumentException(
                    "Unsupported Android bridge protocol version."
                );
            }

            String method = request.getString("method");
            JSONObject payload = request.optJSONObject("payload");
            if (payload == null) {
                payload = new JSONObject();
            }

            if ("configureBackup".equals(method) || "disableBackup".equals(method)) {
                // Answered from the backup thread, which first stops any
                // running copy, so the bridge thread never waits for a backup.
                String backupRequestId = requestId;
                BackupScheduler.Callback callback = (value, error) -> {
                    String result;
                    try { result = error == null ? bridgeSuccess(value) : bridgeFailure(error); }
                    catch (Exception failure) { result = bridgeFailure(failure); }
                    reply.accept(attachBridgeResponseMetadata(backupRequestId, result));
                };
                if ("configureBackup".equals(method)) {
                    backupScheduler.configure(payload.getString("uri"), payload.optBoolean("acceptExisting"), callback);
                } else {
                    backupScheduler.disable(callback);
                }
                return;
            }

            if (
                "exportAndroidApkToUri".equals(method) ||
                "exportAndroidBundleToUri".equals(method) ||
                "exportWindowsExecutableToUri".equals(method)
            ) {
                String exportRequestId = requestId;
                JSONObject exportPayload = payload;
                apkExportExecutor.execute(() -> {
                    String result;
                    try {
                        result = bridgeSuccess(
                            "exportWindowsExecutableToUri".equals(method)
                                ? exportWindowsExecutableToUri(exportPayload)
                                : exportAndroidToUri(
                                    exportPayload,
                                    "exportAndroidBundleToUri".equals(method)
                                )
                        );
                    }
                    catch (Throwable error) { result = bridgeFailure(error); }
                    reply.accept(attachBridgeResponseMetadata(exportRequestId, result));
                });
                return;
            }

            if (
                "createPublisherBuild".equals(method) ||
                "createPublisherZipBuild".equals(method) ||
                "digestPublisherBuildFiles".equals(method) ||
                "uploadPublisherBuild".equals(method)
            ) {
                String publisherRequestId = requestId;
                JSONObject publisherPayload = payload;
                publisherExecutor.execute(() -> reply.accept(attachBridgeResponseMetadata(
                    publisherRequestId,
                    runPublisherMethod(method, publisherPayload)
                )));
                return;
            }

            switch (method) {
                case "createTempFolder":
                case "removeTempFolder":
                case "downloadFile":
                case "copyImportFile":
                case "listImportArchive":
                case "extractImportArchive":
                case "listImportDirectory":
                    String importRequestId = requestId;
                    JSONObject importPayload = payload;
                    importExecutor.execute(() -> reply.accept(attachBridgeResponseMetadata(
                        importRequestId,
                        runImportMethod(method, importPayload)
                    )));
                    return;
                default:
                    break;
            }

            String result = dispatchAndroidBridgeMethod(
                method,
                payload.toString()
            );
            reply.accept(attachBridgeResponseMetadata(requestId, result));
        } catch (Throwable error) {
            reply.accept(attachBridgeResponseMetadata(
                requestId,
                bridgeFailure(error)
            ));
        }
    }

    private String dispatchAndroidBridgeMethod(
        String method,
        String payloadJson
    ) throws Exception {
        JSONObject payload = new JSONObject(payloadJson);
        AndroidBridge bridge = new AndroidBridge();
        switch (method) {
            case "getAppUpdateDeviceInfo":
                return bridgeSuccess(AppDeviceInfo.read(this));
            case "getBackupStatus":
                return bridgeSuccess(new JSONObject(backupScheduler.status()));
            case "requestBackup": {
                String projectId = payload.optString("projectId", "");
                backupScheduler.request(
                    projectId.isEmpty() ? null : safePathSegment(projectId),
                    payload.optString("reason", "manual")
                );
                return bridgeSuccess(new JSONObject(backupScheduler.status()));
            }
            case "getWindowMetrics":
                return bridgeSuccess(currentWindowMetrics());
            case "isDebugBuild":
                return bridgeSuccess(bridge.isDebugBuild());
            case "updateBackState":
                bridge.updateBackState(payload.getBoolean("canGoBack"));
                return bridgeSuccess(true);
            case "openExternalUrl":
                bridge.openExternalUrl(payload.getString("url"));
                return bridgeSuccess(true);
            case "triggerTestCrash":
                return bridgeSuccess(triggerTestCrash(payload.getString("kind")));
            case "markSplashReady":
                bridge.markSplashReady();
                return bridgeSuccess(true);
            case "appDbInit":
                return bridge.appDbInit(payloadJson);
            case "appDbGet":
                return bridge.appDbGet(payloadJson);
            case "appDbSet":
                return bridge.appDbSet(payloadJson);
            case "appDbGetOrSet":
                return bridge.appDbGetOrSet(payloadJson);
            case "appDbRemove":
                return bridge.appDbRemove(payloadJson);
            case "appDbGetEvents":
                return bridge.appDbGetEvents(payloadJson);
            case "appDbAppendEvent":
                return bridge.appDbAppendEvent(payloadJson);
            case "sqliteOpen":
                return bridge.sqliteOpen(payloadJson);
            case "sqliteQuery":
                return bridge.sqliteQuery(payloadJson);
            case "sqliteExec":
                return bridge.sqliteExec(payloadJson);
            case "sqliteClose":
                return bridge.sqliteClose(payloadJson);
            case "projectAvailableBytes":
                return bridge.projectAvailableBytes(payloadJson);
            case "ensureProjectStorage":
                return bridge.ensureProjectStorage(payloadJson);
            case "getProjectStorageStatus":
                return bridge.getProjectStorageStatus(payloadJson);
            case "listProjectFolders":
                return bridge.listProjectFolders(payloadJson);
            case "deleteProject":
                return bridge.deleteProject(payloadJson);
            case "beginProjectFileWrite":
                return bridge.beginProjectFileWrite(payloadJson);
            case "appendProjectFileWrite":
                return bridge.appendProjectFileWrite(payloadJson);
            case "finishProjectFileWrite":
                return bridge.finishProjectFileWrite(payloadJson);
            case "abortProjectFileWrite":
                return bridge.abortProjectFileWrite(payloadJson);
            case "writeProjectFile":
                return bridge.writeProjectFile(payloadJson);
            case "deleteProjectFile":
                return bridge.deleteProjectFile(payloadJson);
            case "readProjectFile":
                return bridge.readProjectFile(payloadJson);
            case "readProjectFileMetadata":
                return bridge.readProjectFileMetadata(payloadJson);
            case "writeDownloadFile":
                return bridge.writeDownloadFile(payloadJson);
            case "writeFileToUri":
                return bridge.writeFileToUri(payloadJson);
            case "discardPendingSaveDocument":
                return bridge.discardPendingSaveDocument(payloadJson);
            case "createDistributionZipStreamedToUri":
                return bridge.createDistributionZipStreamedToUri(payloadJson);
            case "cancelPublisherUpload":
                // Names the upload to stop, so one that hasn't started yet
                // stops as it starts.
                publisherBuilds.cancel(payload.getString("exportId"));
                return bridgeSuccess(true);
            case "discardPublisherBuild":
                try {
                    publisherBuilds.discard(payload.getString("path"));
                    return bridgeSuccess(true);
                } catch (CodedException error) {
                    return bridgeFailure(error);
                }
            case "getAndroidExportAvailability":
                return bridgeSuccess(getAndroidExportAvailability());
            case "getWindowsExportAvailability":
                return bridgeSuccess(getWindowsExportAvailability());
            case "createAndroidSigningKey":
                return bridgeSuccess(
                    NativeExporter.createAndroidSigningKey(new JSONObject(payloadJson))
                );
            case "readAndroidKeystore":
                return bridgeSuccess(
                    NativeExporter.readAndroidKeystore(new JSONObject(payloadJson))
                );
            case "encodeAndroidKeystore":
                return bridgeSuccess(
                    NativeExporter.encodeAndroidKeystore(new JSONObject(payloadJson))
                );
            case "openFilePicker":
                return bridge.openFilePicker(payloadJson);
            case "openSaveFilePicker":
                return bridge.openSaveFilePicker(payloadJson);
            case "openFolderPicker":
                return bridge.openFolderPicker(payloadJson);
            case "openArchivePicker":
                return bridge.openArchivePicker(payloadJson);
            case "importProjectFolder":
                return bridge.importProjectFolder(payloadJson);
            case "exportProjectZip":
                return bridge.exportProjectZip(payloadJson);
            case "deletePickerRequest":
                return bridge.deletePickerRequest(payloadJson);
            case "takeInterruptedPick":
                return bridgeSuccess(takeInterruptedPick());
            default:
                throw new IllegalArgumentException(
                    "Unsupported Android bridge method."
                );
        }
    }

    private String attachBridgeResponseMetadata(
        String requestId,
        String resultJson
    ) {
        try {
            JSONObject result = new JSONObject(resultJson);
            result.put("version", ANDROID_BRIDGE_PROTOCOL_VERSION);
            result.put("id", requestId);
            return result.toString();
        } catch (Exception error) {
            return "{\"version\":1,\"id\":\"\",\"ok\":false," +
                "\"error\":{\"message\":\"Android bridge response failed\"}}";
        }
    }

    private final class AndroidBridge {
        public boolean isDebugBuild() {
            return BuildConfig.DEBUG;
        }

        public void updateBackState(boolean canGoBack) {
            canGoBackInWebApp = canGoBack;
        }

        public void openExternalUrl(String url) {
            runOnUiThread(() -> openExternalUri(Uri.parse(url)));
        }

        public void markSplashReady() {
            runOnUiThread(MainActivity.this::requestSplashDismiss);
            backupScheduler.appReady();
        }

        public String appDbInit(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                initializeAppDatabase(payload.optBoolean("withEvents", false));
                return bridgeSuccess(true);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String appDbGet(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                return bridgeSuccess(readAppDatabaseValue(payload.getString("key")));
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String appDbSet(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                writeAppDatabaseValue(
                    payload.getString("key"),
                    payload.getString("valueJson")
                );
                return bridgeSuccess(true);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String appDbGetOrSet(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                return bridgeSuccess(getOrSetAppDatabaseValue(
                    payload.getString("key"),
                    payload.getString("valueJson")
                ));
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String appDbRemove(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                removeAppDatabaseValue(payload.getString("key"));
                return bridgeSuccess(true);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String appDbGetEvents(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                Long since = payload.has("since") && !payload.isNull("since")
                    ? payload.getLong("since")
                    : null;
                return bridgeSuccess(readAppDatabaseEvents(since));
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String appDbAppendEvent(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                appendAppDatabaseEvent(
                    payload.getString("type"),
                    payload.getString("payloadJson")
                );
                return bridgeSuccess(true);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String sqliteOpen(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                String dbPath = payload.getString("dbPath");
                openProjectDatabaseForBridge(dbPath);
                return bridgeSuccess(true);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String sqliteQuery(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                SQLiteDatabase database = openProjectDatabaseForBridge(
                    payload.getString("dbPath")
                );
                String sql = payload.getString("sql");
                validateBridgeQuerySql(sql);
                JSONArray rows = queryDatabase(
                    database,
                    sql,
                    payload.optJSONArray("args")
                );
                rememberSynchronousMode(payload.getString("dbPath"), sql);
                return bridgeSuccess(rows);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String sqliteExec(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                SQLiteDatabase database = openProjectDatabaseForBridge(
                    payload.getString("dbPath")
                );
                String sql = payload.getString("sql");
                validateBridgeExecuteSql(sql);
                int rowsAffected = executeDatabaseStatement(
                    database,
                    sql,
                    payload.optJSONArray("args")
                );
                String normalized = normalizeSingleBridgeSqlStatement(sql).toUpperCase(Locale.ROOT);
                String dbPath = payload.getString("dbPath");
                rememberSynchronousMode(dbPath, sql);
                if (normalized.equals("BEGIN") || normalized.equals("BEGIN IMMEDIATE")) projectTransactions.add(dbPath);
                if (normalized.equals("COMMIT") || normalized.equals("ROLLBACK")) projectTransactions.remove(dbPath);
                if (normalized.startsWith("CREATE TABLE")) ProjectBackup.installTracking(database);
                if (!normalized.startsWith("BEGIN") && !normalized.startsWith("PRAGMA")) backupScheduler.noteChange(dbPath.split("/", -1)[1]);
                JSONObject result = new JSONObject();
                result.put("rowsAffected", rowsAffected);
                return bridgeSuccess(result);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String sqliteClose(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                String dbPath = payload.getString("dbPath");
                resolveProjectDatabaseFileForBridge(dbPath);
                closeDatabase(dbPath);
                return bridgeSuccess(true);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String projectAvailableBytes(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                long bytes = getProjectRoot(payload.getString("projectId")).getUsableSpace();
                // File also reports zero when the volume cannot be queried.
                return bridgeSuccess(bytes > 0 ? bytes : JSONObject.NULL);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String ensureProjectStorage(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                ensureProjectDirectories(payload.getString("projectId"));
                return bridgeSuccess(true);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String getProjectStorageStatus(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                return bridgeSuccess(
                    MainActivity.this.getProjectStorageStatus(
                        payload.getString("projectId")
                    )
                );
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String listProjectFolders(String payloadJson) {
            try {
                return bridgeSuccess(MainActivity.this.listProjectFolders());
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String deleteProject(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                JSONObject result = deleteProjectStorage(payload.getString("projectId"));
                backupScheduler.projectDeleted(safePathSegment(payload.getString("projectId")));
                return bridgeSuccess(result);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String beginProjectFileWrite(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                return bridgeSuccess(
                    beginProjectFileWriteSession(
                        payload.getString("projectId"),
                        payload.getString("fileId"),
                        payload.optString(
                            "mimeType",
                            "application/octet-stream"
                        ),
                        payload.getLong("size")
                    )
                );
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String appendProjectFileWrite(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                return bridgeSuccess(
                    appendProjectFileWriteSession(
                        payload.getString("writeId"),
                        payload.getLong("offset"),
                        payload.getString("base64")
                    )
                );
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String finishProjectFileWrite(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                return bridgeSuccess(
                    finishProjectFileWriteSession(
                        payload.getString("writeId")
                    )
                );
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String abortProjectFileWrite(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                abortProjectFileWriteSession(payload.getString("writeId"));
                return bridgeSuccess(true);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String writeProjectFile(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                JSONObject result = writeProjectFileBytes(
                    payload.getString("projectId"),
                    payload.getString("fileId"),
                    payload.getString("base64"),
                    payload.optString("mimeType", "application/octet-stream")
                );
                return bridgeSuccess(result);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String deleteProjectFile(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                return bridgeSuccess(
                    deleteProjectFileBytes(
                        payload.getString("projectId"),
                        payload.getString("fileId")
                    )
                );
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String readProjectFile(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                JSONObject result = readProjectFileBytes(
                    payload.getString("projectId"),
                    payload.getString("fileId")
                );
                return bridgeSuccess(result);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String readProjectFileMetadata(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                JSONObject result = readProjectFileMetadataRecord(
                    payload.getString("projectId"),
                    payload.getString("fileId")
                );
                return bridgeSuccess(result);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String writeDownloadFile(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                String uri = writeDownloadFileBytes(
                    payload.optString("filename", "download"),
                    payload.getString("base64"),
                    payload.optString("mimeType", "application/octet-stream")
                );
                return bridgeSuccess(uri);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String writeFileToUri(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                String uri = writeFileToUriBytes(
                    payload.getString("uri"),
                    payload.getString("base64"),
                    payload.optString(
                        "mimeType",
                        "application/octet-stream"
                    )
                );
                return bridgeSuccess(uri);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String discardPendingSaveDocument(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                return bridgeSuccess(
                    discardPendingSaveDocumentUri(
                        payload.getString("uri"),
                        payload.optBoolean("onlyIfEmpty", false)
                    )
                );
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String createDistributionZipStreamedToUri(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                JSONObject result =
                    MainActivity.this.createDistributionZipStreamedToUri(payload);
                return bridgeSuccess(result);
            } catch (Throwable error) {
                return bridgeFailure(error);
            }
        }

        public String openFilePicker(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                String requestId = safePathSegment(payload.getString("requestId"));
                boolean multiple = payload.optBoolean("multiple", false);
                String accept = payload.optString("accept", "");

                runOnUiThread(() -> {
                    pickerRequests.opened(requestId, payload.optString("context"));
                    launchAndroidFilePicker(requestId, multiple, accept, payload.optString("source", "files"));
                });
                return bridgeSuccess(true);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String openSaveFilePicker(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                String requestId = safePathSegment(payload.getString("requestId"));
                String filename = payload.optString("filename", "download");
                String mimeType = payload.optString(
                    "mimeType",
                    "application/octet-stream"
                );

                runOnUiThread(() -> {
                    pickerRequests.opened(requestId, payload.optString("context"));
                    launchAndroidSaveFilePicker(requestId, filename, mimeType);
                });
                return bridgeSuccess(true);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String openFolderPicker(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                String requestId = safePathSegment(payload.getString("requestId"));
                boolean writable = payload.optBoolean("writable", false);
                boolean startInDocuments = payload.optBoolean("startInDocuments", false);

                runOnUiThread(() -> {
                    pickerRequests.opened(requestId, payload.optString("context"));
                    launchAndroidFolderPicker(requestId, writable, startInDocuments);
                });
                return bridgeSuccess(true);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String openArchivePicker(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                String requestId = safePathSegment(payload.getString("requestId"));

                runOnUiThread(() -> {
                    pickerRequests.opened(requestId, payload.optString("context"));
                    launchAndroidArchivePicker(requestId);
                });
                return bridgeSuccess(true);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String importProjectFolder(String payloadJson) {
            try {
                return bridgeSuccess(
                    MainActivity.this.importProjectFolder(new JSONObject(payloadJson))
                );
            } catch (Throwable error) {
                return bridgeFailure(CodedException.of(error));
            }
        }

        public String exportProjectZip(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                String requestId = safePathSegment(payload.getString("requestId"));
                String projectId = payload.getString("projectId");
                String uri = payload.getString("uri");

                projectExports.add(projectId);
                Thread exportThread = new Thread(() -> {
                    try {
                        JSONObject exportResult = exportProjectZipToUri(
                            projectId,
                            uri
                        );
                        JSONObject result = new JSONObject();
                        result.put("requestId", requestId);
                        result.put("export", exportResult);
                        sendAndroidProjectExportResult(result);
                    } catch (Exception error) {
                        sendAndroidProjectExportError(
                            requestId,
                            error.getMessage() == null
                                ? "Failed to export project."
                                : error.getMessage(),
                            error
                        );
                    } finally {
                        projectExports.remove(projectId);
                    }
                });
                exportThread.start();
                return bridgeSuccess(true);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }

        public String deletePickerRequest(String payloadJson) {
            try {
                JSONObject payload = new JSONObject(payloadJson);
                deletePickerRequestFiles(payload.getString("requestId"));
                return bridgeSuccess(true);
            } catch (Exception error) {
                return bridgeFailure(error);
            }
        }
    }

    private String bridgeSuccess(Object value) throws Exception {
        JSONObject result = new JSONObject();
        result.put("ok", true);
        result.put("value", value == null ? JSONObject.NULL : value);
        return result.toString();
    }

    private String bridgeFailure(Throwable error) {
        Log.e(TAG, "Android bridge call failed.", error);
        try {
            JSONObject result = new JSONObject();
            JSONObject errorBody = new JSONObject();
            result.put("ok", false);
            errorBody.put(
                "message",
                error.getMessage() == null ? "Android bridge call failed" : error.getMessage()
            );
            errorBody.put("code", bridgeErrorCode(error));
            result.put("error", errorBody);
            return result.toString();
        } catch (Exception jsonError) {
            return "{\"ok\":false,\"error\":{\"message\":\"Android bridge call failed\"}}";
        }
    }

    /**
     * The code JavaScript reads from a failed bridge call. An Android export
     * failure keeps the exporter's code even when the save step wrapped it.
     */
    private static String bridgeErrorCode(Throwable error) {
        if (error instanceof ProjectBackup.Failure) {
            return ProjectBackup.errorCode(error);
        }
        Throwable cause = error;
        for (int depth = 0; cause != null && depth < 4; depth += 1) {
            if (cause instanceof NativeExporter.ExportFailure) {
                return ((NativeExporter.ExportFailure) cause).code;
            }
            cause = cause.getCause();
        }
        return error.getClass().getSimpleName();
    }

    private void initializeAppDatabase(boolean withEvents) throws Exception {
        SQLiteDatabase database = openDatabase(APP_DATABASE_NAME);
        database.execSQL(
            "CREATE TABLE IF NOT EXISTS kv (" +
            "key TEXT PRIMARY KEY, value TEXT)"
        );
        if (withEvents) {
            database.execSQL(
                "CREATE TABLE IF NOT EXISTS events (" +
                "id INTEGER PRIMARY KEY AUTOINCREMENT, " +
                "type TEXT NOT NULL, payload TEXT, " +
                "created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)"
            );
        }
    }

    private String readAppDatabaseValue(String key) throws Exception {
        String safeKey = validateAppDatabaseKey(key);
        SQLiteDatabase database = openDatabase(APP_DATABASE_NAME);
        String valueJson = null;
        try (
            Cursor cursor = database.query(
                "kv",
                new String[] { "value" },
                "key = ?",
                new String[] { safeKey },
                null,
                null,
                null,
                "1"
            )
        ) {
            if (cursor.moveToFirst()) {
                valueJson = cursor.getString(0);
            }
        }

        if (!USER_CONFIG_DB_KEY.equals(safeKey)) {
            return valueJson;
        }

        JSONObject userConfig = valueJson == null
            ? new JSONObject()
            : new JSONObject(valueJson);
        String authSessionJson = readSecureAuthSession();
        if (authSessionJson != null) {
            JSONObject auth = userConfig.optJSONObject(AUTH_CONFIG_KEY);
            if (auth == null) {
                auth = new JSONObject();
                userConfig.put(AUTH_CONFIG_KEY, auth);
            }
            auth.put(
                AUTH_SESSION_CONFIG_KEY,
                new JSONObject(authSessionJson)
            );
        }
        return userConfig.toString();
    }

    private void writeAppDatabaseValue(String key, String valueJson)
        throws Exception {
        String safeKey = validateAppDatabaseKey(key);
        String persistedValueJson = valueJson;
        if (USER_CONFIG_DB_KEY.equals(safeKey)) {
            JSONObject userConfig = new JSONObject(valueJson);
            JSONObject auth = userConfig.optJSONObject(AUTH_CONFIG_KEY);
            Object authSession = auth == null
                ? null
                : auth.opt(AUTH_SESSION_CONFIG_KEY);
            if (authSession instanceof JSONObject) {
                writeSecureAuthSession(authSession.toString());
            } else {
                clearSecureAuthSession();
            }
            if (auth != null) {
                auth.remove(AUTH_SESSION_CONFIG_KEY);
                if (auth.length() == 0) {
                    userConfig.remove(AUTH_CONFIG_KEY);
                }
            }
            persistedValueJson = userConfig.toString();
        }

        ContentValues values = new ContentValues();
        values.put("key", safeKey);
        values.put("value", persistedValueJson);
        openDatabase(APP_DATABASE_NAME).insertWithOnConflict(
            "kv",
            null,
            values,
            SQLiteDatabase.CONFLICT_REPLACE
        );
    }

    private String getOrSetAppDatabaseValue(String key, String valueJson) throws Exception {
        String safeKey = validateAppDatabaseKey(key);
        // Keep this operation scoped to installation identity. App preferences
        // must continue through writeAppDatabaseValue's secure auth handling.
        if (!"deviceId".equals(safeKey) || valueJson == null ||
            !valueJson.matches("\"[1-9A-HJ-NP-Za-km-z]{24}\"")) {
            throw new IllegalArgumentException("Invalid device identity value.");
        }
        openDatabase(APP_DATABASE_NAME).execSQL(
            "INSERT OR IGNORE INTO kv (key, value) VALUES (?, ?)",
            new Object[] { safeKey, valueJson }
        );
        String stored = readAppDatabaseValue(safeKey);
        if (stored == null) throw new IllegalStateException("Device identity was not persisted.");
        return stored;
    }

    private void removeAppDatabaseValue(String key) throws Exception {
        String safeKey = validateAppDatabaseKey(key);
        if (USER_CONFIG_DB_KEY.equals(safeKey)) {
            clearSecureAuthSession();
        }
        openDatabase(APP_DATABASE_NAME).delete(
            "kv",
            "key = ?",
            new String[] { safeKey }
        );
    }

    private JSONArray readAppDatabaseEvents(Long since) throws Exception {
        SQLiteDatabase database = openDatabase(APP_DATABASE_NAME);
        JSONArray events = new JSONArray();
        String selection = since == null ? null : "id > ?";
        String[] selectionArgs = since == null
            ? null
            : new String[] { String.valueOf(since) };
        try (
            Cursor cursor = database.query(
                "events",
                new String[] { "id", "type", "payload" },
                selection,
                selectionArgs,
                null,
                null,
                "id"
            )
        ) {
            while (cursor.moveToNext()) {
                JSONObject event = new JSONObject();
                event.put("id", cursor.getLong(0));
                event.put("type", cursor.getString(1));
                event.put("payloadJson", cursor.getString(2));
                events.put(event);
            }
        }
        return events;
    }

    private void appendAppDatabaseEvent(String type, String payloadJson)
        throws Exception {
        if (type == null || type.isEmpty() || type.length() > 256) {
            throw new IllegalArgumentException("App event type is invalid.");
        }
        ContentValues values = new ContentValues();
        values.put("type", type);
        values.put("payload", payloadJson);
        openDatabase(APP_DATABASE_NAME).insertOrThrow("events", null, values);
    }

    private String validateAppDatabaseKey(String key) {
        if (key == null || key.isEmpty() || key.length() > 256) {
            throw new IllegalArgumentException("App database key is invalid.");
        }
        return key;
    }

    private SecretKey getOrCreateAuthSecretKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        java.security.Key storedKey = keyStore.getKey(
            AUTH_SECRET_KEY_ALIAS,
            null
        );
        if (storedKey instanceof SecretKey) {
            return (SecretKey) storedKey;
        }

        KeyGenerator keyGenerator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES,
            "AndroidKeyStore"
        );
        keyGenerator.init(
            new KeyGenParameterSpec.Builder(
                AUTH_SECRET_KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT |
                    KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(
                    KeyProperties.ENCRYPTION_PADDING_NONE
                )
                .build()
        );
        return keyGenerator.generateKey();
    }

    private void writeSecureAuthSession(String authSessionJson)
        throws Exception {
        String encodedValue;
        try {
            encodedValue = encryptAuthSession(authSessionJson);
        } catch (Exception error) {
            deleteAuthSecretKey();
            encodedValue = encryptAuthSession(authSessionJson);
        }
        boolean committed = getSharedPreferences(
            AUTH_SECRET_PREFERENCES,
            MODE_PRIVATE
        )
            .edit()
            .putString(AUTH_SECRET_VALUE_KEY, encodedValue)
            .commit();
        if (!committed) {
            throw new IllegalStateException("Failed to store auth session.");
        }
    }

    private String encryptAuthSession(String authSessionJson)
        throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateAuthSecretKey());
        byte[] ciphertext = cipher.doFinal(
            authSessionJson.getBytes(StandardCharsets.UTF_8)
        );
        return Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) +
            ":" +
            Base64.encodeToString(ciphertext, Base64.NO_WRAP);
    }

    private String readSecureAuthSession() {
        SharedPreferences preferences = getSharedPreferences(
            AUTH_SECRET_PREFERENCES,
            MODE_PRIVATE
        );
        String encodedValue = preferences.getString(
            AUTH_SECRET_VALUE_KEY,
            null
        );
        if (encodedValue == null) {
            return null;
        }

        try {
            String[] parts = encodedValue.split(":", -1);
            if (parts.length != 2) {
                throw new IllegalArgumentException(
                    "Stored auth session is invalid."
                );
            }
            byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
            byte[] ciphertext = Base64.decode(parts[1], Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(
                Cipher.DECRYPT_MODE,
                getOrCreateAuthSecretKey(),
                new GCMParameterSpec(128, iv)
            );
            return new String(
                cipher.doFinal(ciphertext),
                StandardCharsets.UTF_8
            );
        } catch (Exception error) {
            Log.e(TAG, "Stored auth session could not be decrypted.", error);
            preferences.edit().remove(AUTH_SECRET_VALUE_KEY).commit();
            deleteAuthSecretKey();
            return null;
        }
    }

    private void deleteAuthSecretKey() {
        try {
            KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
            keyStore.load(null);
            if (keyStore.containsAlias(AUTH_SECRET_KEY_ALIAS)) {
                keyStore.deleteEntry(AUTH_SECRET_KEY_ALIAS);
            }
        } catch (Exception error) {
            Log.e(TAG, "Failed to reset the auth secret key.", error);
        }
    }

    private void clearSecureAuthSession() {
        boolean committed = getSharedPreferences(
            AUTH_SECRET_PREFERENCES,
            MODE_PRIVATE
        )
            .edit()
            .remove(AUTH_SECRET_VALUE_KEY)
            .commit();
        if (!committed) {
            throw new IllegalStateException("Failed to clear auth session.");
        }
    }

    private synchronized SQLiteDatabase openDatabase(String dbPath) throws Exception {
        SQLiteDatabase cachedDatabase = sqliteDatabases.get(dbPath);
        if (cachedDatabase != null && cachedDatabase.isOpen()) {
            return cachedDatabase;
        }

        File databaseFile = resolveDatabaseFile(dbPath);
        File parentFile = databaseFile.getParentFile();
        if (parentFile != null && !parentFile.exists() && !parentFile.mkdirs()) {
            throw new IllegalStateException("Failed to create database directory.");
        }

        SQLiteDatabase database = SQLiteDatabase.openOrCreateDatabase(
            databaseFile,
            null
        );
        database.enableWriteAheadLogging();
        try (Cursor ignored = database.rawQuery("PRAGMA busy_timeout=5000", null)) {
            // Android's SQLiteDatabase requires PRAGMA statements to use rawQuery.
        }
        String synchronous = synchronousModes.get(dbPath);
        if (synchronous != null) {
            try (Cursor applied = database.rawQuery("PRAGMA synchronous=" + synchronous, null)) {
                applied.moveToFirst(); // A cursor runs its statement only when read.
            }
        }
        sqliteDatabases.put(dbPath, database);
        return database;
    }

    // Remembers a synchronous mode the page set, to reapply on every reopen.
    // Runs after the bridge validated the statement, so only FULL or NORMAL
    // can reach here.
    private synchronized void rememberSynchronousMode(String dbPath, String sql) {
        String compact = normalizeSingleBridgeSqlStatement(sql)
            .toUpperCase(Locale.ROOT)
            .replaceAll("\\s", "");
        String prefix = "PRAGMASYNCHRONOUS=";
        if (compact.equals(prefix + "FULL") || compact.equals(prefix + "NORMAL")) {
            synchronousModes.put(dbPath, compact.substring(prefix.length()));
        }
    }

    private synchronized SQLiteDatabase openProjectDatabaseForBridge(String dbPath)
        throws Exception {
        resolveProjectDatabaseFileForBridge(dbPath);
        boolean wasOpen = sqliteDatabases.containsKey(dbPath);
        SQLiteDatabase database = openDatabase(dbPath);
        if (!wasOpen) ProjectBackup.installTracking(database);
        return database;
    }

    private File resolveProjectDatabaseFileForBridge(String dbPath)
        throws Exception {
        String normalizedPath = dbPath == null ? "" : dbPath;
        String[] parts = normalizedPath.split("/", -1);
        if (
            parts.length != 3 ||
            !PROJECTS_DIRECTORY_NAME.equals(parts[0]) ||
            !PROJECT_DATABASE_NAME.equals(parts[2])
        ) {
            throw new IllegalArgumentException(
                "The SQLite bridge only supports project databases."
            );
        }

        String projectId = safePathSegment(parts[1]);
        if (!projectId.equals(parts[1])) {
            throw new IllegalArgumentException(
                "Unsupported Android project database path."
            );
        }
        return getProjectDatabaseFile(projectId);
    }

    private String normalizeSingleBridgeSqlStatement(String sql) {
        String normalizedSql = sql == null ? "" : sql.trim();
        while (normalizedSql.endsWith(";")) {
            normalizedSql = normalizedSql.substring(
                0,
                normalizedSql.length() - 1
            ).trim();
        }
        if (
            normalizedSql.isEmpty() ||
            normalizedSql.contains(";") ||
            normalizedSql.contains("--") ||
            normalizedSql.contains("/*") ||
            normalizedSql.contains("*/")
        ) {
            throw new IllegalArgumentException(
                "Android SQLite accepts one uncommented statement."
            );
        }
        return normalizedSql;
    }

    private void validateBridgeQuerySql(String sql) {
        String upperSql = normalizeSingleBridgeSqlStatement(sql)
            .toUpperCase(Locale.ROOT);
        if (upperSql.matches("SELECT\\s+[\\s\\S]*")) {
            return;
        }
        if (
            upperSql.matches("PRAGMA\\s+USER_VERSION") ||
            upperSql.matches("PRAGMA\\s+JOURNAL_MODE\\s*=\\s*WAL") ||
            upperSql.matches("PRAGMA\\s+SYNCHRONOUS\\s*=\\s*(FULL|NORMAL)") ||
            upperSql.matches("PRAGMA\\s+BUSY_TIMEOUT\\s*=\\s*[0-9]+") ||
            upperSql.matches("PRAGMA\\s+USER_VERSION\\s*=\\s*[0-9]+") ||
            upperSql.matches(
                "PRAGMA\\s+TABLE_INFO\\([A-Z_][A-Z0-9_]*\\)"
            )
        ) {
            return;
        }
        throw new IllegalArgumentException(
            "Unsupported Android SQLite query."
        );
    }

    private void validateBridgeExecuteSql(String sql) {
        String upperSql = normalizeSingleBridgeSqlStatement(sql)
            .toUpperCase(Locale.ROOT);
        if (
            upperSql.matches("PRAGMA\\s+JOURNAL_MODE\\s*=\\s*WAL") ||
            upperSql.matches("PRAGMA\\s+SYNCHRONOUS\\s*=\\s*(FULL|NORMAL)") ||
            upperSql.matches("PRAGMA\\s+BUSY_TIMEOUT\\s*=\\s*[0-9]+") ||
            upperSql.matches("PRAGMA\\s+USER_VERSION\\s*=\\s*[0-9]+")
        ) {
            return;
        }

        if (
            upperSql.startsWith("CREATE TABLE IF NOT EXISTS ") ||
            upperSql.startsWith("CREATE INDEX IF NOT EXISTS ") ||
            upperSql.startsWith("INSERT ") ||
            upperSql.startsWith("UPDATE ") ||
            upperSql.startsWith("DELETE ") ||
            upperSql.equals("BEGIN") ||
            upperSql.equals("BEGIN IMMEDIATE") ||
            upperSql.equals("COMMIT") ||
            upperSql.equals("ROLLBACK")
        ) {
            return;
        }

        throw new IllegalArgumentException(
            "Unsupported Android SQLite statement."
        );
    }

    private File resolveDatabaseFile(String dbPath) throws Exception {
        String normalizedPath = dbPath == null ? "" : dbPath;
        if (APP_DATABASE_NAME.equals(normalizedPath)) {
            return getDatabasePath(APP_DATABASE_NAME).getCanonicalFile();
        }

        String[] parts = normalizedPath.split("/", -1);
        if (
            parts.length == 3 &&
            PROJECTS_DIRECTORY_NAME.equals(parts[0]) &&
            PROJECT_DATABASE_NAME.equals(parts[2])
        ) {
            String projectId = safePathSegment(parts[1]);
            if (!projectId.equals(parts[1])) {
                throw new IllegalArgumentException(
                    "Unsupported Android database path."
                );
            }
            return getProjectDatabaseFile(projectId);
        }

        throw new IllegalArgumentException("Unsupported Android database path.");
    }

    private synchronized void closeDatabase(String dbPath) {
        projectTransactions.remove(dbPath);
        SQLiteDatabase database = sqliteDatabases.remove(dbPath);
        if (database != null && database.isOpen()) {
            rollBackTransactions(database);
            database.close();
        }
    }

    private synchronized void closeSqliteDatabases() {
        for (SQLiteDatabase database : sqliteDatabases.values()) {
            if (database != null && database.isOpen()) {
                rollBackTransactions(database);
                database.close();
            }
        }
        sqliteDatabases.clear();
    }

    // execSQL runs the page's BEGIN, COMMIT and ROLLBACK as Android
    // transactions on the bridge thread. Android keeps a connection open, and
    // its write lock held, until its transaction ends, so closing it is not
    // enough; ending the transaction without marking it successful rolls it
    // back. Only the thread that began a transaction sees it, so this does
    // nothing when called from any other thread.
    private static void rollBackTransactions(SQLiteDatabase database) {
        while (database.isOpen() && database.inTransaction()) {
            database.endTransaction();
        }
    }

    private JSONArray queryDatabase(
        SQLiteDatabase database,
        String sql,
        JSONArray args
    ) throws Exception {
        JSONArray rows = new JSONArray();
        try (Cursor cursor = database.rawQuery(sql, toRawQueryArgs(args))) {
            while (cursor.moveToNext()) {
                JSONObject row = new JSONObject();
                for (int index = 0; index < cursor.getColumnCount(); index += 1) {
                    String columnName = cursor.getColumnName(index);
                    switch (cursor.getType(index)) {
                        case Cursor.FIELD_TYPE_INTEGER:
                            row.put(columnName, cursor.getLong(index));
                            break;
                        case Cursor.FIELD_TYPE_FLOAT:
                            row.put(columnName, cursor.getDouble(index));
                            break;
                        case Cursor.FIELD_TYPE_BLOB:
                            JSONObject blobValue = new JSONObject();
                            blobValue.put("__routevn_sql_type", "bytes");
                            blobValue.put(
                                "base64",
                                Base64.encodeToString(cursor.getBlob(index), Base64.NO_WRAP)
                            );
                            row.put(columnName, blobValue);
                            break;
                        case Cursor.FIELD_TYPE_NULL:
                            row.put(columnName, JSONObject.NULL);
                            break;
                        case Cursor.FIELD_TYPE_STRING:
                        default:
                            row.put(columnName, cursor.getString(index));
                            break;
                    }
                }
                rows.put(row);
            }
        }
        return rows;
    }

    private String[] toRawQueryArgs(JSONArray args) throws Exception {
        if (args == null || args.length() == 0) {
            return null;
        }

        String[] rawArgs = new String[args.length()];
        for (int index = 0; index < args.length(); index += 1) {
            Object arg = args.get(index);
            rawArgs[index] = arg == JSONObject.NULL ? null : String.valueOf(arg);
        }
        return rawArgs;
    }

    private int executeDatabaseStatement(
        SQLiteDatabase database,
        String sql,
        JSONArray args
    ) throws Exception {
        String normalizedSql = sql == null ? "" : sql.trim();
        if (!usesCompiledStatement(normalizedSql, args)) {
            database.execSQL(sql);
            return 0;
        }

        SQLiteStatement statement = database.compileStatement(sql);
        try {
            bindStatementArgs(statement, args);
            if (isUpdateStatement(normalizedSql)) {
                return statement.executeUpdateDelete();
            }
            statement.execute();
            return 0;
        } finally {
            statement.close();
        }
    }

    private boolean usesCompiledStatement(String sql, JSONArray args) {
        return (args != null && args.length() > 0) || isUpdateStatement(sql);
    }

    private boolean isUpdateStatement(String sql) {
        String upperSql = sql.toUpperCase();
        return (
            upperSql.startsWith("INSERT") ||
            upperSql.startsWith("UPDATE") ||
            upperSql.startsWith("DELETE") ||
            upperSql.startsWith("REPLACE")
        );
    }

    private void bindStatementArgs(SQLiteStatement statement, JSONArray args)
        throws Exception {
        if (args == null) {
            return;
        }

        for (int index = 0; index < args.length(); index += 1) {
            int bindIndex = index + 1;
            Object arg = args.get(index);
            if (arg == JSONObject.NULL) {
                statement.bindNull(bindIndex);
            } else if (arg instanceof Number) {
                if (arg instanceof Float || arg instanceof Double) {
                    statement.bindDouble(bindIndex, ((Number) arg).doubleValue());
                } else {
                    statement.bindLong(bindIndex, ((Number) arg).longValue());
                }
            } else if (arg instanceof Boolean) {
                statement.bindLong(bindIndex, (Boolean) arg ? 1 : 0);
            } else if (arg instanceof JSONObject) {
                JSONObject object = (JSONObject) arg;
                if ("bytes".equals(object.optString("__routevn_sql_type"))) {
                    statement.bindBlob(bindIndex, jsonArrayToBytes(object.getJSONArray("data")));
                } else {
                    statement.bindString(bindIndex, object.toString());
                }
            } else {
                statement.bindString(bindIndex, String.valueOf(arg));
            }
        }
    }

    private byte[] jsonArrayToBytes(JSONArray values) throws Exception {
        byte[] bytes = new byte[values.length()];
        for (int index = 0; index < values.length(); index += 1) {
            bytes[index] = (byte) values.getInt(index);
        }
        return bytes;
    }

    private void ensureProjectDirectories(String projectId) throws Exception {
        File projectRoot = getProjectRoot(projectId);
        File filesRoot = new File(projectRoot, "files");
        File metadataRoot = new File(projectRoot, "file-metadata");
        if (!filesRoot.exists() && !filesRoot.mkdirs()) {
            throw new IllegalStateException("Failed to create project file directory.");
        }
        if (!metadataRoot.exists() && !metadataRoot.mkdirs()) {
            throw new IllegalStateException("Failed to create project metadata directory.");
        }
    }

    private JSONObject getProjectStorageStatus(String projectId) throws Exception {
        String safeProjectId = safePathSegment(projectId);
        File databaseFile = getProjectDatabaseFile(safeProjectId);
        File databaseDirectory = databaseFile.getParentFile();
        File projectDirectory = getProjectRoot(safeProjectId);
        boolean databaseFileExists = databaseFile.exists();
        boolean databaseDirectoryExists =
            databaseDirectory != null && databaseDirectory.exists();
        boolean projectDirectoryExists = projectDirectory.exists();

        JSONObject status = new JSONObject();
        status.put(
            "exists",
            databaseFileExists ||
                databaseDirectoryExists ||
                projectDirectoryExists
        );
        status.put("databaseFileExists", databaseFileExists);
        status.put("databaseDirectoryExists", databaseDirectoryExists);
        status.put("projectDirectoryExists", projectDirectoryExists);
        return status;
    }

    private JSONObject writeProjectFileBytes(
        String projectId,
        String fileId,
        String base64,
        String mimeType
    ) throws Exception {
        long expectedSize = getBase64DecodedSize(base64);
        JSONObject started = beginProjectFileWriteSession(
            projectId,
            fileId,
            mimeType,
            expectedSize
        );
        String writeId = started.getString("writeId");
        long offset = 0;

        try {
            for (
                int index = 0;
                index < base64.length();
                index += PROJECT_FILE_WRITE_MAX_BASE64_CHUNK_CHARS
            ) {
                int chunkEnd = Math.min(
                    index + PROJECT_FILE_WRITE_MAX_BASE64_CHUNK_CHARS,
                    base64.length()
                );
                JSONObject appended = appendProjectFileWriteSession(
                    writeId,
                    offset,
                    base64.substring(index, chunkEnd)
                );
                offset = appended.getLong("bytesWritten");
            }

            return finishProjectFileWriteSession(writeId);
        } catch (Exception error) {
            abortProjectFileWriteSession(writeId);
            throw error;
        }
    }

    private long getBase64DecodedSize(String base64) {
        int encodedLength = base64 == null ? 0 : base64.length();
        if (encodedLength == 0) {
            return 0;
        }
        if (encodedLength % 4 != 0) {
            throw new IllegalArgumentException("Project file data is invalid.");
        }

        int padding = 0;
        if (base64.charAt(encodedLength - 1) == '=') {
            padding += 1;
        }
        if (base64.charAt(encodedLength - 2) == '=') {
            padding += 1;
        }
        return ((long) encodedLength / 4L) * 3L - padding;
    }

    private synchronized JSONObject beginProjectFileWriteSession(
        String projectId,
        String fileId,
        String mimeType,
        long expectedSize
    ) throws Exception {
        if (expectedSize < 0) {
            throw new IllegalArgumentException("Project file size is invalid.");
        }

        String safeProjectId = safePathSegment(projectId);
        String safeFileId = safePathSegment(fileId);
        ensureProjectDirectories(safeProjectId);
        File projectRoot = getProjectRoot(safeProjectId);
        File filesRoot = new File(projectRoot, "files");
        long now = System.currentTimeMillis();
        cleanupExpiredProjectFileWriteSessions(now);
        cleanupStaleProjectFileWriteTempFiles(filesRoot, now);
        if (
            projectFileWriteSessions.size() >=
            PROJECT_FILE_WRITE_MAX_ACTIVE_SESSIONS
        ) {
            throw new IllegalStateException(
                "Too many project file writes are active."
            );
        }

        String writeId = UUID.randomUUID().toString();
        File temporaryFile = File.createTempFile(
            PROJECT_FILE_WRITE_TEMP_PREFIX + safeFileId + "-",
            ".tmp",
            filesRoot
        );
        try {
            File targetFile = resolveSafeRelativeFile(filesRoot, safeFileId);
            assertNewProjectAsset(safeProjectId, safeFileId);
            String normalizedMimeType = normalizeMimeType(mimeType);
            JSONObject result = new JSONObject();
            result.put("writeId", writeId);
            FileOutputStream output = new FileOutputStream(temporaryFile);
            ProjectFileWriteSession session = new ProjectFileWriteSession(
                writeId,
                safeProjectId,
                safeFileId,
                normalizedMimeType,
                expectedSize,
                now,
                temporaryFile,
                targetFile,
                output
            );
            projectFileWriteSessions.put(writeId, session);
            return result;
        } catch (Exception error) {
            deleteTemporaryFile(temporaryFile);
            throw error;
        }
    }

    private synchronized JSONObject appendProjectFileWriteSession(
        String writeId,
        long offset,
        String base64Chunk
    ) throws Exception {
        ProjectFileWriteSession session = requireProjectFileWriteSession(writeId);
        if (offset != session.bytesWritten) {
            throw new IllegalStateException(
                "Project file write chunk offset is invalid."
            );
        }
        if (base64Chunk == null || base64Chunk.isEmpty()) {
            throw new IllegalArgumentException(
                "Project file write chunk is empty."
            );
        }
        if (
            base64Chunk.length() >
            PROJECT_FILE_WRITE_MAX_BASE64_CHUNK_CHARS
        ) {
            throw new IllegalArgumentException(
                "Project file write chunk is too large."
            );
        }

        byte[] chunk = Base64.decode(base64Chunk, Base64.NO_WRAP);
        if (chunk.length == 0) {
            throw new IllegalArgumentException(
                "Project file write chunk is empty."
            );
        }
        long nextOffset = session.bytesWritten + chunk.length;
        if (nextOffset > session.expectedSize) {
            throw new IllegalStateException(
                "Project file write exceeded its expected size."
            );
        }

        session.output.write(chunk);
        session.bytesWritten = nextOffset;

        JSONObject result = new JSONObject();
        result.put("bytesWritten", session.bytesWritten);
        return result;
    }

    private synchronized JSONObject finishProjectFileWriteSession(String writeId)
        throws Exception {
        ProjectFileWriteSession session = requireProjectFileWriteSession(writeId);
        projectFileWriteSessions.remove(session.writeId);

        try {
            if (session.bytesWritten != session.expectedSize) {
                throw new IllegalStateException(
                    "Project file write did not receive the expected bytes."
                );
            }

            session.output.flush();
            session.output.getFD().sync();
            session.output.close();
            session.output = null;
            assertNewProjectAsset(session.projectId, session.fileId);
            backupScheduler.markAssetChange(session.projectId);
            Os.rename(
                session.temporaryFile.getAbsolutePath(),
                session.targetFile.getAbsolutePath()
            );

            File projectRoot = getProjectRoot(session.projectId);
            File metadataFile = resolveSafeRelativeFile(
                new File(projectRoot, "file-metadata"),
                session.fileId + ".mime"
            );
            writeBytesAtomically(
                metadataFile,
                session.mimeType.getBytes(StandardCharsets.UTF_8)
            );

            JSONObject result = new JSONObject();
            result.put(
                "url",
                "https://" +
                APP_ASSET_HOST +
                "/android-files/projects/" +
                session.projectId +
                "/files/" +
                session.fileId
            );
            result.put("size", session.bytesWritten);
            return result;
        } finally {
            closeAndDeleteProjectFileWriteSession(session);
        }
    }

    private synchronized void abortProjectFileWriteSession(String writeId) {
        ProjectFileWriteSession session = projectFileWriteSessions.remove(writeId);
        if (session != null) {
            closeAndDeleteProjectFileWriteSession(session);
        }
    }

    private synchronized void closeProjectFileWriteSessions() {
        for (ProjectFileWriteSession session : projectFileWriteSessions.values()) {
            closeAndDeleteProjectFileWriteSession(session);
        }
        projectFileWriteSessions.clear();
    }

    private synchronized void closeProjectFileWriteSessions(String projectId) {
        Iterator<Map.Entry<String, ProjectFileWriteSession>> iterator =
            projectFileWriteSessions.entrySet().iterator();
        while (iterator.hasNext()) {
            ProjectFileWriteSession session = iterator.next().getValue();
            if (!projectId.equals(session.projectId)) {
                continue;
            }
            iterator.remove();
            closeAndDeleteProjectFileWriteSession(session);
        }
    }

    private ProjectFileWriteSession requireProjectFileWriteSession(String writeId) {
        String resolvedWriteId = writeId == null ? "" : writeId.trim();
        ProjectFileWriteSession session = projectFileWriteSessions.get(
            resolvedWriteId
        );
        if (session == null) {
            throw new IllegalArgumentException(
                "Project file write session was not found."
            );
        }
        return session;
    }

    private void cleanupExpiredProjectFileWriteSessions(long now) {
        Iterator<Map.Entry<String, ProjectFileWriteSession>> iterator =
            projectFileWriteSessions.entrySet().iterator();
        while (iterator.hasNext()) {
            ProjectFileWriteSession session = iterator.next().getValue();
            if (
                now - session.createdAt >
                PROJECT_FILE_WRITE_SESSION_MAX_AGE_MS
            ) {
                iterator.remove();
                closeAndDeleteProjectFileWriteSession(session);
            }
        }
    }

    private void cleanupStaleProjectFileWriteTempFiles(File filesRoot, long now) {
        File[] temporaryFiles = filesRoot.listFiles(file ->
            file.isFile() &&
            file.getName().startsWith(PROJECT_FILE_WRITE_TEMP_PREFIX) &&
            file.getName().endsWith(".tmp")
        );
        if (temporaryFiles == null) {
            return;
        }

        for (File temporaryFile : temporaryFiles) {
            if (
                now - temporaryFile.lastModified() >
                PROJECT_FILE_WRITE_TEMP_MAX_AGE_MS
            ) {
                deleteTemporaryFile(temporaryFile);
            }
        }
    }

    private void closeAndDeleteProjectFileWriteSession(
        ProjectFileWriteSession session
    ) {
        if (session.output != null) {
            try {
                session.output.close();
            } catch (Exception error) {
                Log.w(TAG, "Failed to close project file write session.", error);
            }
            session.output = null;
        }
        deleteTemporaryFile(session.temporaryFile);
    }

    private JSONObject readProjectFileBytes(String projectId, String fileId)
        throws Exception {
        String safeProjectId = safePathSegment(projectId);
        String safeFileId = safePathSegment(fileId);
        File projectRoot = getProjectRoot(safeProjectId);
        File file = resolveSafeRelativeFile(new File(projectRoot, "files"), safeFileId);
        if (!file.isFile()) {
            throw new IllegalArgumentException("Project file was not found.");
        }

        JSONObject result = new JSONObject();
        result.put("base64", Base64.encodeToString(readBytes(file), Base64.NO_WRAP));
        result.put(
            "mimeType",
            resolveProjectFileMimeType(safeProjectId, safeFileId, file)
        );
        return result;
    }

    private JSONObject deleteProjectFileBytes(String projectId, String fileId)
        throws Exception {
        String safeProjectId = safePathSegment(projectId);
        String safeFileId = safePathSegment(fileId);
        File projectRoot = getProjectRoot(safeProjectId);
        File file = resolveSafeRelativeFile(new File(projectRoot, "files"), safeFileId);
        File metadataFile = resolveSafeRelativeFile(
            new File(projectRoot, "file-metadata"),
            safeFileId + ".mime"
        );
        backupScheduler.markAssetChange(safeProjectId);
        if (file.exists() && !file.delete()) {
            throw new IllegalStateException("Project file could not be deleted.");
        }
        if (metadataFile.exists() && !metadataFile.delete()) {
            throw new IllegalStateException("Project file metadata could not be deleted.");
        }
        JSONObject result = new JSONObject();
        result.put("deleted", true);
        return result;
    }

    private JSONObject readProjectFileMetadataRecord(String projectId, String fileId)
        throws Exception {
        String safeProjectId = safePathSegment(projectId);
        String safeFileId = safePathSegment(fileId);
        File projectRoot = getProjectRoot(safeProjectId);
        File file = resolveSafeRelativeFile(new File(projectRoot, "files"), safeFileId);
        if (!file.isFile()) {
            throw new IllegalArgumentException("Project file was not found.");
        }

        JSONObject result = new JSONObject();
        result.put(
            "mimeType",
            resolveProjectFileMimeType(safeProjectId, safeFileId, file)
        );
        result.put("size", file.length());
        return result;
    }

    private String writeDownloadFileBytes(
        String filename,
        String base64,
        String mimeType
    ) throws Exception {
        String safeFilename = sanitizeDownloadFilename(filename);
        byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
        String normalizedMimeType = normalizeMimeType(mimeType);
        validateZipBytesIfNeeded(safeFilename, normalizedMimeType, bytes);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeFilename);
            values.put(MediaStore.MediaColumns.MIME_TYPE, normalizedMimeType);
            values.put(
                MediaStore.MediaColumns.RELATIVE_PATH,
                Environment.DIRECTORY_DOWNLOADS + "/RouteVN Creator"
            );
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);

            ContentResolver resolver = getContentResolver();
            Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) {
                throw new IllegalStateException("Failed to create download entry.");
            }

            try {
                writeBytesToUriAndVerify(uri, bytes);

                ContentValues publishedValues = new ContentValues();
                publishedValues.put(MediaStore.MediaColumns.IS_PENDING, 0);
                if (resolver.update(uri, publishedValues, null, null) != 1) {
                    throw new IllegalStateException(
                        "Failed to publish download entry."
                    );
                }
                return uri.toString();
            } catch (Throwable error) {
                throw createPublicationFailure(
                    "Failed to save download.",
                    uri,
                    true,
                    error
                );
            }
        }

        File downloadsRoot = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (downloadsRoot == null) {
            downloadsRoot = new File(getFilesDir(), "downloads");
        }
        File outputFile = resolveSafeRelativeFile(downloadsRoot, safeFilename);
        writeBytesAtomically(outputFile, bytes);
        if (outputFile.length() != bytes.length) {
            deleteTemporaryFile(outputFile);
            throw new IllegalStateException(
                "Saved download size does not match its source."
            );
        }
        return Uri.fromFile(outputFile).toString();
    }

    private String writeFileToUriBytes(
        String uriString,
        String base64,
        String mimeType
    ) throws Exception {
        String normalizedUri = uriString == null ? "" : uriString.trim();
        if (normalizedUri.isEmpty()) {
            throw new IllegalArgumentException("Save location is required.");
        }

        Uri uri = Uri.parse(normalizedUri);
        byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
        String normalizedMimeType = normalizeMimeType(mimeType);
        boolean cleanupOnFailure = claimPendingSaveDocument(uri);

        try {
            validateZipBytesIfNeeded("", normalizedMimeType, bytes);
            writeBytesToUriAndVerify(uri, bytes);
            return uri.toString();
        } catch (Throwable error) {
            throw createPublicationFailure(
                "Failed to save file.",
                uri,
                cleanupOnFailure,
                error
            );
        }
    }

    private JSONObject createDistributionZipStreamedToUri(JSONObject payload)
        throws Exception {
        String safeProjectId = safePathSegment(payload.getString("projectId"));
        String destinationUriString = payload.getString("uri").trim();
        if (destinationUriString.isEmpty()) {
            throw new IllegalArgumentException("Save location is required.");
        }
        Uri destinationUri = Uri.parse(destinationUriString);
        boolean cleanupOnFailure = claimPendingSaveDocument(destinationUri);
        File outputFile = null;
        File partFile = null;

        try {
            String instructionsJson = payload.getString("instructionsJson");
            File exportsRoot = new File(getCacheDir(), "distribution-exports");
            if (!exportsRoot.exists() && !exportsRoot.mkdirs()) {
                throw new IllegalStateException(
                    "Failed to create export cache directory."
                );
            }

            outputFile = File.createTempFile(
                "distribution-",
                ".zip",
                exportsRoot
            );
            partFile = new File(outputFile.getPath() + ".part");
            JSONObject nativePayload = new JSONObject();
            nativePayload.put("outputPath", outputFile.getAbsolutePath());
            nativePayload.put(
                "assets",
                buildDistributionZipAssets(
                    safeProjectId,
                    payload.optJSONArray("fileEntries")
                )
            );
            nativePayload.put("instructionsJson", instructionsJson);
            nativePayload.put("usePartFile", payload.optBoolean("usePartFile", true));

            String indexHtml = optionalJsonString(payload, "indexHtml");
            if (indexHtml != null) {
                nativePayload.put("indexHtml", indexHtml);
            }

            String mainJs = optionalJsonString(payload, "mainJs");
            if (mainJs != null) {
                nativePayload.put("mainJs", mainJs);
            }

            String manifestJson = optionalJsonString(payload, "manifestJson");
            if (manifestJson != null) {
                nativePayload.put("manifestJson", manifestJson);
            }

            String webIconFileId = optionalJsonString(payload, "webIconFileId");
            if (webIconFileId != null) {
                nativePayload.put("webIconFileId", webIconFileId);
            }

            JSONObject stats = NativeExporter.createDistributionZipStreamed(
                nativePayload
            );
            validateDistributionZip(outputFile, true);
            copyFileToUriAndVerify(outputFile, destinationUri);

            JSONObject result = new JSONObject();
            result.put("uri", destinationUri.toString());
            result.put("stats", stats);
            return result;
        } catch (Throwable error) {
            throw createPublicationFailure(
                "Failed to save distribution ZIP.",
                destinationUri,
                cleanupOnFailure,
                error
            );
        } finally {
            deleteTemporaryFile(outputFile);
            deleteTemporaryFile(partFile);
        }
    }

    private static final String ANDROID_PLAYER_TEMPLATE_ASSET_DIR =
        "player-templates/android";
    // Each template with its descriptor: the APK and the App Bundle.
    private static final String[] ANDROID_PLAYER_APK_TEMPLATE = {
        "RouteVNPlayerTemplate.apk",
        "RouteVNPlayerTemplate.json"
    };
    private static final String[] ANDROID_PLAYER_BUNDLE_TEMPLATE = {
        "RouteVNPlayerTemplate.aab",
        "RouteVNPlayerTemplate.aab.json"
    };

    /**
     * The exporter reads the player template by path, so the template bundled
     * in this app's assets is copied out once per template version. `names`
     * is the template file and its descriptor. Returns null when this build
     * has no such template.
     */
    private File[] ensureAndroidPlayerTemplate(String[] names) throws Exception {
        String templateName = names[0];
        String descriptorName = names[1];
        synchronized (androidPlayerTemplateLock) {
            byte[] descriptor;
            try (
                InputStream input = getAssets().open(
                    ANDROID_PLAYER_TEMPLATE_ASSET_DIR + "/" + descriptorName
                );
                ByteArrayOutputStream output = new ByteArrayOutputStream()
            ) {
                writeOutputStream(output, input);
                descriptor = output.toByteArray();
            } catch (java.io.FileNotFoundException error) {
                return null;
            }

            File directory = new File(
                getNoBackupFilesDir(),
                ANDROID_PLAYER_TEMPLATE_ASSET_DIR
            );
            File templateFile = new File(directory, templateName);
            File descriptorFile = new File(directory, descriptorName);
            if (
                templateFile.isFile() &&
                descriptorFile.isFile() &&
                java.util.Arrays.equals(readBytes(descriptorFile), descriptor)
            ) {
                return new File[] { templateFile, descriptorFile };
            }

            if (!directory.isDirectory() && !directory.mkdirs()) {
                throw new IllegalStateException(
                    "Failed to create the Android player template folder."
                );
            }
            // The descriptor is written last, so an interrupted copy is
            // repeated on the next call.
            deleteTemporaryFile(descriptorFile);
            File partFile = new File(directory, templateName + ".part");
            try (
                InputStream input = getAssets().open(
                    ANDROID_PLAYER_TEMPLATE_ASSET_DIR + "/" + templateName
                );
                FileOutputStream output = new FileOutputStream(partFile)
            ) {
                writeOutputStream(output, input);
                output.getFD().sync();
            }
            deleteTemporaryFile(templateFile);
            if (!partFile.renameTo(templateFile)) {
                deleteTemporaryFile(partFile);
                throw new IllegalStateException(
                    "Failed to install the Android player template."
                );
            }
            try (FileOutputStream output = new FileOutputStream(descriptorFile)) {
                output.write(descriptor);
                output.getFD().sync();
            }
            return new File[] { templateFile, descriptorFile };
        }
    }

    private JSONObject getAndroidExportAvailability() throws Exception {
        File[] template;
        try {
            template = ensureAndroidPlayerTemplate(ANDROID_PLAYER_APK_TEMPLATE);
        } catch (Exception error) {
            Log.w(TAG, "Android player template is unavailable", error);
            JSONObject result = new JSONObject();
            result.put("available", false);
            result.put(
                "reason",
                "The Android player template could not be prepared."
            );
            return result;
        }
        if (template == null) {
            JSONObject result = new JSONObject();
            result.put("available", false);
            return result;
        }
        JSONObject capabilities = NativeExporter.androidExportCapabilities(
            template[0].getAbsolutePath(),
            template[1].getAbsolutePath()
        );
        if (capabilities.optBoolean("available", false)) {
            capabilities.put("bundleAvailable", isAndroidBundleExportAvailable());
        }
        return capabilities;
    }

    /** A failed App Bundle check leaves APK export available. */
    private boolean isAndroidBundleExportAvailable() {
        try {
            File[] template = ensureAndroidPlayerTemplate(
                ANDROID_PLAYER_BUNDLE_TEMPLATE
            );
            return template != null && NativeExporter.androidBundleExportCapabilities(
                template[0].getAbsolutePath(),
                template[1].getAbsolutePath()
            ).optBoolean("available", false);
        } catch (Exception error) {
            Log.w(TAG, "Android App Bundle template is unavailable", error);
            return false;
        }
    }

    /**
     * Exports an APK, or with `bundle` an App Bundle, to the chosen location.
     * The payload's signingKey signs it; a bundle needs one.
     */
    private JSONObject exportAndroidToUri(JSONObject payload, boolean bundle)
        throws Exception {
        String safeProjectId = safePathSegment(payload.getString("projectId"));
        String safeExportId = safePathSegment(payload.getString("exportId"));
        String destinationUriString = payload.getString("uri").trim();
        if (destinationUriString.isEmpty()) {
            throw new IllegalArgumentException("Save location is required.");
        }
        Uri destinationUri = Uri.parse(destinationUriString);
        boolean cleanupOnFailure = claimPendingSaveDocument(destinationUri);
        File workDir = null;

        try {
            File[] template = ensureAndroidPlayerTemplate(
                bundle ? ANDROID_PLAYER_BUNDLE_TEMPLATE : ANDROID_PLAYER_APK_TEMPLATE
            );
            if (template == null) {
                throw new IllegalStateException(
                    "This build does not include the Android player template."
                );
            }

            File exportsRoot = new File(getCacheDir(), "distribution-exports");
            workDir = new File(exportsRoot, "apk-" + safeExportId);
            deleteRecursively(workDir);
            if (!workDir.mkdirs()) {
                throw new IllegalStateException(
                    "Failed to create export cache directory."
                );
            }
            File outputFile = new File(workDir, bundle ? "export.aab" : "export.apk");

            String safeIconFileId = safePathSegment(payload.getString("iconFileId"));
            File iconFile = resolveSafeRelativeFile(
                new File(getProjectRoot(safeProjectId), "files"),
                safeIconFileId
            );
            if (!iconFile.isFile()) {
                throw new IllegalStateException(
                    "Required project file is missing: " + safeIconFileId
                );
            }

            JSONObject request = new JSONObject();
            request.put("templatePath", template[0].getAbsolutePath());
            request.put("descriptorPath", template[1].getAbsolutePath());
            request.put("outputPath", outputFile.getAbsolutePath());
            request.put(
                "assets",
                buildDistributionZipAssets(
                    safeProjectId,
                    payload.optJSONArray("fileEntries")
                )
            );
            request.put("instructionsJson", payload.getString("instructionsJson"));
            request.put("applicationId", payload.getString("applicationId"));
            request.put("applicationName", payload.getString("applicationName"));
            request.put("versionName", payload.getString("versionName"));
            request.put("versionCode", payload.getLong("versionCode"));
            request.put("orientation", payload.getString("orientation"));
            request.put("iconPath", iconFile.getAbsolutePath());
            for (String[] optionalIcon : new String[][] {
                {"adaptiveIconFileId", "adaptiveIconPath"},
                {"splashIconFileId", "splashIconPath"}
            }) {
                if (payload.has(optionalIcon[0]) && !payload.isNull(optionalIcon[0])) {
                    String fileId = safePathSegment(payload.getString(optionalIcon[0]));
                    File file = resolveSafeRelativeFile(
                        new File(getProjectRoot(safeProjectId), "files"), fileId
                    );
                    if (!file.isFile()) {
                        throw new IllegalStateException("Required project file is missing: " + fileId);
                    }
                    request.put(optionalIcon[1], file.getAbsolutePath());
                }
            }
            request.put(
                "iconBackgroundColor",
                payload.getString("iconBackgroundColor")
            );
            request.put(
                "splashBackgroundColor",
                payload.getString("splashBackgroundColor")
            );
            request.put("workDir", workDir.getAbsolutePath());
            JSONObject signingKey = payload.optJSONObject("signingKey");
            if (signingKey != null) {
                request.put("signingKey", signingKey);
            }
            // The file is copied to the chosen location after the export, so
            // the exporter's free-space check leaves room for that copy.
            request.put("copyAfterExport", true);

            long startedNanos = System.nanoTime();
            NativeExporter.ProgressListener listener =
                apkExportProgressListener(safeExportId, startedNanos);
            JSONObject result = bundle
                ? NativeExporter.exportAndroidBundle(request, listener)
                : NativeExporter.exportAndroidApk(request, listener);
            sendApkExportProgress(
                safeExportId,
                "saveApk",
                0,
                0,
                (System.nanoTime() - startedNanos) / 1_000_000L
            );
            copyFileToUriAndVerify(outputFile, destinationUri);

            JSONObject response = new JSONObject();
            response.put("uri", destinationUri.toString());
            if (bundle) {
                response.put("bundleBytes", result.optLong("bundleBytes"));
            } else {
                response.put("apkBytes", result.optLong("apkBytes"));
            }
            if (result.has("signingCertificateSha256")) {
                response.put(
                    "signingCertificateSha256",
                    result.getString("signingCertificateSha256")
                );
            }
            response.put("packageBinBytes", result.optLong("packageBinBytes"));
            response.put(
                "encryptedPayloadBytes",
                result.optLong("encryptedPayloadBytes")
            );
            response.put("stats", result.optJSONObject("stats"));
            return response;
        } catch (Throwable error) {
            throw createPublicationFailure(
                bundle
                    ? "Failed to save Android App Bundle."
                    : "Failed to save Android APK.",
                destinationUri,
                cleanupOnFailure,
                error
            );
        } finally {
            if (workDir != null) {
                try {
                    deleteRecursively(workDir);
                } catch (Exception error) {
                    Log.w(TAG, "Failed to remove APK export files", error);
                }
            }
        }
    }

    private static final String WINDOWS_PLAYER_TEMPLATE_ASSET_DIR =
        "player-templates/windows";
    private static final String WINDOWS_PLAYER_TEMPLATE_NAME =
        "RouteVNPlayerTemplate.exe";

    /**
     * The exporter reads the Windows player template by path, so the template
     * bundled in this app's assets is copied out once per install or update of
     * the app. Returns null when this build has no Windows template.
     */
    private File ensureWindowsPlayerTemplate() throws Exception {
        synchronized (windowsPlayerTemplateLock) {
            String installedAt = String.valueOf(
                getPackageManager()
                    .getPackageInfo(getPackageName(), 0)
                    .lastUpdateTime
            );
            File directory = new File(
                getNoBackupFilesDir(),
                WINDOWS_PLAYER_TEMPLATE_ASSET_DIR
            );
            File templateFile = new File(directory, WINDOWS_PLAYER_TEMPLATE_NAME);
            File markerFile = new File(
                directory,
                WINDOWS_PLAYER_TEMPLATE_NAME + ".installed"
            );
            if (
                templateFile.isFile() &&
                markerFile.isFile() &&
                installedAt.equals(
                    new String(readBytes(markerFile), StandardCharsets.UTF_8)
                )
            ) {
                return templateFile;
            }

            InputStream input;
            try {
                input = getAssets().open(
                    WINDOWS_PLAYER_TEMPLATE_ASSET_DIR + "/" +
                    WINDOWS_PLAYER_TEMPLATE_NAME
                );
            } catch (java.io.FileNotFoundException error) {
                return null;
            }
            if (!directory.isDirectory() && !directory.mkdirs()) {
                input.close();
                throw new IllegalStateException(
                    "Failed to create the Windows player template folder."
                );
            }
            // The marker is written last, so an interrupted copy is repeated
            // on the next call.
            deleteTemporaryFile(markerFile);
            File partFile = new File(directory, WINDOWS_PLAYER_TEMPLATE_NAME + ".part");
            try (
                InputStream assetInput = input;
                FileOutputStream output = new FileOutputStream(partFile)
            ) {
                writeOutputStream(output, assetInput);
                output.getFD().sync();
            }
            deleteTemporaryFile(templateFile);
            if (!partFile.renameTo(templateFile)) {
                deleteTemporaryFile(partFile);
                throw new IllegalStateException(
                    "Failed to install the Windows player template."
                );
            }
            try (FileOutputStream output = new FileOutputStream(markerFile)) {
                output.write(installedAt.getBytes(StandardCharsets.UTF_8));
                output.getFD().sync();
            }
            return templateFile;
        }
    }

    private JSONObject getWindowsExportAvailability() throws Exception {
        File template;
        try {
            template = ensureWindowsPlayerTemplate();
        } catch (Exception error) {
            Log.w(TAG, "Windows player template is unavailable", error);
            JSONObject result = new JSONObject();
            result.put("available", false);
            result.put(
                "reason",
                "The Windows player template could not be prepared."
            );
            return result;
        }
        if (template == null) {
            JSONObject result = new JSONObject();
            result.put("available", false);
            return result;
        }
        return NativeExporter.windowsExportCapabilities(template.getAbsolutePath());
    }

    /** Exports a portable Windows executable to the chosen location. */
    private JSONObject exportWindowsExecutableToUri(JSONObject payload)
        throws Exception {
        String safeProjectId = safePathSegment(payload.getString("projectId"));
        String safeExportId = safePathSegment(payload.getString("exportId"));
        String destinationUriString = payload.getString("uri").trim();
        if (destinationUriString.isEmpty()) {
            throw new IllegalArgumentException("Save location is required.");
        }
        Uri destinationUri = Uri.parse(destinationUriString);
        boolean cleanupOnFailure = claimPendingSaveDocument(destinationUri);
        File workDir = null;

        try {
            File template = ensureWindowsPlayerTemplate();
            if (template == null) {
                throw new IllegalStateException(
                    "This build does not include the Windows player template."
                );
            }

            File exportsRoot = new File(getCacheDir(), "distribution-exports");
            workDir = new File(exportsRoot, "exe-" + safeExportId);
            deleteRecursively(workDir);
            if (!workDir.mkdirs()) {
                throw new IllegalStateException(
                    "Failed to create export cache directory."
                );
            }
            File outputFile = new File(workDir, "export.exe");

            String safeIconFileId = safePathSegment(payload.getString("iconFileId"));
            File iconFile = resolveSafeRelativeFile(
                new File(getProjectRoot(safeProjectId), "files"),
                safeIconFileId
            );
            if (!iconFile.isFile()) {
                throw new IllegalStateException(
                    "Required project file is missing: " + safeIconFileId
                );
            }

            JSONObject request = new JSONObject();
            request.put("templatePath", template.getAbsolutePath());
            request.put("outputPath", outputFile.getAbsolutePath());
            // The executable records the name it is saved as.
            String fileName = resolveContentDisplayName(destinationUri, null);
            if (fileName != null) {
                request.put("originalFilename", fileName);
            }
            request.put(
                "assets",
                buildDistributionZipAssets(
                    safeProjectId,
                    payload.optJSONArray("fileEntries")
                )
            );
            request.put("instructionsJson", payload.getString("instructionsJson"));
            request.put("title", payload.getString("title"));
            request.put("version", payload.getString("version"));
            request.put(
                "applicationIdentifier",
                payload.getString("applicationIdentifier")
            );
            for (String key : new String[] { "publisher", "description", "copyright" }) {
                String value = optionalJsonString(payload, key);
                if (value != null) {
                    request.put(key, value);
                }
            }
            request.put("iconPath", iconFile.getAbsolutePath());
            request.put("workDir", workDir.getAbsolutePath());
            // The file is copied to the chosen location after the export, so
            // the exporter's free-space check leaves room for that copy.
            request.put("copyAfterExport", true);

            JSONObject result = NativeExporter.exportWindowsExecutable(
                request,
                apkExportProgressListener(safeExportId, System.nanoTime())
            );
            copyFileToUriAndVerify(outputFile, destinationUri);

            JSONObject response = new JSONObject();
            response.put("uri", destinationUri.toString());
            response.put("executableBytes", result.optLong("executableBytes"));
            response.put("packageBinBytes", result.optLong("packageBinBytes"));
            response.put(
                "encryptedPayloadBytes",
                result.optLong("encryptedPayloadBytes")
            );
            response.put("stats", result.optJSONObject("stats"));
            return response;
        } catch (Throwable error) {
            throw createPublicationFailure(
                "Failed to save Windows executable.",
                destinationUri,
                cleanupOnFailure,
                error
            );
        } finally {
            if (workDir != null) {
                try {
                    deleteRecursively(workDir);
                } catch (Exception error) {
                    Log.w(TAG, "Failed to remove Windows export files", error);
                }
            }
        }
    }

    /**
     * Forwards exporter progress to window.__routeVNApkExportProgress. Phase
     * changes are always delivered, other updates at most every 100 ms.
     */
    private NativeExporter.ProgressListener apkExportProgressListener(
        String exportId,
        long startedNanos
    ) {
        Object lock = new Object();
        String[] lastPhase = { "" };
        long[] lastEmitNanos = { 0 };
        return (phase, current, total) -> {
            long now = System.nanoTime();
            synchronized (lock) {
                boolean phaseChanged = !phase.equals(lastPhase[0]);
                boolean complete = total > 0 && current == total;
                boolean intervalElapsed =
                    now - lastEmitNanos[0] >=
                    TransferProgress.MIN_INTERVAL_MS * 1_000_000L;
                if (!phaseChanged && !complete && !intervalElapsed) {
                    return;
                }
                lastPhase[0] = phase;
                lastEmitNanos[0] = now;
            }
            sendApkExportProgress(
                exportId,
                phase,
                current,
                total,
                (now - startedNanos) / 1_000_000L
            );
        };
    }

    private void sendApkExportProgress(
        String exportId,
        String phase,
        long current,
        long total,
        long elapsedMs
    ) {
        JSONObject event = new JSONObject();
        try {
            event.put("exportId", exportId);
            event.put("phase", phase);
            event.put("current", current);
            event.put("total", total);
            event.put("elapsedMs", elapsedMs);
        } catch (JSONException error) {
            return;
        }
        mainHandler.post(() -> {
            if (webView == null) {
                return;
            }
            webView.evaluateJavascript(
                "(function(event){if(window.__routeVNApkExportProgress){window.__routeVNApkExportProgress(event);}})(" +
                event.toString() +
                ");",
                null
            );
        });
    }

    private JSONArray buildDistributionZipAssets(
        String projectId,
        JSONArray fileEntries
    ) throws Exception {
        JSONArray assets = new JSONArray();
        if (fileEntries == null) {
            return assets;
        }

        File filesRoot = new File(getProjectRoot(projectId), "files");
        for (int index = 0; index < fileEntries.length(); index += 1) {
            JSONObject entry = fileEntries.getJSONObject(index);
            String safeFileId = safePathSegment(
                entry.optString("id", entry.optString("fileId", ""))
            );
            File file = resolveSafeRelativeFile(filesRoot, safeFileId);
            if (!file.isFile()) {
                throw new IllegalStateException(
                    "Required project file is missing: " + safeFileId
                );
            }

            String mimeType = entry.optString("mimeType", "");
            if (isUnreliableMimeType(mimeType)) {
                mimeType = resolveProjectFileMimeType(projectId, safeFileId, file);
            } else {
                mimeType = normalizeMimeType(mimeType);
            }

            JSONObject asset = new JSONObject();
            asset.put("id", safeFileId);
            asset.put("path", file.getAbsolutePath());
            asset.put("mime", mimeType);
            assets.put(asset);
        }

        return assets;
    }

    private void copyFileToUriAndVerify(File inputFile, Uri uri) throws Exception {
        if (!inputFile.isFile()) {
            throw new IllegalStateException("Native export output was not created.");
        }

        long expectedSize = inputFile.length();
        long writtenSize;
        try (
            FileInputStream input = new FileInputStream(inputFile);
            OutputStream output = getContentResolver().openOutputStream(uri, "wt")
        ) {
            if (output == null) {
                throw new IllegalStateException("Failed to open save location.");
            }
            writtenSize = writeOutputStream(output, input);
            output.flush();
        }
        if (writtenSize != expectedSize) {
            throw new IllegalStateException(
                "Saved output size does not match its source."
            );
        }
        assertUriSize(uri, expectedSize);
    }

    private void writeBytesToUriAndVerify(Uri uri, byte[] bytes)
        throws Exception {
        try (
            OutputStream output = getContentResolver().openOutputStream(uri, "wt")
        ) {
            if (output == null) {
                throw new IllegalStateException("Failed to open save location.");
            }
            output.write(bytes);
            output.flush();
        }
        assertUriSize(uri, bytes.length);
    }

    private void assertUriSize(Uri uri, long expectedSize) throws Exception {
        Long reportedSize = queryUriSize(uri);
        if (reportedSize != null && reportedSize == expectedSize) {
            return;
        }

        long readableSize;
        try (InputStream input = getContentResolver().openInputStream(uri)) {
            if (input == null) {
                throw new IllegalStateException(
                    "The storage provider did not allow output verification."
                );
            }
            readableSize = countInputStreamBytes(input);
        } catch (Exception error) {
            throw new IllegalStateException(
                "The saved output could not be verified.",
                error
            );
        }

        if (readableSize != expectedSize) {
            throw new IllegalStateException(
                "Saved output size does not match its source."
            );
        }
    }

    private Long queryUriSize(Uri uri) {
        try (
            Cursor cursor = getContentResolver()
                .query(
                    uri,
                    new String[] { OpenableColumns.SIZE },
                    null,
                    null,
                    null
                )
        ) {
            if (
                cursor != null &&
                cursor.moveToFirst() &&
                !cursor.isNull(0)
            ) {
                long size = cursor.getLong(0);
                return size >= 0 ? size : null;
            }
        } catch (Exception error) {
            Log.w(TAG, "Failed to query saved output size.", error);
        }
        return null;
    }

    private long countInputStreamBytes(InputStream input) throws Exception {
        long totalBytes = 0;
        byte[] buffer = new byte[8192];
        int read;
        while ((read = input.read(buffer)) != -1) {
            totalBytes += read;
        }
        return totalBytes;
    }

    private void rememberPendingSaveDocument(Uri uri) {
        synchronized (pendingSaveDocumentUris) {
            pendingSaveDocumentUris.add(uri.toString());
        }
    }

    private boolean claimPendingSaveDocument(Uri uri) {
        synchronized (pendingSaveDocumentUris) {
            return pendingSaveDocumentUris.remove(uri.toString());
        }
    }

    // `onlyIfEmpty` is for an export that never started: the user may have
    // picked an existing file, which must then stay as it is.
    private boolean discardPendingSaveDocumentUri(String uriString, boolean onlyIfEmpty) {
        String normalizedUri = uriString == null ? "" : uriString.trim();
        if (normalizedUri.isEmpty()) {
            throw new IllegalArgumentException("Save location is required.");
        }

        Uri uri = Uri.parse(normalizedUri);
        if (!claimPendingSaveDocument(uri)) {
            return false;
        }
        if (onlyIfEmpty && !isEmptyDocument(uri)) {
            return false;
        }
        if (!deletePublishedUri(uri)) {
            throw new IllegalStateException(
                "The unused save file could not be removed. " +
                "An incomplete output may remain at the selected location."
            );
        }
        return true;
    }

    // False when the size is unknown.
    private boolean isEmptyDocument(Uri uri) {
        try (ParcelFileDescriptor file = getContentResolver().openFileDescriptor(uri, "r")) {
            return file != null && file.getStatSize() == 0;
        } catch (Exception error) {
            Log.w(TAG, "Failed to read the size of a save file.", error);
            return false;
        }
    }

    private void cleanupPendingSaveDocuments() {
        String[] pendingUris;
        synchronized (pendingSaveDocumentUris) {
            pendingUris = pendingSaveDocumentUris.toArray(new String[0]);
            pendingSaveDocumentUris.clear();
        }
        for (String pendingUri : pendingUris) {
            deletePublishedUri(Uri.parse(pendingUri));
        }
    }

    private boolean deletePublishedUri(Uri uri) {
        ContentResolver resolver = getContentResolver();
        try {
            if (
                DocumentsContract.isDocumentUri(this, uri) &&
                DocumentsContract.deleteDocument(resolver, uri)
            ) {
                return true;
            }
        } catch (Exception error) {
            Log.w(TAG, "Failed to delete incomplete document.", error);
        }

        try {
            return resolver.delete(uri, null, null) > 0;
        } catch (Exception error) {
            Log.w(TAG, "Failed to delete incomplete output.", error);
            return false;
        }
    }

    private Exception createPublicationFailure(
        String message,
        Uri uri,
        boolean cleanupOnFailure,
        Throwable error
    ) {
        if (cleanupOnFailure && deletePublishedUri(uri)) {
            return asException(error);
        }

        return new IllegalStateException(
            message +
            " An incomplete output may remain at the selected location. " +
            "Delete it before trying again.",
            error
        );
    }

    private Exception asException(Throwable error) {
        if (error instanceof Exception) {
            return (Exception) error;
        }
        return new IllegalStateException("Android publication failed.", error);
    }

    private void validateZipBytesIfNeeded(
        String filename,
        String mimeType,
        byte[] bytes
    ) throws Exception {
        boolean isZip =
            "application/zip".equals(mimeType) ||
            filename.toLowerCase(Locale.ROOT).endsWith(".zip");
        if (!isZip) {
            return;
        }

        File validationRoot = new File(getCacheDir(), "export-validation");
        if (!validationRoot.exists() && !validationRoot.mkdirs()) {
            throw new IllegalStateException(
                "Failed to create export validation directory."
            );
        }
        File validationFile = File.createTempFile(
            "routevn-export-",
            ".zip",
            validationRoot
        );
        try {
            writeBytes(validationFile, bytes);
            validateDistributionZip(validationFile, false);
        } finally {
            deleteTemporaryFile(validationFile);
        }
    }

    private void validateDistributionZip(
        File zipFile,
        boolean requirePackageBundle
    ) throws Exception {
        try (ZipFile archive = new ZipFile(zipFile)) {
            if (archive.size() == 0) {
                throw new IllegalStateException("Generated ZIP is empty.");
            }
            if (requirePackageBundle) {
                ZipEntry packageEntry = archive.getEntry("package.bin");
                if (
                    packageEntry == null ||
                    packageEntry.isDirectory() ||
                    packageEntry.getSize() <= 0
                ) {
                    throw new IllegalStateException(
                        "Generated distribution ZIP is missing package.bin."
                    );
                }
            }
        } catch (Exception error) {
            throw new IllegalStateException(
                "Generated ZIP failed validation.",
                error
            );
        }
    }

    private String optionalJsonString(JSONObject object, String key) {
        if (!object.has(key) || object.isNull(key)) {
            return null;
        }
        return object.optString(key, null);
    }

    private void deleteTemporaryFile(File file) {
        if (file == null || !file.exists()) {
            return;
        }
        if (!file.delete() && file.exists()) {
            Log.w(TAG, "Failed to delete temporary file: " + file.getAbsolutePath());
        }
    }

    private File importRoot() {
        return new File(getCacheDir(), "project-import");
    }

    /**
     * Builds and uploads for RouteVN Publisher. JavaScript names project
     * files by id and builds by the path a build call returned; native code
     * resolves both, so only project files are read and only builds are sent.
     * Every failure message is "<code>: <detail>".
     */
    private String runPublisherMethod(String method, JSONObject payload) {
        try {
            NativeExporter.ProgressListener progress = apkExportProgressListener(
                payload.getString("exportId"),
                System.nanoTime()
            );
            switch (method) {
                case "createPublisherBuild":
                    return bridgeSuccess(publisherBuildJson(createPublisherBuild(payload, progress)));
                case "createPublisherZipBuild":
                    return bridgeSuccess(publisherBuildJson(createPublisherZipBuild(payload, progress)));
                case "digestPublisherBuildFiles": {
                    JSONArray fileIds = payload.getJSONArray("fileIds");
                    List<File> files = new ArrayList<>();
                    for (int index = 0; index < fileIds.length(); index += 1) {
                        files.add(publisherProjectFile(payload.getString("projectId"), fileIds.getString(index)));
                    }
                    JSONArray digests = new JSONArray();
                    for (PublisherBuilds.Digest digest : PublisherBuilds.digestFiles(files, progress)) {
                        digests.put(new JSONObject()
                            .put("sizeBytes", digest.sizeBytes)
                            .put("sha256", digest.sha256));
                    }
                    return bridgeSuccess(digests);
                }
                case "uploadPublisherBuild": {
                    JSONArray fieldPairs = payload.getJSONArray("fields");
                    List<String[]> fields = new ArrayList<>();
                    for (int index = 0; index < fieldPairs.length(); index += 1) {
                        JSONArray pair = fieldPairs.getJSONArray(index);
                        fields.add(new String[] { pair.getString(0), pair.getString(1) });
                    }
                    publisherBuilds.upload(
                        payload.getString("exportId"),
                        payload.getString("path"),
                        payload.getString("url"),
                        fields,
                        progress
                    );
                    return bridgeSuccess(true);
                }
                default:
                    throw new IllegalArgumentException("Unsupported publisher method.");
            }
        } catch (Throwable error) {
            return bridgeFailure(publisherFailure(error));
        }
    }

    // A version's package.bin, made by the exporter from the project's files
    // on disk.
    private PublisherBuilds.Build createPublisherBuild(
        JSONObject payload,
        NativeExporter.ProgressListener progress
    ) throws Exception {
        JSONObject nativePayload = new JSONObject();
        nativePayload.put(
            "assets",
            buildDistributionZipAssets(
                safePathSegment(payload.getString("projectId")),
                payload.optJSONArray("fileEntries")
            )
        );
        nativePayload.put("instructionsJson", payload.getString("instructionsJson"));
        return publisherBuilds.create(".bin", file -> {
            nativePayload.put("outputPath", file.getAbsolutePath());
            try {
                NativeExporter.createPublisherBuild(nativePayload, progress);
            } catch (NativeExporter.ExportFailure error) {
                throw publisherFailure(error);
            }
        });
    }

    // A ZIP Creator lists, such as an asset pack's or a project template's:
    // project files by id, small bytes made in JavaScript, and folders.
    private PublisherBuilds.Build createPublisherZipBuild(
        JSONObject payload,
        NativeExporter.ProgressListener progress
    ) throws Exception {
        String projectId = payload.getString("projectId");
        JSONArray entries = payload.getJSONArray("entries");
        JSONArray nativeEntries = new JSONArray();
        for (int index = 0; index < entries.length(); index += 1) {
            JSONObject entry = entries.getJSONObject(index);
            String kind = entry.getString("kind");
            JSONObject nativeEntry = new JSONObject()
                .put("kind", kind)
                .put("name", entry.getString("name"));
            if ("file".equals(kind)) {
                nativeEntry.put(
                    "path",
                    publisherProjectFile(projectId, entry.getString("fileId")).getAbsolutePath()
                );
            } else if ("bytes".equals(kind)) {
                nativeEntry.put("base64", entry.getString("base64"));
            } else if (!"folder".equals(kind)) {
                throw new IllegalArgumentException("Unsupported ZIP entry.");
            }
            nativeEntries.put(nativeEntry);
        }
        JSONObject nativePayload = new JSONObject().put("entries", nativeEntries);
        return publisherBuilds.create(".zip", file -> {
            nativePayload.put("outputPath", file.getAbsolutePath());
            try {
                NativeExporter.createPublisherZipBuild(nativePayload, progress);
            } catch (NativeExporter.ExportFailure error) {
                throw publisherFailure(error);
            }
        });
    }

    private File publisherProjectFile(String projectId, String fileId) throws Exception {
        String safeFileId = safePathSegment(fileId);
        File file = resolveSafeRelativeFile(
            new File(getProjectRoot(safePathSegment(projectId)), "files"),
            safeFileId
        );
        if (!file.isFile()) {
            throw new CodedException("buildFailed", "Required project file is missing: " + safeFileId);
        }
        return file;
    }

    private static JSONObject publisherBuildJson(PublisherBuilds.Build build) throws Exception {
        return new JSONObject()
            .put("path", build.file.getAbsolutePath())
            .put("sizeBytes", build.sizeBytes)
            .put("sha256", build.sha256);
    }

    // Keeps a coded failure; the exporter's keeps its code (buildFailed or
    // tooLarge); anything else failed the build.
    private static CodedException publisherFailure(Throwable error) {
        if (error instanceof CodedException) {
            return (CodedException) error;
        }
        if (error instanceof NativeExporter.ExportFailure) {
            return new CodedException(((NativeExporter.ExportFailure) error).code, error.getMessage());
        }
        String message = error.getMessage();
        return new CodedException(
            "buildFailed",
            message == null || message.trim().isEmpty() ? error.getClass().getSimpleName() : message
        );
    }

    private TempFolders tempFolders() {
        return new TempFolders(importRoot());
    }

    private TransferProgress transferProgress(String tempFolderId) {
        return new TransferProgress((current, total) -> {
            JSONObject event = new JSONObject();
            event.put("tempFolderId", tempFolderId);
            event.put("current", current);
            event.put("total", total);
            sendAndroidTransferProgress(event);
        });
    }

    /**
     * The native import operations. JavaScript decides what to download,
     * extract and rename; native only moves bytes and keeps paths inside the
     * temporary folder. Every failure message is "<code>: <detail>".
     */
    private String runImportMethod(String method, JSONObject payload) {
        try {
            JSONObject result = new JSONObject();
            TempFolders folders = tempFolders();
            String tempFolderId = payload.optString("tempFolderId");
            switch (method) {
                case "createTempFolder":
                    result.put("tempFolderId", folders.create());
                    break;
                case "removeTempFolder":
                    folders.remove(tempFolderId);
                    break;
                case "downloadFile": {
                    FileDownloader.Result download = new FileDownloader().download(
                        payload.getString("url"),
                        folders.resolve(tempFolderId, payload.getString("path")),
                        payload.getLong("maxBytes"),
                        transferProgress(tempFolderId)
                    );
                    result.put("finalUrl", download.finalUrl);
                    if (download.contentDisposition != null) {
                        result.put("contentDisposition", download.contentDisposition);
                    }
                    result.put("bytes", download.bytes);
                    break;
                }
                case "copyImportFile": {
                    File destination = folders.resolve(tempFolderId, payload.getString("path"));
                    Uri uri = Uri.parse(payload.getString("uri"));
                    try (InputStream input = getContentResolver().openInputStream(uri)) {
                        if (input == null) {
                            throw new CodedException("importFailed", "Cannot read the selected file.");
                        }
                        result.put(
                            "bytes",
                            TempFolders.copy(input, destination, payload.getLong("maxBytes"))
                        );
                    }
                    break;
                }
                case "listImportArchive": {
                    JSONArray entries = new JSONArray();
                    for (ImportArchive.Entry entry : ImportArchive.list(
                        folders.resolve(tempFolderId, payload.getString("path")),
                        payload.getInt("maxEntries")
                    )) {
                        entries.put(new JSONObject()
                            .put("name", entry.name)
                            .put("size", entry.size)
                            .put("isDirectory", entry.isDirectory));
                    }
                    result.put("entries", entries);
                    break;
                }
                case "extractImportArchive": {
                    JSONArray files = payload.getJSONArray("files");
                    List<ImportArchive.Item> items = new ArrayList<>();
                    for (int index = 0; index < files.length(); index += 1) {
                        JSONObject file = files.getJSONObject(index);
                        items.add(new ImportArchive.Item(file.getString("entry"), file.getString("path")));
                    }
                    result.put(
                        "bytes",
                        ImportArchive.extract(
                            folders.resolve(tempFolderId, payload.getString("path")),
                            folders.resolveDirectory(tempFolderId, payload.optString("destination")),
                            items,
                            payload.getLong("maxBytes"),
                            transferProgress(tempFolderId)
                        )
                    );
                    result.put("files", items.size());
                    break;
                }
                case "listImportDirectory": {
                    String path = payload.optString("path");
                    List<TempFolders.Child> children = !payload.isNull("tempFolderId")
                        ? TempFolders.list(folders.resolveDirectory(tempFolderId, path))
                        : listPickedDirectory(payload.getString("uri"), path);
                    JSONArray entries = new JSONArray();
                    for (TempFolders.Child child : children) {
                        entries.put(new JSONObject()
                            .put("name", child.name)
                            .put("kind", child.kind)
                            .put("size", child.size));
                    }
                    result.put("entries", entries);
                    break;
                }
                default:
                    throw new IllegalArgumentException("Unsupported import method.");
            }
            return bridgeSuccess(result);
        } catch (Throwable error) {
            return bridgeFailure(CodedException.of(error));
        }
    }

    /** Lists a folder inside a picked tree uri; an empty path is the tree root. */
    private List<TempFolders.Child> listPickedDirectory(String treeUri, String path)
        throws Exception {
        Uri directory = getTreeRootDocumentUri(Uri.parse(treeUri));
        if (!path.isEmpty()) {
            if (!TempFolders.isSafePath(path)) {
                throw new CodedException("importFailed", "Invalid folder path.");
            }
            for (String segment : path.split("/")) {
                directory = findChildDocument(directory, segment, true);
                if (directory == null) {
                    throw new CodedException("importFailed", "Folder not found.");
                }
            }
        }
        List<TempFolders.Child> children = new ArrayList<>();
        forEachChildDocument(directory, (childUri, name, mimeType, size) -> {
            boolean isDirectory = DocumentsContract.Document.MIME_TYPE_DIR.equals(mimeType);
            children.add(new TempFolders.Child(name, isDirectory ? "directory" : "file", isDirectory ? 0 : size));
            return false;
        });
        children.sort((a, b) -> a.name.compareTo(b.name));
        return children;
    }

    /**
     * Imports a project folder, either a picked folder ({uri}) or one that
     * JavaScript prepared in a staging folder ({tempFolderId, path}), into app
     * storage under a new project id. fileRenames are applied to files/ first.
     */
    private JSONObject importProjectFolder(JSONObject payload) throws Exception {
        String projectId = safePathSegment(payload.getString("projectId"));
        JSONArray renameArray = payload.optJSONArray("fileRenames");
        List<String[]> renames = new ArrayList<>();
        for (int index = 0; renameArray != null && index < renameArray.length(); index += 1) {
            JSONObject rename = renameArray.getJSONObject(index);
            renames.add(new String[] { rename.getString("from"), rename.getString("to") });
        }
        if (getProjectRoot(projectId).exists()) {
            throw new IllegalArgumentException(
                "Generated Android project storage already exists."
            );
        }

        File importWorkDir = new File(importRoot(), projectId);
        TempFolders.deleteRecursively(importWorkDir);
        try {
            String sourceUri = "";
            String sourceName = "";
            if (!payload.isNull("tempFolderId")) {
                ImportProject.moveProject(
                    tempFolders().resolveDirectory(
                        payload.getString("tempFolderId"),
                        payload.optString("path")
                    ),
                    importWorkDir
                );
            } else {
                sourceUri = payload.getString("uri").trim();
                if (sourceUri.isEmpty()) {
                    throw new IllegalArgumentException("Project folder is required.");
                }
                sourceName = copyPickedProject(sourceUri, importWorkDir);
            }
            ImportProject.applyRenames(new File(importWorkDir, "files"), renames);
            return finalizeImportedProject(importWorkDir, projectId, sourceUri, sourceName);
        } finally {
            TempFolders.deleteRecursively(importWorkDir);
        }
    }

    /** Copies a picked project folder into the work directory; returns its display name. */
    private String copyPickedProject(String uriString, File importWorkDir) throws Exception {
        Uri rootDocumentUri = getTreeRootDocumentUri(Uri.parse(uriString));
        Uri filesUri = requireChildDocument(rootDocumentUri, "files", true);
        Uri metadataUri = findChildDocument(rootDocumentUri, "file-metadata", true);
        if (findChildDocument(rootDocumentUri, EXPORT_INCOMPLETE_MARKER_NAME, false) != null) {
            throw new IllegalArgumentException("Selected project export is incomplete.");
        }

        copyImportDatabase(rootDocumentUri, importWorkDir);
        copyDocumentDirectoryContents(filesUri, new File(importWorkDir, "files"));
        File stagedMetadataRoot = new File(importWorkDir, "file-metadata");
        if (metadataUri != null) {
            copyDocumentDirectoryContents(metadataUri, stagedMetadataRoot);
        } else if (!stagedMetadataRoot.mkdirs()) {
            throw new IllegalStateException("Cannot create imported file metadata directory.");
        }
        return resolveDocumentDisplayName(rootDocumentUri, "Selected Folder");
    }

    /**
     * Shared tail of a project import. The work directory already holds
     * project.db (+ sidecars), files/ and file-metadata/. Reads and rewrites
     * the project identity, builds the bridge result, and promotes the work
     * directory into app storage.
     */
    private JSONObject finalizeImportedProject(
        File importWorkDir,
        String projectId,
        String sourceUri,
        String sourceName
    )
        throws Exception {
        File projectRoot = getProjectRoot(projectId);
        if (projectRoot.exists()) {
            throw new IllegalArgumentException(
                "Generated Android project storage already exists."
            );
        }

        File tempDbFile = new File(importWorkDir, "project.db");
        JSONObject projectInfo = readProjectInfoFromDatabaseFile(tempDbFile);
        String sourceProjectId = safePathSegment(
            projectInfo.optString("id", "")
        );
        rewriteImportedProjectIdentity(
            tempDbFile,
            sourceProjectId,
            projectId
        );
        projectInfo.put("id", projectId);

        JSONObject result = new JSONObject();
        result.put("id", projectId);
        result.put("name", projectInfo.optString("name", ""));
        result.put("description", projectInfo.optString("description", ""));
        result.put("language", projectInfo.optString("language", ""));
        if (projectInfo.has("iconFileId") && !projectInfo.isNull("iconFileId")) {
            result.put("iconFileId", projectInfo.optString("iconFileId", ""));
        } else {
            result.put("iconFileId", JSONObject.NULL);
        }
        result.put("sourceUri", sourceUri);
        result.put("sourceName", sourceName);

        promoteImportedProject(importWorkDir, projectRoot);
        return result;
    }

    private File copyImportDatabase(Uri root, File staging) throws Exception {
        if (!staging.exists() && !staging.mkdirs()) throw new IllegalStateException("Cannot stage import.");
        Exception lastError = new ProjectBackup.Failure("invalidBackup");
        for (String candidate : new String[] {"project.db", "project.db.previous"}) {
            Uri uri = findChildDocument(root, candidate, false);
            if (uri == null) continue;
            File database = new File(staging, "project.db");
            try {
                for (String suffix : new String[] {"", "-wal", "-shm", "-journal"}) {
                    deleteTemporaryFile(new File(staging, "project.db" + suffix));
                }
                copyDocumentToFile(uri, database);
                if (candidate.equals("project.db")) {
                    for (String suffix : new String[] {"-wal", "-shm", "-journal"}) {
                        Uri sidecar = findChildDocument(root, "project.db" + suffix, false);
                        if (sidecar != null) copyDocumentToFile(sidecar, new File(staging, "project.db" + suffix));
                    }
                }
                ProjectBackup.validateDatabase(database, null);
                return database;
            } catch (Exception error) { lastError = error; }
        }
        throw lastError;
    }

    private void assertNewProjectAsset(String projectId, String fileId) throws Exception {
        File root = getProjectRoot(projectId);
        if (new File(new File(root, "files"), fileId).exists() ||
            new File(new File(root, "file-metadata"), fileId + ".mime").exists()) {
            throw new ProjectBackup.Failure("assetConflict");
        }
    }

    // Runs on the bridge thread, between page calls, so no project write can
    // interleave. Copies the database (a few MB) and lists the project's
    // assets; the media itself is copied later on the backup thread.
    private ProjectBackup.Captured snapshotProjectForBackup(String projectId, File destination) throws Exception {
        // A project can be deleted after the scheduler lists it. Never recreate
        // an empty working database while trying to back up that stale entry.
        if (!getProjectDatabaseFile(projectId).isFile()) throw new ProjectBackup.Failure("failed");
        String dbPath = getProjectDatabasePath(projectId);
        if (projectTransactions.contains(dbPath) || projectExports.contains(projectId)) throw new ProjectBackup.Failure("busy");
        for (ProjectFileWriteSession session : projectFileWriteSessions.values()) {
            if (session.projectId.equals(projectId)) throw new ProjectBackup.Failure("busy");
        }
        boolean wasOpen;
        synchronized (this) { wasOpen = sqliteDatabases.containsKey(dbPath); }
        SQLiteDatabase database = openProjectDatabaseForBridge(dbPath);
        String counter;
        try (Cursor checkpoint = database.rawQuery("PRAGMA wal_checkpoint(TRUNCATE)", null)) {
            if (!checkpoint.moveToFirst() || checkpoint.getInt(0) != 0 ||
                checkpoint.getLong(1) != checkpoint.getLong(2)) throw new ProjectBackup.Failure("busy");
        }
        counter = ProjectBackup.databaseRevision(database) + ":" + backupScheduler.assetRevision(projectId);
        closeDatabase(dbPath);
        try {
            copyFile(getProjectDatabaseFile(projectId), destination);
            return ProjectBackup.capture(counter, getProjectRoot(projectId));
        } finally {
            if (wasOpen) openProjectDatabaseForBridge(dbPath);
        }
    }

    // The project's change counter. Closes the database again when it was
    // opened only to read the counter.
    private String backupCounter(String projectId) throws Exception {
        if (!getProjectDatabaseFile(projectId).isFile()) throw new ProjectBackup.Failure("failed");
        String dbPath = getProjectDatabasePath(projectId);
        boolean wasOpen;
        synchronized (this) { wasOpen = sqliteDatabases.containsKey(dbPath); }
        SQLiteDatabase database = openProjectDatabaseForBridge(dbPath);
        try {
            return ProjectBackup.databaseRevision(database) + ":" + backupScheduler.assetRevision(projectId);
        } finally {
            if (!wasOpen) closeDatabase(dbPath);
        }
    }

    // Runs a short task on the bridge thread and waits for it. Only the backup
    // thread calls this; the bridge thread never waits for the backup thread.
    private <T> T onBridgeThread(java.util.concurrent.Callable<T> task) throws Exception {
        java.util.concurrent.FutureTask<T> future = new java.util.concurrent.FutureTask<>(task);
        if (!ExecutorGuard.submit(bridgeExecutor, future)) throw new ProjectBackup.Failure("interrupted");
        try {
            return future.get();
        } catch (java.util.concurrent.ExecutionException error) {
            Throwable cause = error.getCause();
            if (cause instanceof Exception) throw (Exception) cause;
            throw error;
        }
    }

    private void pushBackupStatus(String status) {
        mainHandler.post(() -> {
            if (webView != null) {
                webView.evaluateJavascript("window.routeVNBackupStatusChanged?.(" + status + ")", null);
            }
        });
    }

    private void promoteImportedProject(File stagedRoot, File projectRoot)
        throws Exception {
        File projectsRoot = projectRoot.getParentFile();
        if (
            projectsRoot == null ||
            (!projectsRoot.exists() && !projectsRoot.mkdirs())
        ) {
            throw new IllegalStateException(
                "Failed to create Android projects directory."
            );
        }
        if (projectRoot.exists()) {
            throw new IllegalArgumentException(
                "Generated Android project storage already exists."
            );
        }

        Os.rename(stagedRoot.getAbsolutePath(), projectRoot.getAbsolutePath());
    }

    /**
     * Saves the project as a zip (see {@link ProjectExportZip}) to a document
     * from the save file picker, streaming it there directly. A failed export
     * deletes the document.
     */
    private JSONObject exportProjectZipToUri(String projectId, String uriString)
        throws Exception {
        String normalizedUri = uriString == null ? "" : uriString.trim();
        if (normalizedUri.isEmpty()) {
            throw new IllegalArgumentException("Save location is required.");
        }
        Uri destinationUri = Uri.parse(normalizedUri);
        boolean cleanupOnFailure = claimPendingSaveDocument(destinationUri);

        try {
            String safeProjectId = safePathSegment(projectId);
            File projectDbFile = getProjectDatabaseFile(safeProjectId);
            File projectRoot = getProjectRoot(safeProjectId);
            File projectFilesRoot = new File(projectRoot, "files");
            if (!projectDbFile.isFile() || !projectFilesRoot.isDirectory()) {
                throw new IllegalArgumentException("Project storage was not found.");
            }

            checkpointProjectDatabaseForExport(safeProjectId);
            JSONObject projectInfo = readProjectInfoFromDatabaseFile(projectDbFile);
            String projectInfoId = safePathSegment(projectInfo.optString("id", ""));
            if (!safeProjectId.equals(projectInfoId)) {
                throw new IllegalArgumentException("Project storage id does not match.");
            }
            validateProjectDatabaseForExport(projectDbFile);

            long writtenSize;
            try (
                OutputStream output = getContentResolver()
                    .openOutputStream(destinationUri, "wt")
            ) {
                if (output == null) {
                    throw new IllegalStateException("Failed to open save location.");
                }
                writtenSize = ProjectExportZip.write(
                    projectDbFile,
                    projectFilesRoot,
                    new File(projectRoot, "file-metadata"),
                    output
                );
            }
            assertUriSize(destinationUri, writtenSize);

            JSONObject result = new JSONObject();
            result.put("uri", destinationUri.toString());
            result.put(
                "name",
                resolveContentDisplayName(destinationUri, destinationUri.toString())
            );
            return result;
        } catch (Throwable error) {
            throw createPublicationFailure(
                "Failed to save the project ZIP.",
                destinationUri,
                cleanupOnFailure,
                error
            );
        }
    }

    private void checkpointProjectDatabaseForExport(String projectId)
        throws Exception {
        String projectDbPath = getProjectDatabasePath(projectId);
        closeDatabase(projectDbPath);

        File projectDbFile = getProjectDatabaseFile(projectId);
        SQLiteDatabase database = SQLiteDatabase.openDatabase(
            projectDbFile.getAbsolutePath(),
            null,
            SQLiteDatabase.OPEN_READWRITE
        );
        try (
            Cursor checkpoint = database.rawQuery(
                "PRAGMA wal_checkpoint(TRUNCATE)",
                null
            )
        ) {
            // A cursor runs its statement only once it is read. The zip holds
            // project.db alone, so a busy checkpoint, which leaves committed
            // changes in project.db-wal, stops the export.
            if (checkpoint.moveToFirst() && checkpoint.getInt(0) != 0) {
                throw new IllegalStateException(
                    "The project database is busy. Try exporting again."
                );
            }
        } finally {
            database.close();
        }
    }

    private void validateProjectDatabaseForExport(File databaseFile)
        throws Exception {
        SQLiteDatabase database = SQLiteDatabase.openDatabase(
            databaseFile.getAbsolutePath(),
            null,
            SQLiteDatabase.OPEN_READONLY
        );
        try {
            assertDatabaseIntegrity(database);
        } finally {
            database.close();
        }
    }

    private String getProjectDatabasePath(String projectId) {
        return PROJECTS_DIRECTORY_NAME +
            "/" +
            safePathSegment(projectId) +
            "/" +
            PROJECT_DATABASE_NAME;
    }

    private File getProjectDatabaseFile(String projectId) throws Exception {
        return new File(
            getProjectRoot(projectId),
            PROJECT_DATABASE_NAME
        ).getCanonicalFile();
    }

    private JSONArray listProjectFolders() throws Exception {
        JSONArray projects = new JSONArray();
        File projectsRoot = new File(getFilesDir(), PROJECTS_DIRECTORY_NAME);
        File[] projectDirectories = projectsRoot.listFiles();
        if (projectDirectories == null) {
            return projects;
        }

        for (File projectDirectory : projectDirectories) {
            if (!projectDirectory.isDirectory()) {
                continue;
            }

            String projectId;
            try {
                projectId = safePathSegment(projectDirectory.getName());
            } catch (Exception error) {
                continue;
            }

            File projectDbFile = new File(
                projectDirectory,
                PROJECT_DATABASE_NAME
            );
            File projectFilesRoot = new File(projectDirectory, "files");
            if (!projectDbFile.isFile() || !projectFilesRoot.isDirectory()) {
                continue;
            }

            try {
                JSONObject projectInfo = readProjectInfoFromDatabaseFile(
                    projectDbFile
                );
                String projectInfoId = safePathSegment(
                    projectInfo.optString("id", "")
                );
                if (!projectId.equals(projectInfoId)) {
                    continue;
                }

                JSONObject project = new JSONObject();
                project.put("id", projectId);
                project.put("name", projectInfo.optString("name", ""));
                project.put(
                    "description",
                    projectInfo.optString("description", "")
                );
                project.put("language", projectInfo.optString("language", ""));
                if (
                    projectInfo.has("iconFileId") &&
                    !projectInfo.isNull("iconFileId")
                ) {
                    project.put("iconFileId", projectInfo.optString("iconFileId", ""));
                } else {
                    project.put("iconFileId", JSONObject.NULL);
                }
                projects.put(project);
            } catch (Exception error) {
                Log.w(
                    TAG,
                    "Skipping invalid Android project folder: " + projectId,
                    error
                );
            }
        }

        return projects;
    }

    private File getProjectRoot(String projectId) throws Exception {
        return resolveSafeRelativeFile(
            new File(getFilesDir(), PROJECTS_DIRECTORY_NAME),
            safePathSegment(projectId)
        );
    }

    private JSONObject deleteProjectStorage(String projectId) throws Exception {
        String safeProjectId = safePathSegment(projectId);
        closeProjectFileWriteSessions(safeProjectId);
        closeDatabase(getProjectDatabasePath(safeProjectId));

        File projectRoot = getProjectRoot(safeProjectId);
        boolean existed = projectRoot.exists();
        deleteRecursively(projectRoot);

        JSONObject result = new JSONObject();
        result.put("deleted", true);
        result.put("existed", existed);
        return result;
    }

    private File getPickerRoot(String requestId) throws Exception {
        return resolveSafeRelativeFile(
            new File(getFilesDir(), "picker"),
            safePathSegment(requestId)
        );
    }

    private void deletePickerRequestFiles(String requestId) throws Exception {
        deleteRecursively(getPickerRoot(requestId));
    }

    private void deleteRecursively(File file) throws Exception {
        if (file == null || !file.exists()) {
            return;
        }

        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursively(child);
                }
            }
        }

        if (!file.delete() && file.exists()) {
            throw new IllegalStateException(
                "Failed to delete stored file."
            );
        }
    }

    private String readProjectFileMimeType(String projectId, String fileId)
        throws Exception {
        File metadataFile = resolveSafeRelativeFile(
            new File(getProjectRoot(projectId), "file-metadata"),
            safePathSegment(fileId) + ".mime"
        );
        if (!metadataFile.isFile()) {
            return "application/octet-stream";
        }
        return normalizeMimeType(
            new String(readBytes(metadataFile), StandardCharsets.UTF_8)
        );
    }

    private String resolveProjectFileMimeType(
        String projectId,
        String fileId,
        File file
    ) throws Exception {
        String mimeType = readProjectFileMimeType(projectId, fileId);
        if (isUnreliableMimeType(mimeType)) {
            String sniffedMimeType = detectMimeTypeFromFile(file);
            if (sniffedMimeType != null) {
                return sniffedMimeType;
            }
        }

        return normalizeMimeType(mimeType);
    }

    private String readPickerFileMimeType(String requestId, String fileId)
        throws Exception {
        File metadataFile = resolveSafeRelativeFile(
            new File(getPickerRoot(requestId), "file-metadata"),
            safePathSegment(fileId) + ".mime"
        );
        if (!metadataFile.isFile()) {
            return "application/octet-stream";
        }
        return normalizeMimeType(
            new String(readBytes(metadataFile), StandardCharsets.UTF_8)
        );
    }

    private String readMimeTypeForInternalPath(String path, File file)
        throws Exception {
        String normalizedPath = normalizeInternalStoragePath(path);
        String mimeType = null;
        String[] parts = normalizedPath.split("/");
        if (
            parts.length == 4 &&
            "projects".equals(parts[0]) &&
            "files".equals(parts[2])
        ) {
            mimeType = readProjectFileMimeType(parts[1], parts[3]);
        } else if (
            isTypedProjectFilePath(parts)
        ) {
            mimeType = readProjectFileMimeType(parts[1], parts[3]);
        } else if (
            parts.length == 4 &&
            "picker".equals(parts[0]) &&
            "files".equals(parts[2])
        ) {
            mimeType = readPickerFileMimeType(parts[1], parts[3]);
        } else {
            mimeType = URLConnection.guessContentTypeFromName(normalizedPath);
        }

        if (isUnreliableMimeType(mimeType)) {
            String sniffedMimeType = detectMimeTypeFromFile(file);
            if (sniffedMimeType != null) {
                return sniffedMimeType;
            }
        }

        return normalizeMimeType(mimeType);
    }

    private File resolveInternalStorageFileForPath(String normalizedPath)
        throws Exception {
        String[] parts = normalizeInternalStoragePath(normalizedPath).split("/");
        if (
            parts.length == 4 &&
            PROJECTS_DIRECTORY_NAME.equals(parts[0]) &&
            "files".equals(parts[2])
        ) {
            String safeProjectId = safePathSegment(parts[1]);
            return resolveSafeRelativeFile(
                new File(getProjectRoot(safeProjectId), "files"),
                safePathSegment(parts[3])
            );
        }

        if (isTypedProjectFilePath(parts)) {
            String safeProjectId = safePathSegment(parts[1]);
            return resolveSafeRelativeFile(
                new File(getProjectRoot(safeProjectId), "files"),
                safePathSegment(parts[3])
            );
        }

        if (
            parts.length == 4 &&
            "picker".equals(parts[0]) &&
            "files".equals(parts[2])
        ) {
            return resolveSafeRelativeFile(
                new File(getPickerRoot(safePathSegment(parts[1])), "files"),
                safePathSegment(parts[3])
            );
        }

        throw new SecurityException("Unsupported Android internal file path.");
    }

    private boolean isTypedProjectFilePath(String[] parts) {
        return (
            parts.length == 5 &&
            "projects".equals(parts[0]) &&
            "typed-files".equals(parts[2]) &&
            parts[4].startsWith("asset.")
        );
    }

    private boolean isUnreliableMimeType(String mimeType) {
        String normalizedMimeType = mimeType == null ? "" : mimeType.trim().toLowerCase();
        return (
            normalizedMimeType.isEmpty() ||
            "text/plain".equals(normalizedMimeType) ||
            "application/octet-stream".equals(normalizedMimeType)
        );
    }

    private String detectMimeTypeFromFile(File file) {
        byte[] header = readFileHeader(file, 16);
        if (header.length >= 8 &&
            (header[0] & 0xff) == 0x89 &&
            header[1] == 0x50 &&
            header[2] == 0x4e &&
            header[3] == 0x47 &&
            header[4] == 0x0d &&
            header[5] == 0x0a &&
            header[6] == 0x1a &&
            header[7] == 0x0a) {
            return "image/png";
        }

        if (
            header.length >= 3 &&
            (header[0] & 0xff) == 0xff &&
            (header[1] & 0xff) == 0xd8
        ) {
            return "image/jpeg";
        }

        if (
            header.length >= 12 &&
            header[0] == 0x52 &&
            header[1] == 0x49 &&
            header[2] == 0x46 &&
            header[3] == 0x46 &&
            header[8] == 0x57 &&
            header[9] == 0x45 &&
            header[10] == 0x42 &&
            header[11] == 0x50
        ) {
            return "image/webp";
        }

        if (
            header.length >= 4 &&
            header[0] == 0x00 &&
            header[1] == 0x01 &&
            header[2] == 0x00 &&
            header[3] == 0x00
        ) {
            return "font/ttf";
        }

        if (
            header.length >= 4 &&
            header[0] == 0x4f &&
            header[1] == 0x54 &&
            header[2] == 0x54 &&
            header[3] == 0x4f
        ) {
            return "font/otf";
        }

        if (
            header.length >= 4 &&
            header[0] == 0x77 &&
            header[1] == 0x4f &&
            header[2] == 0x46 &&
            header[3] == 0x46
        ) {
            return "font/woff";
        }

        if (
            header.length >= 4 &&
            header[0] == 0x77 &&
            header[1] == 0x4f &&
            header[2] == 0x46 &&
            header[3] == 0x32
        ) {
            return "font/woff2";
        }

        return null;
    }

    private String normalizeMimeType(String mimeType) {
        String normalizedMimeType = mimeType == null ? "" : mimeType.trim();
        return normalizedMimeType.isEmpty()
            ? "application/octet-stream"
            : normalizedMimeType;
    }

    private String normalizeInternalStoragePath(String path) {
        String normalizedPath = path == null ? "" : path.trim();
        while (normalizedPath.startsWith("/")) {
            normalizedPath = normalizedPath.substring(1);
        }
        if (normalizedPath.startsWith("android-files/")) {
            normalizedPath = normalizedPath.substring("android-files/".length());
        }
        return normalizedPath;
    }

    // A picker opened by a page that is gone has closed by the time another page
    // can ask for one, so it does not count, even if its answer never came.
    private boolean isPickerOpen(String pendingRequestId) {
        return pendingRequestId != null && !pickerRequests.hasOutlivedPage(pendingRequestId);
    }

    // The picker that was in front when Android ended the previous page, with
    // its answer once there is one, or null. Each page asks once as it starts,
    // before it can open a picker, so any other copied picks are left over from
    // pages that never read them.
    private JSONObject takeInterruptedPick() {
        JSONObject pick = pickerRequests.take();
        File[] copiedPicks = new File(getFilesDir(), "picker").listFiles();
        if (copiedPicks != null) {
            for (File copiedPick : copiedPicks) {
                if (pick != null && copiedPick.getName().equals(pick.optString("requestId"))) {
                    continue;
                }
                try {
                    deleteRecursively(copiedPick);
                } catch (Exception error) {
                    Log.w(TAG, "Failed to clean up copied picker files.", error);
                }
            }
        }
        return pick;
    }

    private void launchAndroidFilePicker(
        String requestId,
        boolean multiple,
        String accept,
        String source
    ) {
        if (isPickerOpen(pendingAndroidFilePickerRequestId)) {
            sendAndroidFilePickerError(
                requestId,
                "Another file picker is already open."
            );
            return;
        }

        try {
            deletePickerRequestFiles(requestId);
        } catch (Exception error) {
            sendAndroidFilePickerError(
                requestId,
                "Failed to prepare file picker storage."
            );
            return;
        }

        pendingAndroidFilePickerRequestId = requestId;
        pendingAndroidFilePickerMultiple = multiple;

        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);

        String[] mimeTypes = resolveAcceptedMimeTypes(accept);
        intent.setType(resolvePickerIntentType(mimeTypes));
        if (mimeTypes.length > 1) {
            intent.putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes);
        }

        try {
            if ("gallery".equals(source)) {
                intent = MediaPickerIntents.createGallery(this, mimeTypes, multiple);
            }
            startActivityForResult(intent, ANDROID_FILE_PICKER_REQUEST_CODE);
        } catch (ActivityNotFoundException error) {
            clearPendingAndroidFilePicker();
            sendAndroidFilePickerError(requestId, "No file picker is available.");
        } catch (SecurityException error) {
            // Android can refuse to start a picker for this app, for example
            // a gallery activity that other apps may not open. Uncaught, this
            // ends the app.
            clearPendingAndroidFilePicker();
            sendAndroidFilePickerError(requestId, "The file picker could not be opened.");
        }
    }

    private void handleAndroidFilePickerActivityResult(
        int resultCode,
        Intent data
    ) {
        String requestId = pendingAndroidFilePickerRequestId;
        boolean multiple = pendingAndroidFilePickerMultiple;
        clearPendingAndroidFilePicker();

        if (requestId == null) {
            return;
        }

        try {
            JSONObject result = new JSONObject();
            result.put("requestId", requestId);

            if (resultCode != RESULT_OK || data == null) {
                result.put("files", new JSONArray());
                sendAndroidFilePickerResult(result);
                return;
            }

            JSONArray files = new JSONArray();
            JSONArray uris = collectPickedUris(data, multiple);
            for (int index = 0; index < uris.length(); index += 1) {
                files.put(
                    createPickerFileResult(
                        requestId,
                        Uri.parse(uris.getString(index)),
                        index
                    )
                );
            }

            result.put("files", files);
            sendAndroidFilePickerResult(result);
        } catch (Exception error) {
            try {
                deletePickerRequestFiles(requestId);
            } catch (Exception cleanupError) {
                Log.w(
                    TAG,
                    "Failed to clean picker files after picker error.",
                    cleanupError
                );
            }
            sendAndroidFilePickerError(
                requestId,
                error.getMessage() == null
                    ? "Failed to read selected file."
                    : error.getMessage()
            );
        }
    }

    private void clearPendingAndroidFilePicker() {
        pendingAndroidFilePickerRequestId = null;
        pendingAndroidFilePickerMultiple = false;
    }

    private void launchAndroidSaveFilePicker(
        String requestId,
        String filename,
        String mimeType
    ) {
        if (isPickerOpen(pendingAndroidSaveFilePickerRequestId)) {
            sendAndroidSaveFilePickerError(
                requestId,
                "Another save dialog is already open."
            );
            return;
        }

        pendingAndroidSaveFilePickerRequestId = requestId;

        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        intent.setType(normalizeMimeType(mimeType));
        intent.putExtra(Intent.EXTRA_TITLE, sanitizeDownloadFilename(filename));

        try {
            startActivityForResult(intent, ANDROID_SAVE_FILE_PICKER_REQUEST_CODE);
        } catch (ActivityNotFoundException error) {
            clearPendingAndroidSaveFilePicker();
            sendAndroidSaveFilePickerError(
                requestId,
                "No save location picker is available."
            );
        }
    }

    private void handleAndroidSaveFilePickerActivityResult(
        int resultCode,
        Intent data
    ) {
        String requestId = pendingAndroidSaveFilePickerRequestId;
        clearPendingAndroidSaveFilePicker();

        if (requestId == null) {
            return;
        }

        try {
            JSONObject result = new JSONObject();
            result.put("requestId", requestId);

            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                result.put("uri", JSONObject.NULL);
                sendAndroidSaveFilePickerResult(result);
                return;
            }

            Uri saveDocumentUri = data.getData();
            rememberPendingSaveDocument(saveDocumentUri);
            result.put("uri", saveDocumentUri.toString());
            sendAndroidSaveFilePickerResult(result);
        } catch (Exception error) {
            sendAndroidSaveFilePickerError(
                requestId,
                error.getMessage() == null
                    ? "Failed to select save location."
                    : error.getMessage()
            );
        }
    }

    private void clearPendingAndroidSaveFilePicker() {
        pendingAndroidSaveFilePickerRequestId = null;
    }

    // Before Android 10 the picker hides internal storage unless asked to
    // show it, and Documents exists only once an app has created it. Without
    // both, the picker opens at Recent with no folder to choose, so start at
    // the storage root when Documents is missing.
    static Intent folderPickerIntent(boolean writable, boolean startInDocuments, File documents) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.putExtra("android.content.extra.SHOW_ADVANCED", true);
        if (startInDocuments && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            boolean documentsMissing = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && !documents.isDirectory();
            intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI,
                DocumentsContract.buildDocumentUri("com.android.externalstorage.documents",
                    documentsMissing ? "primary:" : "primary:" + Environment.DIRECTORY_DOCUMENTS));
        }
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if (writable) {
            intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        }
        intent.addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        intent.addFlags(Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        return intent;
    }

    private void launchAndroidFolderPicker(String requestId, boolean writable, boolean startInDocuments) {
        if (isPickerOpen(pendingAndroidFolderPickerRequestId)) {
            sendAndroidFolderPickerError(
                requestId,
                "Another folder picker is already open."
            );
            return;
        }

        pendingAndroidFolderPickerRequestId = requestId;

        Intent intent = folderPickerIntent(writable, startInDocuments,
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS));

        try {
            startActivityForResult(intent, ANDROID_FOLDER_PICKER_REQUEST_CODE);
        } catch (ActivityNotFoundException error) {
            clearPendingAndroidFolderPicker();
            sendAndroidFolderPickerError(
                requestId,
                "No folder picker is available."
            );
        }
    }

    private void handleAndroidFolderPickerActivityResult(
        int resultCode,
        Intent data
    ) {
        String requestId = pendingAndroidFolderPickerRequestId;
        clearPendingAndroidFolderPicker();

        if (requestId == null) {
            return;
        }

        try {
            JSONObject result = new JSONObject();
            result.put("requestId", requestId);

            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                result.put("folder", JSONObject.NULL);
                sendAndroidFolderPickerResult(result);
                return;
            }

            Uri treeUri = data.getData();
            persistTreePermission(treeUri, data.getFlags());
            Uri rootDocumentUri = getTreeRootDocumentUri(treeUri);
            JSONObject folder = new JSONObject();
            folder.put("uri", treeUri.toString());
            folder.put(
                "name",
                resolveDocumentDisplayName(rootDocumentUri, "Selected Folder")
            );
            result.put("folder", folder);
            sendAndroidFolderPickerResult(result);
        } catch (Exception error) {
            sendAndroidFolderPickerError(
                requestId,
                error.getMessage() == null
                    ? "Failed to select folder."
                    : error.getMessage()
            );
        }
    }

    private void clearPendingAndroidFolderPicker() {
        pendingAndroidFolderPickerRequestId = null;
    }

    private void launchAndroidArchivePicker(String requestId) {
        if (isPickerOpen(pendingAndroidArchivePickerRequestId)) {
            sendAndroidArchivePickerError(
                requestId,
                "Another archive picker is already open."
            );
            return;
        }

        pendingAndroidArchivePickerRequestId = requestId;

        // The picked zip is copied out of its content URI immediately during
        // import, so no persistable permission is taken.
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.setType("*/*");
        intent.putExtra(
            Intent.EXTRA_MIME_TYPES,
            new String[] {
                "application/zip",
                "application/x-zip-compressed",
                "application/octet-stream",
            }
        );

        try {
            startActivityForResult(intent, ANDROID_ARCHIVE_PICKER_REQUEST_CODE);
        } catch (ActivityNotFoundException error) {
            clearPendingAndroidArchivePicker();
            sendAndroidArchivePickerError(
                requestId,
                "No archive picker is available."
            );
        }
    }

    private void handleAndroidArchivePickerActivityResult(
        int resultCode,
        Intent data
    ) {
        String requestId = pendingAndroidArchivePickerRequestId;
        clearPendingAndroidArchivePicker();

        if (requestId == null) {
            return;
        }

        try {
            JSONObject result = new JSONObject();
            result.put("requestId", requestId);

            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                result.put("archive", JSONObject.NULL);
                result.put("uri", JSONObject.NULL);
                result.put("name", JSONObject.NULL);
                sendAndroidArchivePickerResult(result);
                return;
            }

            Uri archiveUri = data.getData();
            String archiveName = resolveContentDisplayName(archiveUri, "Project Archive");
            JSONObject archive = new JSONObject();
            archive.put("uri", archiveUri.toString());
            archive.put("name", archiveName);
            result.put("archive", archive);
            result.put("uri", archiveUri.toString());
            result.put("name", archiveName);
            sendAndroidArchivePickerResult(result);
        } catch (Exception error) {
            sendAndroidArchivePickerError(
                requestId,
                error.getMessage() == null
                    ? "Failed to select archive."
                    : error.getMessage()
            );
        }
    }

    private void clearPendingAndroidArchivePicker() {
        pendingAndroidArchivePickerRequestId = null;
    }

    private void persistTreePermission(Uri treeUri, int flags) {
        if (treeUri == null) {
            return;
        }

        int persistableFlags =
            flags &
            (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        if (persistableFlags == 0) {
            return;
        }

        try {
            getContentResolver()
                .takePersistableUriPermission(treeUri, persistableFlags);
        } catch (Exception error) {
            Log.w(TAG, "Failed to persist folder permission.", error);
        }
    }

    private JSONArray collectPickedUris(Intent data, boolean multiple)
        throws Exception {
        JSONArray uris = new JSONArray();
        ClipData clipData = data.getClipData();
        if (multiple && clipData != null) {
            for (int index = 0; index < clipData.getItemCount(); index += 1) {
                Uri uri = clipData.getItemAt(index).getUri();
                if (uri != null) {
                    uris.put(uri.toString());
                }
            }
            return uris;
        }

        Uri uri = data.getData();
        if (uri != null) {
            uris.put(uri.toString());
        }
        return uris;
    }

    private Uri getTreeRootDocumentUri(Uri treeUri) {
        return DocumentsContract.buildDocumentUriUsingTree(
            treeUri,
            DocumentsContract.getTreeDocumentId(treeUri)
        );
    }

    private Uri getChildDocumentsUri(Uri directoryUri) {
        return DocumentsContract.buildChildDocumentsUriUsingTree(
            directoryUri,
            DocumentsContract.getDocumentId(directoryUri)
        );
    }

    private interface ChildVisitor {
        /** Returns true to stop visiting. */
        boolean visit(Uri childUri, String name, String mimeType, long size) throws Exception;
    }

    /** Visits the children of a document folder through DocumentsContract. */
    private void forEachChildDocument(Uri directoryUri, ChildVisitor visitor)
        throws Exception {
        String[] projection = new String[] {
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
        };
        Uri childrenUri = getChildDocumentsUri(directoryUri);

        try (
            Cursor cursor = getContentResolver()
                .query(childrenUri, projection, null, null, null)
        ) {
            while (cursor != null && cursor.moveToNext()) {
                Uri childUri = DocumentsContract.buildDocumentUriUsingTree(
                    directoryUri,
                    cursor.getString(0)
                );
                long size = cursor.isNull(3) ? 0 : cursor.getLong(3);
                if (visitor.visit(childUri, cursor.getString(1), cursor.getString(2), size)) {
                    return;
                }
            }
        }
    }

    private Uri findChildDocument(
        Uri parentDocumentUri,
        String childName,
        boolean shouldBeDirectory
    ) throws Exception {
        Uri[] found = new Uri[1];
        forEachChildDocument(parentDocumentUri, (childUri, name, mimeType, size) -> {
            if (!childName.equals(name)) {
                return false;
            }
            boolean isDirectory = DocumentsContract.Document.MIME_TYPE_DIR.equals(mimeType);
            if (shouldBeDirectory == isDirectory) {
                found[0] = childUri;
            }
            return true;
        });
        return found[0];
    }

    private Uri requireChildDocument(
        Uri parentDocumentUri,
        String childName,
        boolean shouldBeDirectory
    ) throws Exception {
        Uri childUri = findChildDocument(
            parentDocumentUri,
            childName,
            shouldBeDirectory
        );
        if (childUri == null) {
            throw new IllegalArgumentException(
                "Selected folder is missing " + childName + "."
            );
        }
        return childUri;
    }

    private String resolveDocumentDisplayName(Uri documentUri, String fallback) {
        String[] projection = new String[] {
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
        };

        try (
            Cursor cursor = getContentResolver()
                .query(documentUri, projection, null, null, null)
        ) {
            if (cursor != null && cursor.moveToFirst()) {
                String displayName = cursor.getString(0);
                if (displayName != null && !displayName.trim().isEmpty()) {
                    return displayName;
                }
            }
        } catch (Exception ignored) {
            // Keep the fallback if the provider cannot return a display name.
        }

        return fallback;
    }

    private void copyDocumentDirectoryContents(Uri directoryUri, File outputDirectory)
        throws Exception {
        if (!outputDirectory.exists() && !outputDirectory.mkdirs()) {
            throw new IllegalStateException("Failed to create import directory.");
        }

        forEachChildDocument(directoryUri, (childUri, name, mimeType, size) -> {
            File outputFile = resolveSafeRelativeFile(
                outputDirectory,
                sanitizeImportedFilename(name)
            );
            if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mimeType)) {
                copyDocumentDirectoryContents(childUri, outputFile);
            } else {
                copyDocumentToFile(childUri, outputFile);
            }
            return false;
        });
    }

    private void copyDocumentToFile(Uri documentUri, File outputFile)
        throws Exception {
        try (InputStream input = getContentResolver().openInputStream(documentUri)) {
            if (input == null) {
                throw new IllegalStateException("Failed to read selected project.");
            }
            writeStream(outputFile, input);
        }
    }

    private void copyFile(File sourceFile, File outputFile) throws Exception {
        try (FileInputStream input = new FileInputStream(sourceFile)) {
            writeStream(outputFile, input);
        }
    }

    private JSONObject readProjectInfoFromDatabaseFile(File databaseFile)
        throws Exception {
        SQLiteDatabase database = SQLiteDatabase.openDatabase(
            databaseFile.getAbsolutePath(),
            null,
            SQLiteDatabase.OPEN_READONLY
        );

        try {
            String rawProjectInfo = readAppStateValue(database, "projectInfo");
            if (rawProjectInfo == null || rawProjectInfo.trim().isEmpty()) {
                throw new IllegalArgumentException(
                    "Selected folder is not a RouteVN project."
                );
            }

            JSONObject projectInfo = new JSONObject(rawProjectInfo);
            if (projectInfo.optString("id", "").trim().isEmpty()) {
                throw new IllegalArgumentException(
                    "Selected project is missing an id."
                );
            }
            return projectInfo;
        } finally {
            database.close();
        }
    }

    private void rewriteImportedProjectIdentity(
        File databaseFile,
        String sourceProjectId,
        String targetProjectId
    ) throws Exception {
        if (sourceProjectId.equals(targetProjectId)) {
            throw new IllegalArgumentException(
                "Imported project must use a new project id."
            );
        }

        SQLiteDatabase database = SQLiteDatabase.openDatabase(
            databaseFile.getAbsolutePath(),
            null,
            SQLiteDatabase.OPEN_READWRITE
        );

        try {
            assertDatabaseIntegrity(database);
            if (!hasTable(database, "app_state")) {
                throw new IllegalArgumentException(
                    "Selected project uses an unsupported database format."
                );
            }

            String rawProjectInfo = readKeyValueTableValue(
                database,
                "app_state",
                "projectInfo"
            );
            if (rawProjectInfo == null || rawProjectInfo.trim().isEmpty()) {
                throw new IllegalArgumentException(
                    "Selected project is missing project information."
                );
            }
            JSONObject projectInfo = new JSONObject(rawProjectInfo);
            String storedProjectId = safePathSegment(
                projectInfo.optString("id", "")
            );
            if (!sourceProjectId.equals(storedProjectId)) {
                throw new IllegalArgumentException(
                    "Selected project identity does not match."
                );
            }

            assertCommittedProjectIdentity(database, sourceProjectId);

            database.beginTransaction();
            try {
                projectInfo.put("id", targetProjectId);
                ContentValues projectInfoValues = new ContentValues();
                projectInfoValues.put("value", projectInfo.toString());
                int updatedProjectInfo = database.update(
                    "app_state",
                    projectInfoValues,
                    "key = ?",
                    new String[] { "projectInfo" }
                );
                if (updatedProjectInfo != 1) {
                    throw new IllegalArgumentException(
                        "Selected project is missing project information."
                    );
                }
                database.delete(
                    "app_state",
                    "key = ?",
                    new String[] {
                        "collab.lastCommittedId:" + sourceProjectId,
                    }
                );

                String sourceCreateEventId =
                    "project-create:" + sourceProjectId;
                String targetCreateEventId =
                    "project-create:" + targetProjectId;

                if (hasTable(database, "committed_events")) {
                    ContentValues committedIdentity = new ContentValues();
                    committedIdentity.put("project_id", targetProjectId);
                    database.update(
                        "committed_events",
                        committedIdentity,
                        null,
                        null
                    );

                    ContentValues committedCreateId = new ContentValues();
                    committedCreateId.put("id", targetCreateEventId);
                    database.update(
                        "committed_events",
                        committedCreateId,
                        "id = ?",
                        new String[] { sourceCreateEventId }
                    );
                }

                if (hasTable(database, "local_drafts")) {
                    ContentValues draftCreateId = new ContentValues();
                    draftCreateId.put("id", targetCreateEventId);
                    database.update(
                        "local_drafts",
                        draftCreateId,
                        "id = ?",
                        new String[] { sourceCreateEventId }
                    );
                }

                database.setTransactionSuccessful();
            } finally {
                database.endTransaction();
            }

            try (
                Cursor checkpoint = database.rawQuery(
                    "PRAGMA wal_checkpoint(TRUNCATE)",
                    null
                )
            ) {
                if (!checkpoint.moveToFirst()) {
                    throw new IllegalStateException(
                        "Failed to checkpoint imported project database."
                    );
                }
            }
            assertDatabaseIntegrity(database);
        } finally {
            database.close();
        }

        deleteTemporaryFile(
            new File(databaseFile.getAbsolutePath() + "-wal")
        );
        deleteTemporaryFile(
            new File(databaseFile.getAbsolutePath() + "-shm")
        );
        deleteTemporaryFile(
            new File(databaseFile.getAbsolutePath() + "-journal")
        );
    }

    private void assertCommittedProjectIdentity(
        SQLiteDatabase database,
        String sourceProjectId
    ) throws Exception {
        if (!hasTable(database, "committed_events")) {
            return;
        }

        try (
            Cursor cursor = database.rawQuery(
                "SELECT project_id FROM committed_events " +
                "WHERE project_id IS NOT NULL AND project_id <> ? LIMIT 1",
                new String[] { sourceProjectId }
            )
        ) {
            if (cursor.moveToFirst()) {
                throw new IllegalArgumentException(
                    "Selected project contains mismatched repository history."
                );
            }
        }
    }

    private void assertDatabaseIntegrity(SQLiteDatabase database)
        throws Exception {
        try (
            Cursor cursor = database.rawQuery("PRAGMA integrity_check", null)
        ) {
            if (
                !cursor.moveToFirst() ||
                !"ok".equalsIgnoreCase(cursor.getString(0))
            ) {
                throw new IllegalArgumentException(
                    "Selected project database is corrupted."
                );
            }
        }
    }

    private String readAppStateValue(SQLiteDatabase database, String key)
        throws Exception {
        if (hasTable(database, "app_state")) {
            String value = readKeyValueTableValue(database, "app_state", key);
            if (value != null) {
                return value;
            }
        }

        if (hasTable(database, "kv")) {
            return readKeyValueTableValue(database, "kv", key);
        }

        return null;
    }

    private boolean hasTable(SQLiteDatabase database, String tableName)
        throws Exception {
        try (
            Cursor cursor = database.rawQuery(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
                new String[] { tableName }
            )
        ) {
            return cursor.moveToFirst();
        }
    }

    private String readKeyValueTableValue(
        SQLiteDatabase database,
        String tableName,
        String key
    ) throws Exception {
        try (
            Cursor cursor = database.rawQuery(
                "SELECT value FROM " + tableName + " WHERE key = ?",
                new String[] { key }
            )
        ) {
            if (!cursor.moveToFirst()) {
                return null;
            }

            return cursor.getString(0);
        }
    }

    private String sanitizeImportedFilename(String filename) {
        String resolvedFilename = filename == null ? "" : filename.trim();
        if (resolvedFilename.isEmpty()) {
            resolvedFilename = "file";
        }
        return resolvedFilename.replaceAll("[\\\\/]+", "-");
    }

    private JSONObject createPickerFileResult(
        String requestId,
        Uri uri,
        int index
    ) throws Exception {
        String fileId = safePathSegment("file-" + index);
        String displayName = resolveContentDisplayName(uri, fileId);
        String mimeType = resolveContentMimeType(uri, displayName);
        displayName = ensureAudioFileExtension(displayName, mimeType);
        long size = writePickerFileBytes(requestId, fileId, uri, mimeType);

        JSONObject file = new JSONObject();
        file.put("requestId", requestId);
        file.put("fileId", fileId);
        file.put("name", displayName);
        file.put("type", mimeType);
        file.put("size", size);
        file.put(
            "url",
            "https://" +
            APP_ASSET_HOST +
            "/android-files/picker/" +
            requestId +
            "/files/" +
            fileId
        );
        return file;
    }

    private long writePickerFileBytes(
        String requestId,
        String fileId,
        Uri uri,
        String mimeType
    ) throws Exception {
        File pickerRoot = getPickerRoot(requestId);
        File file = resolveSafeRelativeFile(new File(pickerRoot, "files"), fileId);
        File metadataFile = resolveSafeRelativeFile(
            new File(pickerRoot, "file-metadata"),
            fileId + ".mime"
        );

        long size;
        try (InputStream input = getContentResolver().openInputStream(uri)) {
            if (input == null) {
                throw new IllegalStateException("Failed to read selected file.");
            }
            size = writeStream(file, input);
        }

        writeBytes(
            metadataFile,
            normalizeMimeType(mimeType).getBytes(StandardCharsets.UTF_8)
        );
        return size;
    }

    private String resolveContentDisplayName(Uri uri, String fallbackName) {
        try (
            Cursor cursor = getContentResolver()
                .query(uri, null, null, null, null)
        ) {
            if (cursor != null && cursor.moveToFirst()) {
                int nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (nameIndex >= 0) {
                    String displayName = cursor.getString(nameIndex);
                    if (displayName != null && !displayName.trim().isEmpty()) {
                        return displayName.trim();
                    }
                }
            }
        } catch (Exception error) {
            // Fall back to a generated file name below.
        }

        return fallbackName;
    }

    private String resolveContentMimeType(Uri uri, String displayName) {
        String mimeType = getContentResolver().getType(uri);
        if (!isUnreliableMimeType(mimeType)) {
            return mimeType;
        }

        String guessedMimeType = URLConnection.guessContentTypeFromName(displayName);
        return normalizeMimeType(guessedMimeType);
    }

    // Android 10 and earlier name audio documents after their title tag, which
    // has no file extension. Sound uploads check the extension, so add it.
    private String ensureAudioFileExtension(String displayName, String mimeType) {
        String extension = resolveAudioFileExtension(mimeType);
        String lowerCaseName = displayName.toLowerCase(Locale.ROOT);
        if (
            extension == null ||
            lowerCaseName.endsWith(".mp3") ||
            lowerCaseName.endsWith(".wav") ||
            lowerCaseName.endsWith(".ogg")
        ) {
            return displayName;
        }

        return displayName + "." + extension;
    }

    private String resolveAudioFileExtension(String mimeType) {
        switch (mimeType.trim().toLowerCase(Locale.ROOT)) {
            case "audio/mpeg":
            case "audio/mp3":
            case "audio/x-mpeg":
                return "mp3";
            case "audio/wav":
            case "audio/wave":
            case "audio/x-wav":
                return "wav";
            case "audio/ogg":
            case "application/ogg":
                return "ogg";
            default:
                return null;
        }
    }

    private String[] resolveAcceptedMimeTypes(String accept) {
        String normalizedAccept = accept == null ? "" : accept;
        String[] tokens = normalizedAccept.split(",");
        JSONArray mimeTypes = new JSONArray();

        for (String token : tokens) {
            String value = token.trim().toLowerCase();
            if (value.isEmpty()) {
                continue;
            }

            String mimeType = mapAcceptedValueToMimeType(value);
            if (mimeType == null) {
                continue;
            }

            addAcceptedMimeType(mimeTypes, mimeType);
            // Android reports WAV files as audio/x-wav, and up to Android 10 its
            // Audio section reports OGG files as application/ogg. The picker
            // greys out files whose type is not listed.
            if ("audio/wav".equals(mimeType)) {
                addAcceptedMimeType(mimeTypes, "audio/x-wav");
            } else if ("audio/ogg".equals(mimeType)) {
                addAcceptedMimeType(mimeTypes, "application/ogg");
            }
        }

        if (mimeTypes.length() == 0) {
            return new String[0];
        }

        String[] result = new String[mimeTypes.length()];
        for (int index = 0; index < mimeTypes.length(); index += 1) {
            result[index] = mimeTypes.optString(index);
        }
        return result;
    }

    private void addAcceptedMimeType(JSONArray mimeTypes, String mimeType) {
        for (int index = 0; index < mimeTypes.length(); index += 1) {
            if (mimeType.equals(mimeTypes.optString(index))) {
                return;
            }
        }
        mimeTypes.put(mimeType);
    }

    private String mapAcceptedValueToMimeType(String value) {
        if (value.contains("/")) {
            return value;
        }

        switch (value) {
            case ".jpg":
            case ".jpeg":
                return "image/jpeg";
            case ".png":
                return "image/png";
            case ".webp":
                return "image/webp";
            case ".gif":
                return "image/gif";
            case ".mp3":
                return "audio/mpeg";
            case ".wav":
                return "audio/wav";
            case ".ogg":
                return "audio/ogg";
            case ".mp4":
                return "video/mp4";
            case ".ttf":
                return "font/ttf";
            case ".otf":
                return "font/otf";
            case ".woff":
                return "font/woff";
            case ".woff2":
                return "font/woff2";
            default:
                return null;
        }
    }

    private String resolvePickerIntentType(String[] mimeTypes) {
        if (mimeTypes.length == 0) {
            return "*/*";
        }

        if (mimeTypes.length == 1) {
            return mimeTypes[0];
        }

        String prefix = mimeTypes[0].split("/", 2)[0];
        for (String mimeType : mimeTypes) {
            String currentPrefix = mimeType.split("/", 2)[0];
            if (!prefix.equals(currentPrefix)) {
                return "*/*";
            }
        }

        return prefix + "/*";
    }

    private void sendAndroidFilePickerError(String requestId, String message) {
        try {
            JSONObject result = new JSONObject();
            JSONObject error = new JSONObject();
            result.put("requestId", requestId);
            error.put("message", message);
            result.put("error", error);
            sendAndroidFilePickerResult(result);
        } catch (Exception ignored) {
            // Nothing useful to report if JSON construction fails.
        }
    }

    private void sendAndroidFilePickerResult(JSONObject result) {
        sendPickerResult("__routeVNAndroidFilePickerResult", result);
    }

    // Sends a picker's answer to the page that asked, or keeps it for the next
    // page if that one is gone. The script does not run if the renderer has died
    // and Android has not said so yet, so only its reply counts as delivered.
    private void sendPickerResult(String callback, JSONObject result) {
        if (pickerRequests.answered(result) || webView == null) {
            return;
        }

        webView.evaluateJavascript(
            "(function(result){if(!window." + callback + "){return false;}" +
            "window." + callback + "(result);return true;})(" +
            result.toString() +
            ");",
            reply -> {
                if ("true".equals(reply)) {
                    pickerRequests.delivered(result.optString("requestId"));
                }
            }
        );
    }

    private void sendAndroidSaveFilePickerError(String requestId, String message) {
        try {
            JSONObject result = new JSONObject();
            JSONObject error = new JSONObject();
            result.put("requestId", requestId);
            error.put("message", message);
            result.put("error", error);
            sendAndroidSaveFilePickerResult(result);
        } catch (Exception ignored) {
            // Nothing useful to report if JSON construction fails.
        }
    }

    private void sendAndroidSaveFilePickerResult(JSONObject result) {
        sendPickerResult("__routeVNAndroidSaveFileResult", result);
    }

    private void sendAndroidFolderPickerError(String requestId, String message) {
        try {
            JSONObject result = new JSONObject();
            JSONObject error = new JSONObject();
            result.put("requestId", requestId);
            error.put("message", message);
            result.put("error", error);
            sendAndroidFolderPickerResult(result);
        } catch (Exception ignored) {
            // Nothing useful to report if JSON construction fails.
        }
    }

    private void sendAndroidFolderPickerResult(JSONObject result) {
        sendPickerResult("__routeVNAndroidFolderPickerResult", result);
    }

    private void sendAndroidArchivePickerError(String requestId, String message) {
        try {
            JSONObject result = new JSONObject();
            JSONObject error = new JSONObject();
            result.put("requestId", requestId);
            error.put("message", message);
            result.put("error", error);
            sendAndroidArchivePickerResult(result);
        } catch (Exception ignored) {
            // Nothing useful to report if JSON construction fails.
        }
    }

    private void sendAndroidArchivePickerResult(JSONObject result) {
        sendPickerResult("__routeVNAndroidArchivePickerResult", result);
    }

    private void sendAndroidProjectExportError(
        String requestId,
        String message,
        Exception error
    ) {
        Log.e(TAG, "Failed to export Android project.", error);
        try {
            JSONObject result = new JSONObject();
            JSONObject errorBody = new JSONObject();
            result.put("requestId", requestId);
            errorBody.put("message", message);
            result.put("error", errorBody);
            sendAndroidProjectExportResult(result);
        } catch (Exception ignored) {
            // Nothing useful to report if JSON construction fails.
        }
    }

    /**
     * Delivers import progress {tempFolderId, current, total} to the optional JS
     * callback window.__routeVNAndroidTransferProgress.
     */
    private void sendAndroidTransferProgress(JSONObject event) {
        mainHandler.post(() -> {
            if (webView == null) {
                return;
            }
            webView.evaluateJavascript(
                "(function(event){if(window.__routeVNAndroidTransferProgress){window.__routeVNAndroidTransferProgress(event);}})(" +
                event.toString() +
                ");",
                null
            );
        });
    }

    private void sendAndroidProjectExportResult(JSONObject result) {
        if (webView == null) {
            return;
        }

        mainHandler.post(() -> {
            if (webView == null) {
                return;
            }
            webView.evaluateJavascript(
                "(function(result){if(window.__routeVNAndroidProjectExportResult){window.__routeVNAndroidProjectExportResult(result);}})(" +
                result.toString() +
                ");",
                null
            );
        });
    }

    private File resolveSafeRelativeFile(File root, String relativePath)
        throws Exception {
        String normalizedRelativePath = normalizeInternalStoragePath(relativePath);
        if (normalizedRelativePath.length() == 0) {
            throw new IllegalArgumentException("Relative path is required.");
        }

        File rootFile = root.getCanonicalFile();
        File targetFile = new File(rootFile, normalizedRelativePath).getCanonicalFile();
        String rootPath = rootFile.getPath();
        String targetPath = targetFile.getPath();
        if (
            !targetPath.equals(rootPath) &&
            !targetPath.startsWith(rootPath + File.separator)
        ) {
            throw new SecurityException("Path escapes app storage.");
        }
        return targetFile;
    }

    private String safePathSegment(String value) {
        String segment = value == null ? "" : value.trim();
        if (!segment.matches("[A-Za-z0-9_-]{1,128}")) {
            throw new IllegalArgumentException("Invalid app storage path segment.");
        }
        return segment;
    }

    private String sanitizeDownloadFilename(String filename) {
        String resolvedFilename = filename == null ? "" : filename.trim();
        if (resolvedFilename.isEmpty()) {
            resolvedFilename = "download";
        }
        resolvedFilename = resolvedFilename.replaceAll("[\\\\/]+", "-");
        resolvedFilename = resolvedFilename.replaceAll("[\\r\\n\\t]+", " ");
        if (resolvedFilename.length() > 160) {
            resolvedFilename = resolvedFilename.substring(0, 160);
        }
        return resolvedFilename;
    }

    private void writeBytes(File file, byte[] bytes) throws Exception {
        File parentFile = file.getParentFile();
        if (parentFile != null && !parentFile.exists() && !parentFile.mkdirs()) {
            throw new IllegalStateException("Failed to create output directory.");
        }

        try (FileOutputStream output = new FileOutputStream(file)) {
            output.write(bytes);
        }
    }

    private void writeBytesAtomically(File file, byte[] bytes) throws Exception {
        File parentFile = file.getParentFile();
        if (parentFile != null && !parentFile.exists() && !parentFile.mkdirs()) {
            throw new IllegalStateException("Failed to create output directory.");
        }
        if (parentFile == null) {
            throw new IllegalStateException("Output directory is required.");
        }

        File temporaryFile = File.createTempFile(
            ".routevn-atomic-write-",
            ".tmp",
            parentFile
        );
        try {
            try (FileOutputStream output = new FileOutputStream(temporaryFile)) {
                output.write(bytes);
                output.flush();
                output.getFD().sync();
            }
            Os.rename(temporaryFile.getAbsolutePath(), file.getAbsolutePath());
        } finally {
            deleteTemporaryFile(temporaryFile);
        }
    }

    private long writeStream(File file, InputStream input) throws Exception {
        File parentFile = file.getParentFile();
        if (parentFile != null && !parentFile.exists() && !parentFile.mkdirs()) {
            throw new IllegalStateException("Failed to create output directory.");
        }

        try (FileOutputStream output = new FileOutputStream(file)) {
            return writeOutputStream(output, input);
        }
    }

    private long writeOutputStream(OutputStream output, InputStream input)
        throws Exception {
        long totalBytes = 0;
        byte[] buffer = new byte[8192];
        int read;
        while ((read = input.read(buffer)) != -1) {
            output.write(buffer, 0, read);
            totalBytes += read;
        }
        return totalBytes;
    }

    private byte[] readBytes(File file) throws Exception {
        try (
            FileInputStream input = new FileInputStream(file);
            ByteArrayOutputStream output = new ByteArrayOutputStream()
        ) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = input.read(buffer)) != -1) {
                output.write(buffer, 0, read);
            }
            return output.toByteArray();
        }
    }

    private byte[] readFileHeader(File file, int maxBytes) {
        if (file == null || !file.isFile() || maxBytes <= 0) {
            return new byte[0];
        }

        byte[] header = new byte[maxBytes];
        try (FileInputStream input = new FileInputStream(file)) {
            int read = input.read(header);
            if (read <= 0) {
                return new byte[0];
            }

            if (read == maxBytes) {
                return header;
            }

            byte[] trimmedHeader = new byte[read];
            System.arraycopy(header, 0, trimmedHeader, 0, read);
            return trimmedHeader;
        } catch (Exception error) {
            return new byte[0];
        }
    }
}
