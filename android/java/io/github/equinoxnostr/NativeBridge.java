package io.github.equinoxnostr;

import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.database.Cursor;
import android.app.UiModeManager;
import android.content.res.Configuration;
import android.media.AudioManager;
import android.net.Uri;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.security.MessageDigest;
import java.util.regex.Pattern;

/**
 * Ponte entre a interface e o Android.
 *
 * addJavascriptInterface expõe estes métodos a TODOS os frames, inclusive os players
 * de terceiros. Por isso cada método exige o token que só a página principal recebe.
 */
final class NativeBridge {
    static final int SIGNER_REQUEST = 5501;
    private static final Pattern HEX_KEY = Pattern.compile("[0-9a-f]{64}");
    private static final Pattern PACKAGE = Pattern.compile("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_]+)+");
    private static final String AMBER = "com.greenart7c3.nostrsigner";
    // Endereço Lightning (LUD-16) ou LNURL (LUD-06). Nada além disso vira um link "lightning:".
    private static final Pattern LIGHTNING = Pattern.compile(
            "(?i)(lnurl1[0-9a-z]{20,2000}|ln(bc|tb|bcrt)[0-9a-z]{40,4000}|[a-z0-9._+-]{1,64}@([a-z0-9-]+\\.)+[a-z]{2,63})");

    private final MainActivity activity;
    private final byte[] token;
    private final SecureStore store;
    private volatile String pendingId;
    final MediaUploads media;
    final CastService cast;

    NativeBridge(MainActivity activity, String token) {
        this.activity = activity;
        this.token = token.getBytes();
        this.store = new SecureStore(activity);
        this.media = new MediaUploads(activity);
        this.cast = new CastService(activity);
    }

    private boolean allowed(String candidate) {
        return candidate != null && MessageDigest.isEqual(token, candidate.getBytes());
    }

    @JavascriptInterface
    public String loadSession(String auth) {
        return allowed(auth) ? store.load() : null;
    }

    @JavascriptInterface
    public boolean saveSession(String auth, String value) {
        return allowed(auth) && store.save(value);
    }

    @JavascriptInterface
    public void clearSession(String auth) {
        if (allowed(auth)) {
            store.clear();
        }
    }

    // ---------- Envio de arquivos ----------

    /** Abre o seletor do Android. Players incorporados não têm o token. */
    @JavascriptInterface
    public void mediaPick(String auth, String id, String kind) {
        if (allowed(auth)) {
            media.pick(id, kind);
        }
    }

    /** Consulta LNURL (GET https) feita pelo Android; contorna o CORS do WebView. */
    @JavascriptInterface
    public void lnurlGet(String auth, String id, String url) {
        if (allowed(auth)) {
            media.lnurlGet(id, url);
        }
    }

    @JavascriptInterface
    public void mediaPrepare(String auth, String id, String file, boolean cleanImage) {
        if (allowed(auth)) {
            media.prepare(id, file, cleanImage);
        }
    }

    @JavascriptInterface
    public void mediaRequest(String auth, String id, String spec) {
        if (allowed(auth)) {
            media.request(id, spec);
        }
    }

    @JavascriptInterface
    public void mediaCancel(String auth, String id) {
        if (allowed(auth)) {
            media.cancel(id);
        }
    }

    @JavascriptInterface
    public void mediaRelease(String auth, String file) {
        if (allowed(auth)) {
            media.release(file);
        }
    }

    // ---------- Transmissão para a TV ----------

    @JavascriptInterface
    public void castScan(String auth, String id) {
        if (allowed(auth)) {
            cast.scan(id);
        }
    }

    @JavascriptInterface
    public void castStopScan(String auth) {
        if (allowed(auth)) {
            cast.stopScan();
        }
    }

    @JavascriptInterface
    public void castOpen(String auth, String id, String host, int port) {
        if (allowed(auth)) {
            cast.open(id, host, port);
        }
    }

    @JavascriptInterface
    public void castSend(String auth, String id, String source, String destination, String namespace, String payload) {
        if (allowed(auth) && payload != null && payload.length() <= 65536) {
            cast.send(id, source, destination, namespace, payload);
        }
    }

    @JavascriptInterface
    public void castClose(String auth, String id) {
        if (allowed(auth)) {
            cast.close(id);
        }
    }

