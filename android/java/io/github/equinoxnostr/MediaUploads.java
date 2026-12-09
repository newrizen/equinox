package io.github.equinoxnostr;

import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.net.Uri;
import android.provider.OpenableColumns;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.ByteArrayOutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URI;
import java.net.URL;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Arquivos escolhidos pela pessoa. A interface só conhece um identificador sorteado:
 * ela não consegue pedir a leitura de um endereço que não veio do seletor do Android.
 */
final class MediaUploads {
    static final int FILE_REQUEST = 5502;
    private static final long MAX_PIXELS = 40L * 1000 * 1000;

    private static final class Picked {
        Uri uri;
        String name;
        String mime;
        long size;
        /** Cópia sem metadados de uma foto JPEG. */
        volatile File clean;
    }

    private final MainActivity activity;
    private final Map<String, Picked> files = new ConcurrentHashMap<String, Picked>();
    private final Map<String, MediaTransport.Job> jobs = new ConcurrentHashMap<String, MediaTransport.Job>();
    private volatile String pickId;
    private int running;

    MediaUploads(MainActivity activity) {
        this.activity = activity;
        // Sobras de uma execução anterior.
        File[] old = folder().listFiles();
        if (old != null) {
            for (File file : old) {
                file.delete();
            }
        }
    }

    private File folder() {
        File folder = new File(activity.getCacheDir(), "uploads");
        folder.mkdirs();
        return folder;
    }

    // ---------- Escolha ----------

