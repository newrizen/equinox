package io.github.equinoxnostr;

import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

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
    private static final Pattern PACKAGE = Pattern.compile("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_]+)+");

    private final MainActivity activity;
    private final byte[] token;
    private final SecureStore store;
    private volatile String pendingId;

    NativeBridge(MainActivity activity, String token) {
        this.activity = activity;
        this.token = token.getBytes();
        this.store = new SecureStore(activity);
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
            for (int kind : new int[] {34235, 5, 30003, 1984}) {
                permissions.put(new JSONObject().put("type", "sign_event").put("kind", kind));
            }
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
            fail(id, "Pacote do signer inválido. Entre novamente.");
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
                fail(id, "O signer está configurado para recusar este pedido.");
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
                    fail(id, "Signer não encontrado. Instale o Amber.");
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
            fail(id, "Pedido cancelado no signer.");
            return;
        }
        if (data.getBooleanExtra("rejected", false)) {
            fail(id, "Pedido recusado no signer.");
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
            fail(id, "Resposta ilegível do signer.");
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
        // JSON é uma expressão JavaScript válida; U+2028/2029 são escapados por garantia.
        activity.runScript("window.__equinoxSignerResult && window.__equinoxSignerResult("
                + response.toString()
                .replace(String.valueOf((char) 0x2028), "\\" + "u2028")
                .replace(String.valueOf((char) 0x2029), "\\" + "u2029") + ")");
    }
}