    /** Prepara a entrega do vídeo à TV em `host`; responde "served" (endereço a abrir) ou "failed" (motivo). */
    @JavascriptInterface
    public void castServe(String auth, String id, String url, String mime, String host) {
        if (allowed(auth) && url != null && url.length() <= 4096 && mime != null && mime.matches("[A-Za-z]+/[A-Za-z0-9.+-]{1,100}")) {
            cast.serve(id, url, mime, host);
        }
    }

    @JavascriptInterface
    public void castUnserve(String auth) {
        if (allowed(auth)) {
            cast.unserve();
        }
    }

    @JavascriptInterface
    public void castDlna(String auth, String id, String control, String action, String uri, String mime,
            String title, double seconds) {
        if (allowed(auth)) {
            cast.dlna(id, control, action, uri, mime, title, seconds);
        }
    }

    /** Texto de uma página do Rumble (para achar o player incorporado); a resposta volta em window.__equinoxText. */
    @JavascriptInterface
    public void fetchText(String auth, final String id, final String address) {
        fetchPage(auth, id, address, null);
    }

    /** O mesmo, por POST com corpo JSON (a lista de uma playlist do YouTube). */
    @JavascriptInterface
    public void fetchPost(String auth, final String id, final String address, final String body) {
        fetchPage(auth, id, address, body);
    }

    private void fetchPage(String auth, final String id, final String address, final String body) {
        if (!allowed(auth)) {
            return;
        }
        new Thread(new Runnable() {
            @Override
            public void run() {
                JSONObject out = new JSONObject();
                try {
                    out.put("id", id);
                    try {
                        out.put("text", body == null ? PageFetch.get(address) : PageFetch.post(address, body)).put("ok", true);
                    } catch (IOException | RuntimeException error) {
                        out.put("ok", false);
                    }
                } catch (JSONException ignored) {
                    return;
                }
                activity.runScript("window.__equinoxText && window.__equinoxText(" + out + ")");
            }
        }, "equinox-fetch").start();
    }

    /** Transmissão em andamento: notificação e serviço em primeiro plano (on=false desliga). */
    @JavascriptInterface
    public void castKeep(String auth, boolean on, String tv, String title, boolean playing) {
        if (allowed(auth)) {
            activity.setCastKeep(on, tv, title, playing);
        }
    }

    /** "none", "video" ou "embed": o que está tocando, para a saída em miniatura. */
    @JavascriptInterface
    public void setPlayback(String auth, String mode) {
        if (allowed(auth)) {
            activity.setPlayback(mode);
        }
    }

    /** O aparelho é uma TV (ou caixa que se anuncia como TV)? Então o app abre como receptor. */
    @JavascriptInterface
    public boolean isTelevision(String auth) {
        if (!allowed(auth)) {
            return false;
        }
        UiModeManager ui = (UiModeManager) activity.getSystemService(Context.UI_MODE_SERVICE);
        return ui != null && ui.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION;
    }

    /** Receptor de TV ligado: tela acesa e vídeo que começa sozinho. */
    @JavascriptInterface
    public void setReceiver(String auth, boolean on) {
        if (allowed(auth)) {
            activity.setReceiver(on);
        }
    }

