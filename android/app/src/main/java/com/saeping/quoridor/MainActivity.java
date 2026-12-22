package com.saeping.quoridor;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.webkit.WebViewAssetLoader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;

public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String HOME = "https://" + HOST + "/assets/index.html";
    private WebView webView;

    private static boolean local(Uri uri) {
        return "https".equals(uri.getScheme()) && HOST.equals(uri.getHost())
                && (uri.getPort() == -1 || uri.getPort() == 443)
                && uri.getPath() != null && uri.getPath().startsWith("/assets/");
    }

    private WebResourceResponse asset(String path) {
        String mime;
        if ("index.html".equals(path)) mime = "text/html";
        else if ("style.css".equals(path)) mime = "text/css";
        else if ("js/main.js".equals(path) || "js/worker.js".equals(path)) mime = "application/javascript";
        else return null;
        try {
            return new WebResourceResponse(mime, "UTF-8", getAssets().open(path));
        } catch (IOException e) {
            return null;
        }
    }

    private WebResourceResponse unavailable() {
        return new WebResourceResponse("text/plain", "UTF-8", 404,
                "Not Found", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        webView = new WebView(this);
        webView.setBackgroundColor(Color.rgb(18, 21, 26));
        setContentView(webView);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setTextZoom(100);
        WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", this::asset)
                .build();
        webView.addJavascriptInterface(new ClipboardBridge(), "AndroidClipboard");
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!local(uri)) return unavailable();
                WebResourceResponse response = loader.shouldInterceptRequest(uri);
                return response != null ? response : unavailable();
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !HOME.equals(request.getUrl().toString());
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (!HOME.equals(url)) return;
                // Android-only clipboard fallback; keep the browser source unchanged.
                view.evaluateJavascript("(function(){var b=document.getElementById('btn-export-pgn');"
                    + "if(b)b.onclick=function(){var s=moveHistory.map(moveToNotation).join(' ');"
                    + "if(!s){alert('복사할 기보가 없습니다.');return;}"
                    + "AndroidClipboard.copy(s);alert('기보가 클립보드에 복사되었습니다.');};})()", null);
            }
        });
        webView.loadUrl(HOME);
    }

    public final class ClipboardBridge {
        @JavascriptInterface public void copy(String text) {
            if (text == null) return;
            runOnUiThread(() -> {
                ClipboardManager manager = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (manager != null) manager.setPrimaryClip(ClipData.newPlainText("Quoridor", text));
            });
        }
    }

    @Override protected void onDestroy() {
        if (webView != null) {
            webView.removeJavascriptInterface("AndroidClipboard");
            webView.stopLoading();
            setContentView(new android.widget.FrameLayout(this));
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
