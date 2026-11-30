package io.github.equinoxnostr;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.MalformedURLException;
import java.net.NoRouteToHostException;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.net.UnknownHostException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

import javax.net.ssl.SSLException;

/**
 * Conversa com os servidores de mídia: leitura do arquivo, SHA-256 e envio.
 *
 * Só usa classes do Java, para poder ser testada fora do Android (test/java).
 * Feito aqui, e não na WebView, o envio não depende de CORS, lê o arquivo escolhido
 * pelo próprio Android e recebe o código e o motivo de cada recusa.
 */
final class MediaTransport {
    private static final int BUFFER = 64 * 1024;
    private static final int MAX_REPLY = 64 * 1024;
    private static final String DISCOVERY = "/.well-known/nostr/nip96.json";
    private static final Pattern HEADER_NAME =
            Pattern.compile("(?i)authorization|content-type|x-sha-256|x-content-type|x-content-length");
    private static final Pattern HEADER_VALUE = Pattern.compile("[\\x20-\\x7e]{0,8192}");
    private static final Pattern MIME = Pattern.compile("[a-z]+/[a-z0-9.+-]{1,100}");

    /** Falha com um código curto, que a interface traduz. */
    static final class Failure extends Exception {
        private static final long serialVersionUID = 1L;
        final String code;
        final int percent;

        Failure(String code, String detail, int percent) {
            super(detail);
            this.code = code;
            this.percent = percent;
        }
    }

    /** O arquivo a enviar; cada chamada a open() devolve a leitura desde o começo. */
    interface Source {
        InputStream open() throws IOException;
    }

    interface Progress {
        void at(double fraction);
    }

    /** Cancelamento vindo de outra thread. */
    static final class Job {
        private volatile boolean cancelled;
        private volatile HttpURLConnection connection;

        void cancel() {
            cancelled = true;
            final HttpURLConnection open = connection;
            if (open != null) {
                // disconnect() usa a rede, o que o Android não permite na thread da interface.
                new Thread(new Runnable() {
                    @Override
                    public void run() {
                        open.disconnect();
                    }
                }).start();
            }
        }

        boolean isCancelled() {
            return cancelled;
        }

        void check() throws Failure {
            if (cancelled) {
                throw new Failure("cancelled", "", 0);
            }
        }
    }

    static final class Digest {
        final String sha256;
        final long size;

        Digest(String sha256, long size) {
            this.sha256 = sha256;
            this.size = size;
        }
    }

    static final class Reply {
        final int status;
        final String text;
        final String reason;

        Reply(int status, String text, String reason) {
            this.status = status;
            this.text = text;
            this.reason = reason;
        }
    }

    static final class Request {
        String method;
        URL url;
        final Map<String, String> headers = new LinkedHashMap<String, String>();
        /** Nulo em GET e HEAD. */
        Source file;
        long size;
        /** Não nulo: envio multipart (NIP-96 ou Pomf). */
        Map<String, String> fields;
        /** Campo do arquivo no multipart: "file" (NIP-96) ou "files[]" (Pomf). */
        String fileField = "file";
        String fileName;
        String mime;
    }

    private MediaTransport() {
    }

    static Digest digest(Source source, long expected, Progress progress, Job job) throws Failure {
        try {
            MessageDigest hash = MessageDigest.getInstance("SHA-256");
            long size = 0;
            int shown = -1;
            InputStream in = source.open();
            try {
                byte[] buffer = new byte[BUFFER];
                int count;
                while ((count = in.read(buffer)) != -1) {
                    job.check();
                    hash.update(buffer, 0, count);
                    size += count;
                    if (expected > 0) {
                        int percent = (int) Math.min(100, size * 100 / expected);
                        if (percent != shown) {
                            shown = percent;
                            progress.at(percent / 100.0);
                        }
                    }
                }
            } finally {
                in.close();
            }
            StringBuilder hex = new StringBuilder(64);
            for (byte value : hash.digest()) {
                hex.append(Character.forDigit((value >> 4) & 15, 16)).append(Character.forDigit(value & 15, 16));
            }
            return new Digest(hex.toString(), size);
        } catch (NoSuchAlgorithmException error) {
            throw new Failure("file", error.toString(), 0);
        } catch (IOException error) {
            throw new Failure("file", describe(error), 0);
        } catch (RuntimeException error) {
            // SecurityException: o acesso ao arquivo escolhido não vale mais.
            throw new Failure("file", describe(error), 0);
        }
    }

    /**
     * O que a interface pode pedir: apenas https, sem redirecionamento, GET somente do
     * documento do NIP-96, e arquivo somente em PUT e POST.
     */
    static URL check(String method, String address, boolean hasFile) throws Failure {
        try {
            URI uri = new URI(address);
            if (!"https".equals(uri.getScheme()) || uri.getHost() == null || uri.getRawUserInfo() != null) {
                throw new Failure("blocked", "https only", 0);
            }
            boolean upload = "PUT".equals(method) || "POST".equals(method);
            boolean probe = "HEAD".equals(method)
                    || ("GET".equals(method) && DISCOVERY.equals(uri.getRawPath()) && uri.getRawQuery() == null);
            if (!(upload && hasFile) && !(probe && !hasFile)) {
                throw new Failure("blocked", "method not allowed", 0);
            }
            return uri.toURL();
        } catch (URISyntaxException error) {
            throw new Failure("blocked", "invalid address", 0);
        } catch (MalformedURLException error) {
            throw new Failure("blocked", "invalid address", 0);
        }
    }

    static void header(Request request, String name, String value) throws Failure {
        if (!HEADER_NAME.matcher(name).matches() || !HEADER_VALUE.matcher(value).matches()) {
            throw new Failure("blocked", "header not allowed", 0);
        }
        request.headers.put(name, value);
    }

