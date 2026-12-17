package io.github.equinoxnostr;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.ThreadFactory;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Servidor de entrega da transmissão: a TV nunca fala com a fonte do vídeo, só com o celular.
 *
 * Por que isso existe: entregar à TV o link original quase nunca funciona. O Chromecast exige
 * cabeçalhos CORS que as fontes não mandam; muitas TVs DLNA só abrem http e não sabem https;
 * e várias fontes recusam quem não manda o User-Agent de um navegador. Aqui o celular busca a
 * fonte (https, redirecionamentos, Range) e a entrega em http na rede local, com os cabeçalhos
 * certos. Listas HLS (.m3u8) são reescritas para que os trechos passem por aqui também.
 *
 * Só usa classes do Java, para ser testada fora do Android (test/java). Segurança:
 *  - só atende endereços da rede local, e só quem sabe o código aleatório do vídeo em transmissão;
 *  - escuta apenas no endereço Wi-Fi do celular, nunca em todas as interfaces;
 *  - a fonte só pode ser https, e nunca um endereço da rede local ou do próprio aparelho (as
 *    fontes vêm de eventos de outras pessoas: sem isso, este servidor serviria de ponte para a rede de casa).
 */
final class CastProxy {
    /** Só os testes aceitam fontes em http. */
    static boolean allowCleartext = false;

    private static final int MAX_HEADERS = 16 * 1024;
    private static final int MAX_PLAYLIST = 4 * 1024 * 1024;
    private static final int MAX_PARTS = 100000;
    private static final int MAX_RESUMES = 8;
    private static final Pattern MAIN = Pattern.compile("^/v/([0-9a-f]{32})(\\.[a-z0-9]{1,5})?$");
    private static final Pattern PART = Pattern.compile("^/s/([0-9a-f]{32})/([0-9]{1,6})(\\.[a-z0-9]{1,5})?$");
    private static final Pattern RANGE = Pattern.compile("^bytes=[0-9]*-[0-9]*$");
    private static final Pattern URI_ATTRIBUTE = Pattern.compile("URI=\"([^\"]*)\"");
    private static final Pattern EXTENSION = Pattern.compile("\\.([A-Za-z0-9]{1,5})$");
    private static final String FEATURES = "DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000";

    /** A resposta da fonte. `url` é o endereço final, depois dos redirecionamentos. */
    static final class Reply {
        final int status;
        final String type;
        final long length;
        final String contentRange;
        final boolean ranges;
        final InputStream body;
        final String url;
        private final HttpURLConnection connection;

        Reply(int status, String type, long length, String contentRange, boolean ranges, InputStream body, String url,
                HttpURLConnection connection) {
            this.status = status;
            this.type = type;
            this.length = length;
            this.contentRange = contentRange;
            this.ranges = ranges;
            this.body = body;
            this.url = url;
            this.connection = connection;
        }

        void close() {
            try {
                if (body != null) {
                    body.close();
                }
            } catch (IOException ignored) {
                // Já fechada.
            }
            if (connection != null) {
                connection.disconnect();
            }
        }
    }

    interface Upstream {
        Reply open(String url, String range, String agent) throws IOException;
    }

