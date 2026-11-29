package io.github.equinoxnostr;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.SecureRandom;
import java.util.HashMap;
import java.util.Map;

public class MainActivity extends Activity {
    /**
     * Origem virtual da interface: nada daqui vai à rede. O domínio é o ID do app, que o
     * YouTube exige como Referer em players dentro de WebView.
     */
    private static final String HOST = "io.github.equinoxnostr";
    private static final String START = "https://" + HOST + "/index.html";

    private static final Map<String, String> ASSETS = new HashMap<String, String>();

    static {
        ASSETS.put("/index.html", "text/html");
        ASSETS.put("/app.js", "text/javascript");
        ASSETS.put("/app.css", "text/css");
        ASSETS.put("/logo.svg", "image/svg+xml");
    }

    private FrameLayout root;
    private WebView web;
    private NativeBridge bridge;
    private String token;
    private View fullscreenView;
    private WebChromeClient.CustomViewCallback fullscreenCallback;
    private static final int FILE_REQUEST = 5502;
    private ValueCallback<Uri[]> fileCallback;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        byte[] random = new byte[32];
        new SecureRandom().nextBytes(random);
        token = Base64.encodeToString(random, Base64.NO_WRAP | Base64.URL_SAFE);

        root = new FrameLayout(this);
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(11, 12, 22));
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        settings.setSaveFormData(false);

        bridge = new NativeBridge(this, token);
        web.addJavascriptInterface(bridge, "EquinoxNative");
        web.setWebViewClient(new AppClient());
        web.setWebChromeClient(new ChromeClient());
        web.loadUrl(START);
    }

    void runScript(final String script) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (web != null) {
                    web.evaluateJavascript(script, null);
                }
            }
        });
    }

    private final class AppClient extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (!HOST.equals(url.getHost())) {
                return null;
            }
            String path = url.getPath();
            String type = ASSETS.get(path);
            boolean isPage = "/index.html".equals(path);
            // A página leva o token, então um iframe nunca pode carregá-la.
            if (type == null || !"GET".equals(request.getMethod()) || (isPage && !request.isForMainFrame())) {
                return empty(403, "Forbidden");
            }
            try {
                InputStream stream = getAssets().open(path.substring(1));
                if (isPage) {
                    String html = readText(stream).replace("__EQUINOX_TOKEN__", token);
                    stream = new ByteArrayInputStream(html.getBytes("UTF-8"));
                }
                Map<String, String> headers = new HashMap<String, String>();
                headers.put("Cache-Control", "no-store");
                headers.put("X-Content-Type-Options", "nosniff");
                if (isPage) {
                    headers.put("Content-Security-Policy", "frame-ancestors 'none'");
                }
                return new WebResourceResponse(type, "UTF-8", 200, "OK", headers, stream);
            } catch (IOException error) {
                return empty(404, "Not Found");
            }
        }

        // Assinatura da API 24. Compila com o android.jar 23, por isso não leva @Override.
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (request.isForMainFrame()) {
                // A janela principal nunca sai da interface do app.
                return !START.equals(request.getUrl().toString());
            }
            return !"https".equals(request.getUrl().getScheme());
        }
    }

    private static WebResourceResponse empty(int status, String reason) {
        return new WebResourceResponse("text/plain", "UTF-8", status, reason,
                new HashMap<String, String>(), new ByteArrayInputStream(new byte[0]));
    }

    private static String readText(InputStream stream) throws IOException {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            int count;
            while ((count = stream.read(buffer)) != -1) {
                out.write(buffer, 0, count);
            }
            return out.toString("UTF-8");
        } finally {
            stream.close();
        }
    }

    private final class ChromeClient extends WebChromeClient {
        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            if (fullscreenView != null) {
                callback.onCustomViewHidden();
                return;
            }
            fullscreenView = view;
            fullscreenCallback = callback;
            view.setBackgroundColor(Color.BLACK);
            root.addView(view, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            web.setVisibility(View.GONE);
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        }

        @Override
        public void onHideCustomView() {
            leaveFullscreen();
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            deliverFile(null);
            if (!bridge.consumeFilePicker()) {
                callback.onReceiveValue(null);
                return true;
            }
            String type = "video/*";
            for (String accept : params.getAcceptTypes()) {
                if (accept.startsWith("image/")) {
                    type = "image/*";
                }
            }
            Intent intent = new Intent(Intent.ACTION_GET_CONTENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(type);
            fileCallback = callback;
            try {
                startActivityForResult(intent, FILE_REQUEST);
            } catch (ActivityNotFoundException error) {
                deliverFile(null);
            }
            return true;
        }

        @Override
        public void onPermissionRequest(PermissionRequest request) {
            // Câmera, microfone e afins nunca são concedidos. Só mídia protegida (DRM do player).
            for (String resource : request.getResources()) {
                if (PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID.equals(resource)) {
                    request.grant(new String[] {resource});
                    return;
                }
            }
            request.deny();
        }
    }

    private void deliverFile(Uri[] files) {
        if (fileCallback != null) {
            fileCallback.onReceiveValue(files);
            fileCallback = null;
        }
    }

    private void leaveFullscreen() {
        if (fullscreenView == null) {
            return;
        }
        root.removeView(fullscreenView);
        fullscreenView = null;
        web.setVisibility(View.VISIBLE);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        fullscreenCallback.onCustomViewHidden();
        fullscreenCallback = null;
    }

    @Override
    public void onBackPressed() {
        if (fullscreenView != null) {
            leaveFullscreen();
            return;
        }
        web.evaluateJavascript("Boolean(window.__equinoxBack && window.__equinoxBack())",
                new ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String handled) {
                        if (!"true".equals(handled)) {
                            finish();
                        }
                    }
                });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == NativeBridge.SIGNER_REQUEST) {
            bridge.onSignerResult(resultCode, data);
        } else if (requestCode == FILE_REQUEST) {
            Uri file = resultCode == RESULT_OK && data != null ? data.getData() : null;
            // Só "content:" de outro app: um seletor mal-intencionado não aponta para arquivos do Equinox.
            boolean safe = file != null && "content".equals(file.getScheme())
                    && file.getAuthority() != null && !file.getAuthority().startsWith(getPackageName());
            deliverFile(safe ? new Uri[] {file} : null);
        }
    }

    @Override
    protected void onPause() {
        // Sem reprodução em segundo plano.
        web.evaluateJavascript("window.__equinoxPause && window.__equinoxPause()", null);
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        leaveFullscreen();
        root.removeView(web);
        web.destroy();
        web = null;
        super.onDestroy();
    }
}
