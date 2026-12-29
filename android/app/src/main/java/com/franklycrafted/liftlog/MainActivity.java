package com.franklycrafted.liftlog;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

public class MainActivity extends BridgeActivity {

    private static final String LIVE_HOST = "franklycraftedstudio.github.io";
    private static final String LIVE_PREFIX = "/liftlog";
    private boolean retriedOffline = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(LiftLogNativePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        applyWebViewCacheMode();
        installOfflineFallbackClient();

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                Bridge b = getBridge();
                WebView webView = b != null ? b.getWebView() : null;
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    moveTaskToBack(true);
                }
            }
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        retriedOffline = false;
        applyWebViewCacheMode();
    }

    private void applyWebViewCacheMode() {
        Bridge b = getBridge();
        WebView webView = b != null ? b.getWebView() : null;
        if (webView == null) {
            return;
        }
        int cacheMode = isNetworkAvailable()
            ? WebSettings.LOAD_DEFAULT
            : WebSettings.LOAD_CACHE_ELSE_NETWORK;
        webView.getSettings().setCacheMode(cacheMode);
    }

    private void installOfflineFallbackClient() {
        final Bridge b = getBridge();
        if (b == null) {
            return;
        }
        b.setWebViewClient(new BridgeWebViewClient(b) {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                WebResourceResponse fallback = tryOfflineBundledAsset(request);
                if (fallback != null) {
                    return fallback;
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (
                    request != null &&
                    request.isForMainFrame() &&
                    !isNetworkAvailable() &&
                    !retriedOffline
                ) {
                    retriedOffline = true;
                    view.getSettings().setCacheMode(WebSettings.LOAD_CACHE_ELSE_NETWORK);
                    String appUrl = b.getAppUrl();
                    if (appUrl != null) {
                        view.post(() -> view.loadUrl(appUrl));
                        return;
                    }
                }
                super.onReceivedError(view, request, error);
            }
        });
    }

    private WebResourceResponse tryOfflineBundledAsset(WebResourceRequest request) {
        if (request == null || isNetworkAvailable()) {
            return null;
        }
        Uri uri = request.getUrl();
        if (uri == null) {
            return null;
        }
        String scheme = uri.getScheme();
        String host = uri.getHost();
        String path = uri.getPath();
        if (
            !"https".equalsIgnoreCase(scheme) ||
            !LIVE_HOST.equalsIgnoreCase(host) ||
            path == null ||
            (!path.equals(LIVE_PREFIX) && !path.startsWith(LIVE_PREFIX + "/"))
        ) {
            return null;
        }

        String relPath = path.length() > LIVE_PREFIX.length()
            ? path.substring(LIVE_PREFIX.length())
            : "";
        if (relPath.startsWith("/")) {
            relPath = relPath.substring(1);
        }
        if (relPath.isEmpty()) {
            relPath = "index.html";
        }
        if (relPath.contains("..")) {
            return null;
        }

        try {
            InputStream stream = getAssets().open("public/" + relPath);
            String mimeType = guessMimeType(relPath);
            String encoding = mimeType.startsWith("text/") ||
                mimeType.equals("application/javascript") ||
                mimeType.equals("application/json") ||
                mimeType.equals("application/manifest+json") ||
                mimeType.equals("image/svg+xml")
                ? "UTF-8"
                : null;
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            return new WebResourceResponse(mimeType, encoding, 200, "OK", headers, stream);
        } catch (IOException ignored) {
            return null;
        }
    }

    private static String guessMimeType(String path) {
        String lower = path.toLowerCase(Locale.US);
        if (lower.endsWith(".html")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".webmanifest")) return "application/manifest+json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".ico")) return "image/x-icon";
        if (lower.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }

    private boolean isNetworkAvailable() {
        ConnectivityManager cm =
            (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) {
            return false;
        }
        Network active = cm.getActiveNetwork();
        if (active == null) {
            return false;
        }
        NetworkCapabilities caps = cm.getNetworkCapabilities(active);
        return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
    }
}