    private static String quoted(String text) {
        return text.replaceAll("[\\x00-\\x1f\"\\\\]", "_");
    }

    static Reply send(Request request, Progress progress, Job job) throws Failure {
        job.check();
        HttpURLConnection connection = null;
        long sent = 0;
        long size = 0;
        boolean sending = false;
        try {
            connection = (HttpURLConnection) request.url.openConnection();
            job.connection = connection;
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(20000);
            // Depois de receber o arquivo, alguns servidores demoram a responder.
            connection.setReadTimeout(request.file == null ? 20000 : 300000);
            connection.setUseCaches(false);
            connection.setRequestMethod(request.method);
            connection.setRequestProperty("User-Agent", "Equinox");
            connection.setRequestProperty("Accept", "application/json, text/plain, */*");
            for (Map.Entry<String, String> entry : request.headers.entrySet()) {
                connection.setRequestProperty(entry.getKey(), entry.getValue());
            }

            if (request.file != null) {
                byte[] before = new byte[0];
                byte[] after = new byte[0];
                if (request.fields != null) {
                    if (!"file".equals(request.fileField) && !"files[]".equals(request.fileField)) {
                        throw new Failure("blocked", "field not allowed", 0);
                    }
                    if (!MIME.matcher(request.mime).matches()) {
                        throw new Failure("blocked", "invalid type", 0);
                    }
                    String boundary = "equinox-" + UUID.randomUUID();
                    StringBuilder head = new StringBuilder();
                    for (Map.Entry<String, String> entry : request.fields.entrySet()) {
                        head.append("--").append(boundary).append("\r\n")
                                .append("Content-Disposition: form-data; name=\"").append(quoted(entry.getKey()))
                                .append("\"\r\n\r\n").append(entry.getValue()).append("\r\n");
                    }
                    head.append("--").append(boundary).append("\r\n")
                            .append("Content-Disposition: form-data; name=\"").append(request.fileField)
                            .append("\"; filename=\"")
                            .append(quoted(request.fileName)).append("\"\r\n")
                            .append("Content-Type: ").append(request.mime).append("\r\n\r\n");
                    before = head.toString().getBytes("UTF-8");
                    after = ("\r\n--" + boundary + "--\r\n").getBytes("UTF-8");
                    connection.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
                }
                size = request.size;
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(before.length + size + after.length);
                InputStream in = open(request.file);
                try {
                    sending = true;
                    OutputStream out = connection.getOutputStream();
                    out.write(before);
                    byte[] buffer = new byte[BUFFER];
                    int shown = -1;
                    while (sent < size) {
                        int count = read(in, buffer, (int) Math.min(buffer.length, size - sent));
                        if (count < 0) {
                            throw new Failure("file", "the file ended early", 0);
                        }
                        job.check();
                        out.write(buffer, 0, count);
                        sent += count;
                        int percent = (int) (sent * 100 / size);
                        if (percent != shown) {
                            shown = percent;
                            progress.at(percent / 100.0);
                        }
                    }
                    out.write(after);
                    out.close();
                    sending = false;
                } finally {
                    in.close();
                }
            }
            return reply(connection);
        } catch (IOException error) {
            job.check();
            int percent = size > 0 ? (int) (sent * 100 / size) : 0;
            if (sending && connection != null) {
                // O servidor pode ter recusado antes de receber tudo; a resposta dele explica melhor.
                try {
                    Reply early = reply(connection);
                    if (early.status >= 400) {
                        return early;
                    }
                } catch (IOException ignored) {
                    // Sem resposta legível: vale o erro de conexão.
                }
            }
            throw new Failure(code(error, sending), describe(error), percent);
        } catch (RuntimeException error) {
            job.check();
            throw new Failure("network", describe(error), 0);
        } finally {
            job.connection = null;
            if (connection != null) {
                connection.disconnect();
            }
        }
    }

    private static InputStream open(Source source) throws Failure {
        try {
            return source.open();
        } catch (IOException error) {
            throw new Failure("file", describe(error), 0);
        } catch (RuntimeException error) {
            throw new Failure("file", describe(error), 0);
        }
    }

    private static int read(InputStream in, byte[] buffer, int length) throws Failure {
        try {
            return in.read(buffer, 0, length);
        } catch (IOException error) {
            throw new Failure("file", describe(error), 0);
        }
    }

    private static Reply reply(HttpURLConnection connection) throws IOException {
        int status = connection.getResponseCode();
        if (status < 0) {
            throw new IOException("invalid HTTP reply");
        }
        String text = "";
        InputStream in = status >= 400 ? connection.getErrorStream() : null;
        if (status < 400) {
            in = connection.getInputStream();
        }
        if (in != null) {
            try {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buffer = new byte[4096];
                int count;
                while (out.size() < MAX_REPLY && (count = in.read(buffer)) != -1) {
                    out.write(buffer, 0, count);
                }
                text = out.toString("UTF-8");
            } finally {
                in.close();
            }
        }
        String reason = connection.getHeaderField("X-Reason");
        return new Reply(status, text, reason == null ? "" : reason);
    }

    private static String code(IOException error, boolean sending) {
        if (error instanceof UnknownHostException) {
            return "dns";
        }
        if (error instanceof SocketTimeoutException || error instanceof InterruptedIOException) {
            return "timeout";
        }
        if (error instanceof SSLException) {
            return sending ? "dropped" : "tls";
        }
        if (error instanceof ConnectException || error instanceof NoRouteToHostException) {
            return "connect";
        }
        return sending ? "dropped" : "network";
    }

    private static String describe(Exception error) {
        String text = error.getClass().getSimpleName()
                + (error.getMessage() == null ? "" : ": " + error.getMessage());
        return text.length() > 200 ? text.substring(0, 200) : text;
    }
}