    /** A fonte de verdade na internet: https, sem endereços privados, redirecionamentos conferidos um a um. */
    static final class Web implements Upstream {
        @Override
        public Reply open(String url, String range, String agent) throws IOException {
            String current = url;
            for (int hop = 0; hop < 6; hop++) {
                URL target = new URL(current);
                guard(target);
                HttpURLConnection connection = (HttpURLConnection) target.openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(10000);
                connection.setReadTimeout(20000);
                connection.setRequestProperty("User-Agent", agent);
                connection.setRequestProperty("Accept", "*/*");
                // Sem compressão: o tamanho e os intervalos (Range) precisam ser os do arquivo.
                connection.setRequestProperty("Accept-Encoding", "identity");
                if (range != null) {
                    connection.setRequestProperty("Range", range);
                }
                int status = connection.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    String location = connection.getHeaderField("Location");
                    connection.disconnect();
                    if (location == null) {
                        throw new IOException("source:redirect");
                    }
                    current = new URL(target, location).toString();
                    continue;
                }
                InputStream body = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
                String ranges = connection.getHeaderField("Accept-Ranges");
                return new Reply(status, connection.getContentType(), connection.getContentLengthLong(),
                        connection.getHeaderField("Content-Range"), status == 206 || (ranges != null && ranges.toLowerCase(Locale.ROOT).contains("bytes")),
                        body, current, connection);
            }
            throw new IOException("source:redirect");
        }
    }

    /** Recusa tudo o que não é https para a internet pública. */
    static void guard(URL url) throws IOException {
        if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null) {
            throw new IOException("source:scheme");
        }
        for (InetAddress address : InetAddress.getAllByName(url.getHost())) {
            if (!isPublic(address)) {
                throw new IOException("source:private");
            }
        }
    }

    static boolean isPublic(InetAddress address) {
        if (address.isAnyLocalAddress() || address.isLoopbackAddress() || address.isLinkLocalAddress()
                || address.isSiteLocalAddress() || address.isMulticastAddress()) {
            return false;
        }
        byte[] b = address.getAddress();
        if (b.length == 4) {
            int first = b[0] & 0xff;
            int second = b[1] & 0xff;
            return !(first == 0 || (first == 100 && second >= 64 && second <= 127) || (first == 169 && second == 254)
                    || first >= 224);
        }
        // fc00::/7 (endereços locais únicos) e ::ffff:a.b.c.d (IPv4 dentro de IPv6).
        if ((b[0] & 0xfe) == 0xfc) {
            return false;
        }
        boolean mapped = true;
        for (int i = 0; i < 10; i++) {
            mapped &= b[i] == 0;
        }
        mapped &= (b[10] & 0xff) == 0xff && (b[11] & 0xff) == 0xff;
        if (mapped) {
            try {
                return isPublic(InetAddress.getByAddress(new byte[] {b[12], b[13], b[14], b[15]}));
            } catch (IOException error) {
                return false;
            }
        }
        return true;
    }

    private static final class Session {
        final String token;
        final String url;
        final String mime;
        final String agent;
        final String base;
        final Map<String, Integer> ids = new HashMap<String, Integer>();
        final Map<Integer, String> parts = new HashMap<Integer, String>();

        Session(String token, String url, String mime, String agent, String base) {
            this.token = token;
            this.url = url;
            this.mime = mime;
            this.agent = agent;
            this.base = base;
        }

        synchronized String lookup(int id) {
            return parts.get(id);
        }

        /** Registra um endereço citado numa lista HLS e devolve o que a TV deve pedir no lugar. */
        synchronized String add(String absolute) throws IOException {
            Integer id = ids.get(absolute);
            if (id == null) {
                if (parts.size() >= MAX_PARTS) {
                    throw new IOException("playlist too large");
                }
                id = parts.size() + 1;
                ids.put(absolute, id);
                parts.put(id, absolute);
            }
            Matcher match = EXTENSION.matcher(pathOf(absolute));
            return base + "/s/" + token + "/" + id + (match.find() ? "." + match.group(1).toLowerCase(Locale.ROOT) : "");
        }
    }

    private static String pathOf(String url) {
        try {
            return new URL(url).getPath();
        } catch (IOException error) {
            return "";
        }
    }

    private final Upstream upstream;
    private final SecureRandom random = new SecureRandom();
    private final Semaphore slots = new Semaphore(32);
    private ServerSocket server;
    private ExecutorService pool;
    private volatile Session session;

    CastProxy(Upstream upstream) {
        this.upstream = upstream;
    }

    /** Endereço do celular na rede por onde se chega à TV. */
    static InetAddress routeTo(InetAddress device) throws IOException {
        DatagramSocket probe = new DatagramSocket();
        try {
            // UDP "conectado" não envia nada: só pergunta ao sistema qual interface leva até lá.
            probe.connect(device, 9);
            InetAddress mine = probe.getLocalAddress();
            if (!(mine instanceof Inet4Address) || mine.isAnyLocalAddress()
                    || !(mine.isSiteLocalAddress() || mine.isLinkLocalAddress()
                            || (CastTransport.allowLoopback && mine.isLoopbackAddress()))) {
                throw new IOException("wifi");
            }
            return mine;
        } finally {
            probe.close();
        }
    }

    /**
     * Prepara a entrega de um vídeo e devolve o endereço que a TV deve abrir. Confere antes se a
     * fonte responde, para que o erro apareça aqui e não como uma TV parada. Substitui a anterior.
     */
    synchronized String serve(String url, String mime, String deviceHost, String agent) throws IOException {
        stop();
        InetAddress device = CastTransport.local(deviceHost);
        InetAddress mine;
        try {
            mine = routeTo(device);
        } catch (IOException error) {
            throw new IOException("wifi");
        }
        Reply probe = upstream.open(url, "bytes=0-0", agent);
        try {
            String type = probe.type == null ? "" : probe.type.toLowerCase(Locale.ROOT);
            if (probe.status != 200 && probe.status != 206) {
                throw new IOException("source:" + probe.status);
            }
            if (type.startsWith("text/html")) {
                throw new IOException("source:page");
            }
        } finally {
            probe.close();
        }
        byte[] raw = new byte[16];
        random.nextBytes(raw);
        StringBuilder token = new StringBuilder();
        for (byte value : raw) {
            token.append(String.format(Locale.ROOT, "%02x", value & 0xff));
        }
        server = new ServerSocket(0, 32, mine);
        String base = "http://" + mine.getHostAddress() + ":" + server.getLocalPort();
        final Session created = new Session(token.toString(), url, mime, agent, base);
        session = created;
        pool = Executors.newCachedThreadPool(new ThreadFactory() {
            @Override
            public Thread newThread(Runnable task) {
                Thread thread = new Thread(task, "cast-proxy");
                thread.setDaemon(true);
                return thread;
            }
        });
        final ServerSocket listening = server;
        final ExecutorService workers = pool;
        Thread acceptor = new Thread(new Runnable() {
            @Override
            public void run() {
                while (!listening.isClosed()) {
                    try {
                        final Socket client = listening.accept();
                        if (!slots.tryAcquire()) {
                            client.close();
                            continue;
                        }
                        workers.execute(new Runnable() {
                            @Override
                            public void run() {
                                try {
                                    handle(client, created);
                                } finally {
                                    slots.release();
                                }
                            }
                        });
                    } catch (IOException error) {
                        return;
                    } catch (RuntimeException error) {
                        return;
                    }
                }
            }
        }, "cast-proxy-accept");
        acceptor.setDaemon(true);
        acceptor.start();
        Matcher extension = EXTENSION.matcher(pathOf(url));
        return base + "/v/" + created.token + (extension.find() ? "." + extension.group(1).toLowerCase(Locale.ROOT) : ".mp4");
    }

    synchronized void stop() {
        session = null;
        if (server != null) {
            try {
                server.close();
            } catch (IOException ignored) {
                // Já fechado.
            }
            server = null;
        }
        if (pool != null) {
            pool.shutdownNow();
            pool = null;
        }
    }

    // ---------- Atendimento de um pedido da TV ----------

    private void handle(Socket socket, Session current) {
        try {
            socket.setSoTimeout(20000);
            CastTransport.local(socket.getInetAddress().getHostAddress());
            InputStream in = socket.getInputStream();
            OutputStream out = socket.getOutputStream();
            String head = readHead(in);
            if (head == null) {
                return;
            }
            String[] lines = head.split("\r\n");
            String[] request = lines[0].split(" ");
            if (request.length < 2) {
                status(out, 400, "Bad Request");
                return;
            }
            String range = null;
            for (int i = 1; i < lines.length; i++) {
                int colon = lines[i].indexOf(':');
                if (colon > 0 && "range".equals(lines[i].substring(0, colon).trim().toLowerCase(Locale.ROOT))) {
                    String value = lines[i].substring(colon + 1).trim();
                    if (RANGE.matcher(value).matches()) {
                        range = value;
                    }
                }
            }
            String method = request[0];
            String path = request[1].split("\\?")[0];
            if ("OPTIONS".equals(method)) {
                status(out, 204, "No Content");
                return;
            }
            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                status(out, 405, "Method Not Allowed");
                return;
            }
            String target = null;
            Matcher main = MAIN.matcher(path);
            Matcher part = PART.matcher(path);
            if (main.matches() && sameToken(main.group(1), current)) {
                target = current.url;
            } else if (part.matches() && sameToken(part.group(1), current)) {
                target = current.lookup(Integer.parseInt(part.group(2)));
            }
            if (target == null || session != current) {
                status(out, 404, "Not Found");
                return;
            }
            relay(out, "HEAD".equals(method), target, range, current, main.matches());
        } catch (IOException ignored) {
            // A TV desistiu, ou o pedido não era da rede local.
        } catch (RuntimeException ignored) {
            // Pedido malformado.
        } finally {
            try {
                socket.close();
            } catch (IOException ignored) {
                // Já fechado.
            }
        }
    }

    private static boolean sameToken(String given, Session current) {
        return MessageDigest.isEqual(given.getBytes(), current.token.getBytes());
    }

    private static String readHead(InputStream in) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        int matched = 0;
        int value;
        while ((value = in.read()) != -1) {
            bytes.write(value);
            matched = value == "\r\n\r\n".charAt(matched) ? matched + 1 : (value == '\r' ? 1 : 0);
            if (matched == 4) {
                return bytes.toString("ISO-8859-1");
            }
            if (bytes.size() > MAX_HEADERS) {
                return null;
            }
        }
        return null;
    }

    private static void write(OutputStream out, int code, String text, Map<String, String> headers) throws IOException {
        StringBuilder head = new StringBuilder("HTTP/1.1 ").append(code).append(' ').append(text).append("\r\n");
        for (Map.Entry<String, String> entry : headers.entrySet()) {
            head.append(entry.getKey()).append(": ").append(entry.getValue()).append("\r\n");
        }
        head.append("Access-Control-Allow-Origin: *\r\n")
                .append("Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n")
                .append("Access-Control-Allow-Headers: Range, Content-Type\r\n")
                .append("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n")
                .append("Access-Control-Max-Age: 600\r\n")
                .append("transferMode.dlna.org: Streaming\r\n")
                .append("contentFeatures.dlna.org: ").append(FEATURES).append("\r\n")
                .append("Cache-Control: no-store\r\nConnection: close\r\n\r\n");
        out.write(head.toString().getBytes("ISO-8859-1"));
        out.flush();
    }

    private static void status(OutputStream out, int code, String text) throws IOException {
        Map<String, String> headers = new HashMap<String, String>();
        headers.put("Content-Length", "0");
        write(out, code, text, headers);
    }

    private static boolean playlist(Reply reply) {
        String type = reply.type == null ? "" : reply.type.toLowerCase(Locale.ROOT);
        return type.contains("mpegurl") || pathOf(reply.url).toLowerCase(Locale.ROOT).endsWith(".m3u8");
    }

    private static String typeFor(Reply reply, String url, String fallback) {
        String type = reply.type == null ? "" : reply.type.toLowerCase(Locale.ROOT).split(";")[0].trim();
        if (!type.isEmpty() && !type.startsWith("application/octet-stream") && !type.startsWith("binary/")
                && !type.startsWith("text/plain")) {
            return type;
        }
        String path = pathOf(url).toLowerCase(Locale.ROOT);
        if (path.endsWith(".ts")) {
            return "video/mp2t";
        } else if (path.endsWith(".m4s") || path.endsWith(".mp4") || path.endsWith(".m4v")) {
            return "video/mp4";
        } else if (path.endsWith(".aac")) {
            return "audio/aac";
        } else if (path.endsWith(".vtt")) {
            return "text/vtt";
        }
        return fallback;
    }

    private void relay(OutputStream out, boolean head, String target, String range, Session current, boolean isMain)
            throws IOException {
        Reply reply;
        try {
            reply = upstream.open(target, head && range == null ? "bytes=0-0" : range, current.agent);
        } catch (IOException error) {
            status(out, 502, "Bad Gateway");
            return;
        }
        try {
            if (reply.status != 200 && reply.status != 206 && reply.status != 416) {
                int code = reply.status >= 400 && reply.status < 600 ? reply.status : 502;
                status(out, code, "Source Error");
                return;
            }
            Map<String, String> headers = new HashMap<String, String>();
            if (reply.status != 416 && playlist(reply)) {
                byte[] text = rewrite(readLimited(reply.body), reply.url, current);
                headers.put("Content-Type", "application/vnd.apple.mpegurl");
                headers.put("Content-Length", String.valueOf(text.length));
                write(out, 200, "OK", headers);
                if (!head) {
                    out.write(text);
                }
                out.flush();
                return;
            }
            headers.put("Content-Type", typeFor(reply, target, isMain ? current.mime : "application/octet-stream"));
            int code = reply.status;
            long length = reply.length;
            String contentRange = reply.contentRange;
            if (head && reply.status == 206 && range == null) {
                // O HEAD é respondido com um pedido de 1 byte à fonte: o tamanho total vem do Content-Range.
                code = 200;
                length = totalOf(contentRange);
                contentRange = null;
            }
            if (length >= 0) {
                headers.put("Content-Length", String.valueOf(length));
            }
            if (contentRange != null) {
                headers.put("Content-Range", contentRange);
            }
            if (reply.ranges) {
                headers.put("Accept-Ranges", "bytes");
            }
            write(out, code, code == 206 ? "Partial Content" : (code == 416 ? "Range Not Satisfiable" : "OK"), headers);
            if (head || reply.body == null) {
                return;
            }
            stream(out, reply, code, length, contentRange, target, current);
            out.flush();
        } finally {
            reply.close();
        }
    }

    /**
     * Entrega o corpo à TV. Se a fonte cortar a conexão antes do fim (comum em servidores que limitam o tempo de uma
     * conexão), pede o resto com Range e continua do mesmo byte: para a TV o arquivo nunca foi interrompido. Só
     * retoma quando o tamanho do trecho é conhecido e a fonte responde 206 a partir do byte certo.
     */
    private void stream(OutputStream out, Reply first, int code, long length, String contentRange, String target,
            Session current) throws IOException {
        long start = 0;
        long end = length >= 0 ? length - 1 : -1;
        if (code == 206 && contentRange != null) {
            long[] span = spanOf(contentRange);
            start = span[0];
            end = span[1];
        }
        byte[] buffer = new byte[64 * 1024];
        long sent = 0;
        int retries = 0;
        Reply live = first;
        try {
            while (true) {
                int count;
                try {
                    count = live.body.read(buffer);
                } catch (IOException error) {
                    count = -2;
                }
                if (count > 0) {
                    out.write(buffer, 0, count);
                    sent += count;
                    continue;
                }
                if (count == -1 && (end < 0 || start + sent > end)) {
                    return;
                }
                if (end < 0 || retries >= MAX_RESUMES) {
                    return;
                }
                retries++;
                Reply next = null;
                try {
                    next = upstream.open(target, "bytes=" + (start + sent) + "-" + end, current.agent);
                } catch (IOException error) {
                    return;
                }
                long[] span = next.status == 206 ? spanOf(next.contentRange) : new long[] {-1, -1};
                if (span[0] != start + sent || next.body == null) {
                    next.close();
                    return;
                }
                if (live != first) {
                    live.close();
                }
                live = next;
            }
        } finally {
            if (live != first) {
                live.close();
            }
        }
    }

    /** "bytes 100-199/1000" em { 100, 199 }; { -1, -1 } quando não dá para ler. */
    static long[] spanOf(String contentRange) {
        Matcher match = Pattern.compile("bytes\\s+(\\d+)-(\\d+)/(?:\\d+|\\*)").matcher(contentRange == null ? "" : contentRange);
        if (!match.find()) {
            return new long[] {-1, -1};
        }
        try {
            return new long[] {Long.parseLong(match.group(1)), Long.parseLong(match.group(2))};
        } catch (NumberFormatException error) {
            return new long[] {-1, -1};
        }
    }

    private static long totalOf(String contentRange) {
        if (contentRange == null) {
            return -1;
        }
        int slash = contentRange.lastIndexOf('/');
        try {
            return slash < 0 ? -1 : Long.parseLong(contentRange.substring(slash + 1).trim());
        } catch (NumberFormatException error) {
            return -1;
        }
    }

    private static byte[] readLimited(InputStream in) throws IOException {
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        byte[] buffer = new byte[16 * 1024];
        int count;
        while ((count = in.read(buffer)) != -1) {
            all.write(buffer, 0, count);
            if (all.size() > MAX_PLAYLIST) {
                throw new IOException("playlist too large");
            }
        }
        return all.toByteArray();
    }

    // ---------- Listas HLS ----------

    private static String proxied(String reference, String base, Session current) throws IOException {
        try {
            String absolute = new URL(new URL(base), reference.trim()).toString();
            return absolute.startsWith("https://") || (allowCleartext && absolute.startsWith("http://")) ? current.add(absolute) : reference;
        } catch (IOException error) {
            if ("playlist too large".equals(error.getMessage())) {
                throw error;
            }
            return reference;
        }
    }

    /** Troca cada endereço da lista (trechos, listas de variantes, chaves, legendas) por um que passa por aqui. */
    private static byte[] rewrite(byte[] playlist, String base, Session current) throws IOException {
        StringBuilder out = new StringBuilder();
        for (String line : new String(playlist, "UTF-8").split("\r?\n", -1)) {
            String trimmed = line.trim();
            if (trimmed.isEmpty()) {
                out.append(line);
            } else if (trimmed.startsWith("#")) {
                Matcher match = URI_ATTRIBUTE.matcher(line);
                StringBuffer replaced = new StringBuffer();
                while (match.find()) {
                    match.appendReplacement(replaced, Matcher.quoteReplacement("URI=\"" + proxied(match.group(1), base, current) + "\""));
                }
                match.appendTail(replaced);
                out.append(replaced);
            } else {
                out.append(proxied(trimmed, base, current));
            }
            out.append('\n');
        }
        return out.toString().getBytes("UTF-8");
    }
}
