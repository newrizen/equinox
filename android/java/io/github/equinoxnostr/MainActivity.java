package io.github.equinoxnostr;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.util.Rational;
import android.app.PendingIntent;
import android.app.PictureInPictureParams;
import android.app.RemoteAction;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.IntentFilter;
import android.graphics.drawable.Icon;
import java.util.ArrayList;
import java.util.Locale;
import android.view.View;
import android.view.WindowManager;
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
        ASSETS.put("/logo.png", "image/png");
    }

    private FrameLayout root;
    private WebView web;
    private NativeBridge bridge;
    private String token;
    private View fullscreenView;
    private WebChromeClient.CustomViewCallback fullscreenCallback;
    /** O que a interface está tocando: "none", "video" (arquivo tocando) ou "embed" (player de terceiros). */
    private volatile String playback = "none";
    private boolean playbackAwake;
    private boolean uploadAwake;
    private boolean receiverAwake;
    /** Há uma transmissão para a TV em andamento: a interface não pode ser pausada ao sair do app. */
    private volatile boolean castKeep;
    private boolean askedNotifications;

    /** Transmissão em andamento: notificação, serviço em primeiro plano e a página sem pausa em segundo plano. */
    void setCastKeep(boolean on, String tv, String video, boolean playing) {
        castKeep = on;
        if (on) {
            CastKeepAlive.show(this, tv, video, playing);
            if (!askedNotifications && Build.VERSION.SDK_INT >= 33) {
                askedNotifications = true;
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            if (checkSelfPermission("android.permission.POST_NOTIFICATIONS") != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                                requestPermissions(new String[] {"android.permission.POST_NOTIFICATIONS"}, 77);
                            }
                        } catch (RuntimeException ignored) {
                            // Sem permissão a transmissão segue; só a notificação não aparece.
                        }
                    }
                });
            }
        } else {
            CastKeepAlive.hide(this);
        }
    }

    /** Mantém a tela acesa enquanto um vídeo toca ou um envio está em andamento. */
    void setUploadAwake(boolean on) {
        uploadAwake = on;
        updateScreenAwake();
    }

    /** Modo receptor de TV: a tela fica acesa e o vídeo toca sozinho, sem toque na tela. */
    void setReceiver(final boolean on) {
        receiverAwake = on;
        updateScreenAwake();
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                web.getSettings().setMediaPlaybackRequiresUserGesture(!on);
            }
        });
    }

    private void updateScreenAwake() {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (playbackAwake || uploadAwake || receiverAwake) {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            }
        });
    }
    /** Verdadeiro entre o pedido de miniatura do sistema e a volta ao app. */
    private boolean pipActive;
    private static final String PIP_TOGGLE = "io.github.equinoxnostr.PIP_TOGGLE";
    private BroadcastReceiver pipReceiver;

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
        registerPipReceiver();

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
        } else if (requestCode == MediaUploads.FILE_REQUEST) {
            bridge.media.onPicked(resultCode, data);
        }
    }

    /** A interface avisa o que está tocando; só assim dá para decidir sair em miniatura. */
    void setPlayback(String mode) {
        playback = "video".equals(mode) || "video-paused".equals(mode) || "embed".equals(mode) ? mode : "none";
        // Vídeo tocando (ou um player incorporado, que não dá para saber se toca) mantém a tela acesa: o tempo
        // de "luz de fundo" do aparelho, de no máximo 30 min em muitos modelos, não apaga mais o vídeo.
        playbackAwake = "video".equals(playback) || "embed".equals(playback);
        updateScreenAwake();
        if (pipActive && Build.VERSION.SDK_INT >= 26) {
            // Troca o ícone do botão central (tocar/pausar) quando o estado muda.
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        setPictureInPictureParams(pipParams());
                    } catch (RuntimeException ignored) {
                        // A janela pode já ter fechado.
                    }
                }
            });
        }
    }

    /**
     * Parâmetros da janela flutuante. Só arquivos de vídeo têm o botão central de tocar/pausar:
     * um player de terceiros (iframe) não pode ser controlado de fora.
     */
    private PictureInPictureParams pipParams() {
        PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder().setAspectRatio(new Rational(16, 9));
        ArrayList<RemoteAction> actions = new ArrayList<RemoteAction>();
        boolean file = "video".equals(playback) || "video-paused".equals(playback);
        if (file) {
            boolean playing = "video".equals(playback);
            boolean pt = "pt".equals(Locale.getDefault().getLanguage());
            String title = playing ? (pt ? "Pausar" : "Pause") : (pt ? "Tocar" : "Play");
            int drawable = getResources().getIdentifier(playing ? "ic_pip_pause" : "ic_pip_play", "drawable", getPackageName());
            Intent intent = new Intent(PIP_TOGGLE).setPackage(getPackageName());
            PendingIntent pending = PendingIntent.getBroadcast(this, 0, intent,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            actions.add(new RemoteAction(Icon.createWithResource(this, drawable), title, title, pending));
        }
        return builder.setActions(actions).build();
    }

    boolean isPipActive() {
        return pipActive;
    }

    /** Iniciar outra tela do app (signer, seletor de arquivo, navegador) não é "sair" do app. */
    @Override
    public void startActivityForResult(Intent intent, int requestCode, Bundle options) {
        intent.addFlags(Intent.FLAG_ACTIVITY_NO_USER_ACTION);
        super.startActivityForResult(intent, requestCode, options);
    }

    /** Quem aperta Home ou troca de app com um vídeo tocando o vê numa janela flutuante. */
    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (fullscreenView != null || Build.VERSION.SDK_INT < 24 || "none".equals(playback)) {
            return;
        }
        // Players incorporados não dizem se tocam; o áudio ativo do aparelho é o sinal.
        if ("embed".equals(playback)) {
            AudioManager audio = (AudioManager) getSystemService(AUDIO_SERVICE);
            if (audio == null || !audio.isMusicActive()) {
                return;
            }
        }
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                pipActive = enterPictureInPictureMode(pipParams());
            } else {
                enterPictureInPictureMode();
                pipActive = true;
            }
        } catch (RuntimeException error) {
            // Aparelho ou usuário sem suporte a miniatura (IllegalStateException).
            pipActive = false;
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean inPip, Configuration config) {
        super.onPictureInPictureModeChanged(inPip, config);
        pipActive = inPip;
        runScript("window.__equinoxPip && window.__equinoxPip(" + inPip + ")");
        // Ao sair da miniatura o WebView pode ficar com a página ampliada ("zoom in") e sem como desfazer.
        // O tamanho da janela se acerta aos poucos, então confere algumas vezes.
        if (web != null) {
            for (int delay : new int[] {0, 250, 700, 1500}) {
                web.postDelayed(new Runnable() {
                    @Override
                    public void run() {
                        resetZoom();
                    }
                }, delay);
            }
        }
    }

    /** Devolve a página à escala normal (1 pixel CSS = 1 dp), se alguma mudança de janela a tiver ampliado ou reduzido. */
    @SuppressWarnings("deprecation")
    private void resetZoom() {
        try {
            float want = getResources().getDisplayMetrics().density;
            float now = web.getScale();
            if (now > 0 && Math.abs(now - want) / want > 0.02f) {
                web.zoomBy(Math.max(0.01f, Math.min(100f, want / now)));
            }
        } catch (RuntimeException ignored) {
            // WebView ainda sem página, ou zoom indisponível: não há o que desfazer.
        }
    }

    @Override
    protected void onPause() {
        // Em miniatura o vídeo segue; fora dela não há reprodução em segundo plano.
        if (!pipActive && !castKeep) {
            web.evaluateJavascript("window.__equinoxPause && window.__equinoxPause()", null);
            web.onPause();
        }
        super.onPause();
    }

    @Override
    protected void onStop() {
        // Fechar a miniatura chama onStop com ela ainda ativa: o vídeo deve parar.
        if (pipActive && isInPictureInPictureMode()) {
            web.evaluateJavascript("window.__equinoxPause && window.__equinoxPause()", null);
            web.onPause();
            pipActive = false;
        }
        super.onStop();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        resetZoom();
    }

    /** Recebe o toque no botão central da janela flutuante. */
    private void registerPipReceiver() {
        if (pipReceiver != null) {
            return;
        }
        pipReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                String action = intent == null ? null : intent.getAction();
                if (PIP_TOGGLE.equals(action)) {
                    runScript("window.__equinoxPipToggle && window.__equinoxPipToggle()");
                } else if (CastKeepAlive.ACTION_TOGGLE.equals(action)) {
                    runScript("window.__equinoxCastToggle && window.__equinoxCastToggle()");
                } else if (CastKeepAlive.ACTION_STOP.equals(action)) {
                    runScript("window.__equinoxCastStop && window.__equinoxCastStop()");
                }
            }
        };
        IntentFilter filter = new IntentFilter(PIP_TOGGLE);
        filter.addAction(CastKeepAlive.ACTION_TOGGLE);
        filter.addAction(CastKeepAlive.ACTION_STOP);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(pipReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(pipReceiver, filter);
        }
    }

    @Override
    protected void onDestroy() {
        if (pipReceiver != null) {
            unregisterReceiver(pipReceiver);
            pipReceiver = null;
        }
        castKeep = false;
        CastKeepAlive.hide(this);
        bridge.cast.closeAll();
        leaveFullscreen();
        root.removeView(web);
        web.destroy();
        web = null;
        super.onDestroy();
    }
}