    void pick(final String id, final String kind) {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (pickId != null) {
                    answer(pickId, "cancelled", "", 0);
                }
                pickId = id;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("image".equals(kind) ? "image/*" : "video/*");
                try {
                    activity.startActivityForResult(intent, FILE_REQUEST);
                } catch (ActivityNotFoundException error) {
                    pickId = null;
                    answer(id, "file", "no file picker", 0);
                }
            }
        });
    }

    void onPicked(int resultCode, Intent data) {
        final String id = pickId;
        pickId = null;
        if (id == null) {
            return;
        }
        final Uri uri = resultCode == MainActivity.RESULT_OK && data != null ? data.getData() : null;
        // Só "content:" de outro app: um seletor mal-intencionado não aponta para arquivos do Equinox.
        if (uri == null || !"content".equals(uri.getScheme()) || uri.getAuthority() == null
                || uri.getAuthority().startsWith(activity.getPackageName())) {
            answer(id, "cancelled", "", 0);
            return;
        }
        // A consulta pode demorar em provedores de nuvem.
        new Thread(new Runnable() {
            @Override
            public void run() {
                describe(id, uri);
            }
        }).start();
    }

    private void describe(String id, Uri uri) {
        Picked picked = new Picked();
        picked.uri = uri;
        picked.name = "upload";
        picked.size = 0;
        ContentResolver resolver = activity.getContentResolver();
        try {
            String mime = resolver.getType(uri);
            picked.mime = mime == null ? "" : mime;
            Cursor cursor = resolver.query(uri,
                    new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null);
            if (cursor != null) {
                try {
                    if (cursor.moveToFirst()) {
                        if (!cursor.isNull(0)) {
                            picked.name = cursor.getString(0);
                        }
                        if (!cursor.isNull(1)) {
                            picked.size = cursor.getLong(1);
                        }
                    }
                } finally {
                    cursor.close();
                }
            }
            String handle = UUID.randomUUID().toString();
            files.put(handle, picked);
            deliver(new JSONObject().put("id", id).put("handle", handle)
                    .put("name", picked.name).put("type", picked.mime).put("size", picked.size));
        } catch (Exception error) {
            answer(id, "file", String.valueOf(error.getMessage()), 0);
        }
    }

    private MediaTransport.Source source(final Picked picked) {
        return new MediaTransport.Source() {
            @Override
            public InputStream open() throws IOException {
                File clean = picked.clean;
                if (clean != null) {
                    return new FileInputStream(clean);
                }
                InputStream in = activity.getContentResolver().openInputStream(picked.uri);
                if (in == null) {
                    throw new IOException("the file could not be opened");
                }
                return in;
            }
        };
    }

    // ---------- Preparo: foto sem metadados e SHA-256 ----------

    void prepare(final String id, final String handle, final boolean cleanImage) {
        final Picked picked = files.get(handle);
        final MediaTransport.Job job = start(id);
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    if (picked == null) {
                        throw new MediaTransport.Failure("file", "unknown file", 0);
                    }
                    if (cleanImage && picked.clean == null) {
                        picked.clean = withoutMetadata(picked, job);
                        picked.size = picked.clean.length();
                    }
                    MediaTransport.Digest digest = MediaTransport.digest(source(picked), picked.size, progress(id), job);
                    picked.size = digest.size;
                    deliver(new JSONObject().put("id", id).put("sha256", digest.sha256).put("size", digest.size));
                } catch (MediaTransport.Failure failure) {
                    answer(id, failure.code, failure.getMessage(), failure.percent);
                } catch (JSONException error) {
                    answer(id, "file", error.toString(), 0);
                } finally {
                    finish(id);
                }
            }
        }).start();
    }

    /** Redesenha a foto JPEG, já girada, para ela sair sem localização e outros metadados. */
    private File withoutMetadata(Picked picked, MediaTransport.Job job) throws MediaTransport.Failure {
        File original = new File(folder(), UUID.randomUUID() + ".orig");
        File clean = new File(folder(), UUID.randomUUID() + ".jpg");
        boolean done = false;
        try {
            copy(source(picked), original);
            job.check();
            int orientation = new ExifInterface(original.getPath())
                    .getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(original.getPath(), options);
            options.inSampleSize = 1;
            while ((long) options.outWidth * options.outHeight
                    / ((long) options.inSampleSize * options.inSampleSize) > MAX_PIXELS) {
                options.inSampleSize *= 2;
            }
            options.inJustDecodeBounds = false;
            Bitmap bitmap = BitmapFactory.decodeFile(original.getPath(), options);
            if (bitmap == null) {
                throw new MediaTransport.Failure("image", "could not decode", 0);
            }
            Bitmap upright = rotate(bitmap, orientation);
            OutputStream out = new FileOutputStream(clean);
            try {
                if (!upright.compress(Bitmap.CompressFormat.JPEG, 92, out)) {
                    throw new MediaTransport.Failure("image", "could not encode", 0);
                }
            } finally {
                out.close();
                upright.recycle();
            }
            done = true;
            return clean;
        } catch (IOException error) {
            throw new MediaTransport.Failure("image", error.toString(), 0);
        } catch (RuntimeException error) {
            throw new MediaTransport.Failure("image", error.toString(), 0);
        } catch (OutOfMemoryError error) {
            throw new MediaTransport.Failure("image", "not enough memory", 0);
        } finally {
            original.delete();
            if (!done) {
                clean.delete();
            }
        }
    }

    private static Bitmap rotate(Bitmap bitmap, int orientation) {
        Matrix matrix = new Matrix();
        switch (orientation) {
            case ExifInterface.ORIENTATION_FLIP_HORIZONTAL:
                matrix.setScale(-1, 1);
                break;
            case ExifInterface.ORIENTATION_ROTATE_180:
                matrix.setRotate(180);
                break;
            case ExifInterface.ORIENTATION_FLIP_VERTICAL:
                matrix.setScale(1, -1);
                break;
            case ExifInterface.ORIENTATION_TRANSPOSE:
                matrix.setRotate(90);
                matrix.postScale(-1, 1);
                break;
            case ExifInterface.ORIENTATION_ROTATE_90:
                matrix.setRotate(90);
                break;
            case ExifInterface.ORIENTATION_TRANSVERSE:
                matrix.setRotate(270);
                matrix.postScale(-1, 1);
                break;
            case ExifInterface.ORIENTATION_ROTATE_270:
                matrix.setRotate(270);
                break;
            default:
                return bitmap;
        }
        Bitmap turned = Bitmap.createBitmap(bitmap, 0, 0, bitmap.getWidth(), bitmap.getHeight(), matrix, true);
        if (turned != bitmap) {
            bitmap.recycle();
        }
        return turned;
    }

    private static void copy(MediaTransport.Source source, File target) throws IOException {
        InputStream in = source.open();
        try {
            OutputStream out = new FileOutputStream(target);
            try {
                byte[] buffer = new byte[64 * 1024];
                int count;
                while ((count = in.read(buffer)) != -1) {
                    out.write(buffer, 0, count);
                }
            } finally {
                out.close();
            }
        } finally {
            in.close();
        }
    }

    // ---------- Pedidos ao servidor ----------

    /** `spec`: {method, url, headers, file?: identificador, fields?, fileField?, fileName?, mime?}. */
    void request(final String id, final String spec) {
        final MediaTransport.Job job = start(id);
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    JSONObject json = new JSONObject(spec);
                    String handle = json.optString("file", "");
                    Picked picked = handle.isEmpty() ? null : files.get(handle);
                    if (!handle.isEmpty() && picked == null) {
                        throw new MediaTransport.Failure("file", "unknown file", 0);
                    }
                    MediaTransport.Request request = new MediaTransport.Request();
                    request.method = json.getString("method");
                    request.url = MediaTransport.check(request.method, json.getString("url"), picked != null);
                    JSONObject headers = json.optJSONObject("headers");
                    if (headers != null) {
                        for (Iterator<String> names = headers.keys(); names.hasNext(); ) {
                            String name = names.next();
                            MediaTransport.header(request, name, headers.getString(name));
                        }
                    }
                    if (picked != null) {
                        request.file = source(picked);
                        request.size = picked.size;
                        request.fileName = json.optString("fileName", picked.name);
                        request.fileField = json.optString("fileField", "file");
                        request.mime = json.optString("mime", picked.mime);
                        JSONObject fields = json.optJSONObject("fields");
                        if (fields != null) {
                            request.fields = new LinkedHashMap<String, String>();
                            for (Iterator<String> names = fields.keys(); names.hasNext(); ) {
                                String name = names.next();
                                request.fields.put(name, fields.getString(name));
                            }
                        }
                    }
                    MediaTransport.Reply reply = MediaTransport.send(request, progress(id), job);
                    deliver(new JSONObject().put("id", id).put("status", reply.status)
                            .put("text", reply.text).put("reason", reply.reason));
                } catch (MediaTransport.Failure failure) {
                    answer(id, failure.code, failure.getMessage(), failure.percent);
                } catch (JSONException error) {
                    answer(id, "blocked", error.toString(), 0);
                } finally {
                    finish(id);
                }
            }
        }).start();
    }

    void cancel(String id) {
        MediaTransport.Job job = jobs.get(id);
        if (job != null) {
            job.cancel();
        }
    }

    void release(String handle) {
        Picked picked = files.remove(handle);
        if (picked != null && picked.clean != null) {
            picked.clean.delete();
        }
    }

    // ---------- Respostas à interface ----------

    /**
     * GET de um serviço LNURL (https, sem redirecionar, até 64 KB, só JSON), feito pelo Android porque o WebView
     * é barrado pelo CORS de muitos serviços de pagamento. Endereços da rede local não são acessados.
     */
    void lnurlGet(final String id, final String address) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection connection = null;
                try {
                    URI uri = new URI(address);
                    if (!"https".equals(uri.getScheme()) || uri.getHost() == null || uri.getRawUserInfo() != null) {
                        throw new IOException("https only");
                    }
                    for (InetAddress ip : InetAddress.getAllByName(uri.getHost())) {
                        if (ip.isAnyLocalAddress() || ip.isLoopbackAddress() || ip.isLinkLocalAddress() || ip.isSiteLocalAddress()) {
                            throw new IOException("local address");
                        }
                    }
                    connection = (HttpURLConnection) new URL(address).openConnection();
                    connection.setInstanceFollowRedirects(false);
                    connection.setConnectTimeout(10000);
                    connection.setReadTimeout(15000);
                    connection.setRequestProperty("Accept", "application/json");
                    int status = connection.getResponseCode();
                    InputStream in = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    if (in != null) {
                        byte[] buffer = new byte[4096];
                        int n;
                        while ((n = in.read(buffer)) > 0) {
                            out.write(buffer, 0, n);
                            if (out.size() > 65536) {
                                throw new IOException("too large");
                            }
                        }
                        in.close();
                    }
                    deliver(new JSONObject().put("id", id).put("status", status).put("text", out.toString("UTF-8")));
                } catch (Exception error) {
                    answer(id, "network", String.valueOf(error.getMessage()), 0);
                } finally {
                    if (connection != null) {
                        connection.disconnect();
                    }
                }
            }
        }).start();
    }

    private MediaTransport.Job start(String id) {
        MediaTransport.Job job = new MediaTransport.Job();
        jobs.put(id, job);
        keepScreenOn(1);
        return job;
    }

    private void finish(String id) {
        jobs.remove(id);
        keepScreenOn(-1);
    }

    /** Com a tela apagada o Android pode suspender a rede do app. */
    private void keepScreenOn(final int change) {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                running += change;
                activity.setUploadAwake(running > 0);
            }
        });
    }

    private MediaTransport.Progress progress(final String id) {
        return new MediaTransport.Progress() {
            @Override
            public void at(double fraction) {
                try {
                    deliver(new JSONObject().put("id", id).put("progress", fraction));
                } catch (JSONException ignored) {
                    // A fração é sempre um número finito.
                }
            }
        };
    }

    private void answer(String id, String code, String detail, int percent) {
        try {
            deliver(new JSONObject().put("id", id).put("failure", code)
                    .put("detail", detail == null ? "" : detail).put("percent", percent));
        } catch (JSONException ignored) {
            // Não acontece com valores String.
        }
    }

    private void deliver(JSONObject message) {
        activity.runScript("window.__equinoxMedia && window.__equinoxMedia("
                + NativeBridge.asScript(message) + ")");
    }
}