    /** Há áudio tocando no aparelho? Os players de terceiros (iframe) não informam se estão em execução. */
    @JavascriptInterface
    public boolean audioActive(String auth) {
        if (!allowed(auth)) {
            return false;
        }
        AudioManager audio = (AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
        return audio != null && audio.isMusicActive();
    }

    @JavascriptInterface
    public void setSecureScreen(String auth, final boolean on) {
        if (!allowed(auth)) {
            return;
        }
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (on) {
                    activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                } else {
                    activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                }
            }
        });
    }

    @JavascriptInterface
    public void openExternal(String auth, final String url) {
        if (!allowed(auth) || url == null || !url.startsWith("https://")) {
            return;
        }
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))
                            .addCategory(Intent.CATEGORY_BROWSABLE));
                } catch (ActivityNotFoundException ignored) {
                    // Aparelho sem navegador.
                }
            }
        });
    }

    /** Abre uma carteira Lightning. Quem paga e confirma é sempre a carteira. */
    @JavascriptInterface
    public boolean openLightning(String auth, String target) {
        if (!allowed(auth) || target == null || !LIGHTNING.matcher(target).matches()) {
            return false;
        }
        try {
            activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("lightning:" + target))
                    .addCategory(Intent.CATEGORY_BROWSABLE));
            return true;
        } catch (RuntimeException error) {
            // ActivityNotFoundException: nenhuma carteira instalada.
            return false;
        }
    }

    /** Abre a tela inicial do signer (de preferência o Amber), onde se cria a conta. */
    @JavascriptInterface
    public boolean openSigner(String auth) {
        if (!allowed(auth)) {
            return false;
        }
        PackageManager packages = activity.getPackageManager();
        Intent launch = packages.getLaunchIntentForPackage(AMBER);
        if (launch == null) {
            Intent probe = new Intent(Intent.ACTION_VIEW, Uri.parse("nostrsigner:"));
            for (ResolveInfo info : packages.queryIntentActivities(probe, 0)) {
                launch = packages.getLaunchIntentForPackage(info.activityInfo.packageName);
                if (launch != null) {
                    break;
                }
            }
        }
        if (launch == null) {
            return false;
        }
        try {
            activity.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return true;
        } catch (RuntimeException error) {
            return false;
        }
    }

    /** Copia texto para a área de transferência. Não há método para ler dela. */
    @JavascriptInterface
    public boolean copyText(String auth, String text) {
        if (!allowed(auth) || text == null || text.length() > 8192) {
            return false;
        }
        try {
            ClipboardManager clipboard = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
            clipboard.setPrimaryClip(ClipData.newPlainText("Equinox", text));
            return true;
        } catch (RuntimeException error) {
            return false;
        }
    }

    // ---------- NIP-55 ----------

    @JavascriptInterface
    public boolean signerAvailable(String auth) {
        if (!allowed(auth)) {
            return false;
        }
        Intent probe = new Intent(Intent.ACTION_VIEW, Uri.parse("nostrsigner:"));
        return !activity.getPackageManager().queryIntentActivities(probe, 0).isEmpty();
    }

    @JavascriptInterface
    public void signerGetPublicKey(String auth, String id) {
        if (!allowed(auth)) {
            return;
        }
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("nostrsigner:"));
        intent.putExtra("type", "get_public_key");
        intent.putExtra("id", id);
        try {
            // Permissões pedidas: apenas os tipos de evento que o Equinox assina.
            JSONArray permissions = new JSONArray();
            for (int kind : new int[] {34235, 5, 30003, 1984, 7, 1111}) {
                permissions.put(new JSONObject().put("type", "sign_event").put("kind", kind));
            }
            // Cifrar e decifrar a lista privada com a própria chave (Minha lista).
            permissions.put(new JSONObject().put("type", "nip44_encrypt"));
            permissions.put(new JSONObject().put("type", "nip44_decrypt"));
            intent.putExtra("permissions", permissions.toString());
        } catch (JSONException ignored) {
            // Sem permissões pré-aprovadas o signer apenas pergunta a cada vez.
        }
        launch(intent, id);
    }

    @JavascriptInterface
    public void signerSignEvent(String auth, String id, String eventJson, String pubkey, String signerPackage) {
        if (!allowed(auth)) {
            return;
        }
        if (signerPackage == null || !PACKAGE.matcher(signerPackage).matches()) {
            fail(id, "Invalid signer package. Sign in again.");
            return;
        }
        if (signInBackground(id, eventJson, pubkey, signerPackage)) {
            return;
        }
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("nostrsigner:" + eventJson));
        intent.setPackage(signerPackage);
        intent.putExtra("type", "sign_event");
        intent.putExtra("id", id);
        intent.putExtra("current_user", pubkey);
        launch(intent, id);
    }

    /**
     * NIP-55 nip44_encrypt / nip44_decrypt, usados nas listas privadas. `peer` e `current` são chaves
     * públicas em hexadecimal (aqui, as duas são a conta).
     */
    @JavascriptInterface
    public void signerCrypt(String auth, String id, String type, String text, String peer, String current, String signerPackage) {
        if (!allowed(auth)) {
            return;
        }
        if (signerPackage == null || !PACKAGE.matcher(signerPackage).matches()) {
            fail(id, "Invalid signer package. Sign in again.");
            return;
        }
        boolean encrypt = "nip44_encrypt".equals(type);
        if ((!encrypt && !"nip44_decrypt".equals(type)) || text == null || text.length() > 400000
                || peer == null || !HEX_KEY.matcher(peer).matches() || current == null || !HEX_KEY.matcher(current).matches()) {
            fail(id, "Invalid request.");
            return;
        }
        if (cryptInBackground(id, encrypt, text, peer, current, signerPackage)) {
            return;
        }
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("nostrsigner:" + text));
        intent.setPackage(signerPackage);
        intent.putExtra("type", type);
        intent.putExtra("id", id);
        intent.putExtra("current_user", current);
        intent.putExtra("pubKey", peer);
        launch(intent, id);
    }

    /** Sem abrir a tela do signer, quando o usuário já autorizou. Retorna true se resolveu o pedido. */
    private boolean cryptInBackground(String id, boolean encrypt, String text, String peer, String current, String signerPackage) {
        Cursor cursor = null;
        try {
            cursor = activity.getContentResolver().query(
                    Uri.parse("content://" + signerPackage + (encrypt ? ".NIP44_ENCRYPT" : ".NIP44_DECRYPT")),
                    new String[] {text, peer, current}, null, null, null);
            if (cursor == null) {
                return false;
            }
            if (cursor.getColumnIndex("rejected") > -1) {
                fail(id, "The signer is set to reject this request.");
                return true;
            }
            int column = cursor.getColumnIndex("result");
            if (column < 0 || !cursor.moveToFirst()) {
                return false;
            }
            String result = cursor.getString(column);
            if (result == null || result.isEmpty()) {
                return false;
            }
            deliver(new JSONObject().put("id", id).put("result", result));
            return true;
        } catch (Exception error) {
            return false;
        } finally {
            if (cursor != null) {
                cursor.close();
            }
        }
    }

    /** Usa o ContentResolver quando o usuário já autorizou. Retorna true se resolveu o pedido. */
    private boolean signInBackground(String id, String eventJson, String pubkey, String signerPackage) {
        Cursor cursor = null;
        try {
            cursor = activity.getContentResolver().query(
                    Uri.parse("content://" + signerPackage + ".SIGN_EVENT"),
                    new String[] {eventJson, "", pubkey}, null, null, null);
            if (cursor == null) {
                return false;
            }
            if (cursor.getColumnIndex("rejected") > -1) {
                fail(id, "The signer is set to reject this request.");
                return true;
            }
            int column = cursor.getColumnIndex("event");
            if (column < 0 || !cursor.moveToFirst()) {
                return false;
            }
            String event = cursor.getString(column);
            if (event == null || event.isEmpty()) {
                return false;
            }
            deliver(new JSONObject().put("id", id).put("event", event));
            return true;
        } catch (Exception error) {
            return false;
        } finally {
            if (cursor != null) {
                cursor.close();
            }
        }
    }

    private void launch(final Intent intent, final String id) {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                pendingId = id;
                try {
                    activity.startActivityForResult(intent, SIGNER_REQUEST);
                } catch (ActivityNotFoundException error) {
                    pendingId = null;
                    fail(id, "Signer not found. Install Amber.");
                }
            }
        });
    }

    void onSignerResult(int resultCode, Intent data) {
        String id = pendingId;
        pendingId = null;
        if (id == null) {
            return;
        }
        if (resultCode != MainActivity.RESULT_OK || data == null) {
            fail(id, "Request cancelled in the signer.");
            return;
        }
        if (data.getBooleanExtra("rejected", false)) {
            fail(id, "Request rejected in the signer.");
            return;
        }
        try {
            JSONObject response = new JSONObject().put("id", id);
            for (String name : new String[] {"result", "event", "package"}) {
                String value = data.getStringExtra(name);
                if (value != null) {
                    response.put(name, value);
                }
            }
            deliver(response);
        } catch (JSONException error) {
            fail(id, "Unreadable reply from the signer.");
        }
    }

    private void fail(String id, String message) {
        try {
            deliver(new JSONObject().put("id", id).put("error", message));
        } catch (JSONException ignored) {
            // Não acontece com valores String.
        }
    }

    private void deliver(JSONObject response) {
        activity.runScript("window.__equinoxSignerResult && window.__equinoxSignerResult("
                + asScript(response) + ")");
    }

    // JSON é uma expressão JavaScript válida; U+2028/2029 são escapados por garantia.
    static String asScript(JSONObject value) {
        return value.toString()
                .replace(String.valueOf((char) 0x2028), "\\" + "u2028")
                .replace(String.valueOf((char) 0x2029), "\\" + "u2029");
    }
}
