package io.github.equinoxnostr;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.MalformedURLException;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.security.SecureRandom;
import java.security.cert.X509Certificate;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import javax.xml.parsers.DocumentBuilderFactory;

import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;
import org.xml.sax.InputSource;

/**
 * Transmissão para a TV, sem o SDK do Google: Chromecast (protocolo Cast V2) e
 * aparelhos DLNA/UPnP (SSDP + SOAP).
 *
 * Só usa classes do Java, para poder ser testada fora do Android (test/java). Este código
 * só conversa com endereços da rede local: a interface não consegue usá-lo contra a internet.
 */
final class CastTransport {
    static final String HEARTBEAT = "urn:x-cast:com.google.cast.tp.heartbeat";
    private static final int MAX_FRAME = 256 * 1024;
    private static final Pattern LITERAL = Pattern.compile("[0-9a-fA-F:.]{2,45}(%[A-Za-z0-9_.-]{1,16})?");

    /** Só os testes aceitam 127.0.0.1. */
    static boolean allowLoopback = false;

    private CastTransport() {
    }

    /** Aceita somente endereços IP literais da rede local (nunca nomes: nada de DNS, nada de internet). */
    static InetAddress local(String host) throws IOException {
        if (host == null || !LITERAL.matcher(host).matches()) {
            throw new IOException("not a local address");
        }
        InetAddress address = InetAddress.getByName(host);
        if (!(address.isSiteLocalAddress() || address.isLinkLocalAddress()
                || (allowLoopback && address.isLoopbackAddress()))) {
            throw new IOException("not a local address");
        }
        return address;
    }

    // ---------- Cast V2 ----------

    static final class Message {
        final String source;
        final String destination;
        final String namespace;
        final String payload;

        Message(String source, String destination, String namespace, String payload) {
            this.source = source;
            this.destination = destination;
            this.namespace = namespace;
            this.payload = payload;
        }
    }

    private static void varint(ByteArrayOutputStream out, long value) {
        while (value > 127) {
            out.write((int) ((value & 127) | 128));
            value >>>= 7;
        }
        out.write((int) value);
    }

    private static void text(ByteArrayOutputStream out, int field, String value) throws IOException {
        byte[] bytes = value.getBytes("UTF-8");
        varint(out, (field << 3) | 2);
        varint(out, bytes.length);
        out.write(bytes);
    }

    /** CastMessage em protobuf, sem o prefixo de 4 bytes com o tamanho. */
    static byte[] encode(String source, String destination, String namespace, String payload) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        varint(out, 1 << 3);       // protocol_version = CASTV2_1_0
        varint(out, 0);
        text(out, 2, source);
        text(out, 3, destination);
        text(out, 4, namespace);
        varint(out, 5 << 3);       // payload_type = STRING
        varint(out, 0);
        text(out, 6, payload);
        return out.toByteArray();
    }

    private static final class Cursor {
        final byte[] data;
        int at;

        Cursor(byte[] data) {
            this.data = data;
        }

        long varint() throws IOException {
            long value = 0;
            for (int shift = 0; shift < 64; shift += 7) {
                if (at >= data.length) {
                    throw new IOException("truncated message");
                }
                int b = data[at++] & 0xff;
                value |= (long) (b & 127) << shift;
                if ((b & 128) == 0) {
                    return value;
                }
            }
            throw new IOException("bad varint");
        }

        byte[] bytes() throws IOException {
            long length = varint();
            if (length < 0 || length > data.length - at) {
                throw new IOException("truncated message");
            }
            byte[] out = new byte[(int) length];
            System.arraycopy(data, at, out, 0, out.length);
            at += out.length;
            return out;
        }
    }

    /** null quando a mensagem é binária (nunca usamos). */
    static Message decode(byte[] body) throws IOException {
        Cursor in = new Cursor(body);
        String source = "";
        String destination = "";
        String namespace = "";
        String payload = null;
        while (in.at < body.length) {
            long tag = in.varint();
            int field = (int) (tag >>> 3);
            int wire = (int) (tag & 7);
            if (wire == 2) {
                byte[] value = in.bytes();
                String string = new String(value, "UTF-8");
                if (field == 2) {
                    source = string;
                } else if (field == 3) {
                    destination = string;
                } else if (field == 4) {
                    namespace = string;
                } else if (field == 6) {
                    payload = string;
                }
            } else if (wire == 0) {
                in.varint();
            } else if (wire == 1) {
                in.at += 8;
            } else if (wire == 5) {
                in.at += 4;
            } else {
                throw new IOException("bad wire type");
            }
        }
        return payload == null ? null : new Message(source, destination, namespace, payload);
    }

    interface Listener {
        void message(Message message);

        void closed(String reason);
    }

    private static SSLContext trustAll() throws IOException {
        try {
            // Cada Chromecast tem um certificado próprio, que nenhuma autoridade assina: não há
            // o que verificar. Por isso só endereços da rede local chegam até aqui (local()).
            TrustManager[] managers = new TrustManager[] {new X509TrustManager() {
                @Override
                public void checkClientTrusted(X509Certificate[] chain, String type) {
                }

                @Override
                public void checkServerTrusted(X509Certificate[] chain, String type) {
                }

                @Override
                public X509Certificate[] getAcceptedIssuers() {
                    return new X509Certificate[0];
                }
            }};
            SSLContext context = SSLContext.getInstance("TLS");
            context.init(null, managers, new SecureRandom());
            return context;
        } catch (java.security.GeneralSecurityException error) {
            throw new IOException(error);
        }
    }

    /** Conexão com um Chromecast: lê mensagens, responde ao PING e mantém o PING de volta. */
    static final class Link {
        private final Socket socket;
        private final OutputStream out;
        private final Listener listener;
        private volatile boolean closed;

        Link(String host, int port, Listener listener) throws IOException {
            InetAddress address = local(host);
            if (port < 1 || port > 65535) {
                throw new IOException("bad port");
            }
            Socket plain = new Socket();
            plain.connect(new InetSocketAddress(address, port), 6000);
            SSLSocket tls = (SSLSocket) trustAll().getSocketFactory().createSocket(plain, host, port, true);
            tls.setSoTimeout(15000);
            tls.startHandshake();
            this.socket = tls;
            this.out = tls.getOutputStream();
            this.listener = listener;
        }

        void start() {
            Thread reader = new Thread(new Runnable() {
                @Override
                public void run() {
                    read();
                }
            }, "cast-read");
            reader.setDaemon(true);
            reader.start();
            Thread beat = new Thread(new Runnable() {
                @Override
                public void run() {
                    beat();
                }
            }, "cast-beat");
            beat.setDaemon(true);
            beat.start();
        }

        synchronized void send(String source, String destination, String namespace, String payload) throws IOException {
            if (closed) {
                throw new IOException("closed");
            }
            byte[] body = encode(source, destination, namespace, payload);
            if (body.length > MAX_FRAME) {
                throw new IOException("message too large");
            }
            byte[] frame = new byte[body.length + 4];
            frame[0] = (byte) (body.length >>> 24);
            frame[1] = (byte) (body.length >>> 16);
            frame[2] = (byte) (body.length >>> 8);
            frame[3] = (byte) body.length;
            System.arraycopy(body, 0, frame, 4, body.length);
            out.write(frame);
            out.flush();
        }

        private void read() {
            String reason = "closed";
            try {
                DataInputStream in = new DataInputStream(socket.getInputStream());
                while (!closed) {
                    int length = in.readInt();
                    if (length < 0 || length > MAX_FRAME) {
                        throw new IOException("bad frame");
                    }
                    byte[] body = new byte[length];
                    in.readFully(body);
                    Message message = decode(body);
                    if (message == null) {
                        continue;
                    }
                    if (HEARTBEAT.equals(message.namespace)) {
                        if (message.payload.contains("\"PING\"")) {
                            send(message.destination, message.source, HEARTBEAT, "{\"type\":\"PONG\"}");
                        }
                        continue;
                    }
                    listener.message(message);
                }
            } catch (SocketTimeoutException error) {
                reason = "timeout";
            } catch (IOException error) {
                reason = closed ? "closed" : "network";
            }
            close();
            listener.closed(reason);
        }

        private void beat() {
            try {
                while (!closed) {
                    Thread.sleep(5000);
                    if (closed) {
                        return;
                    }
                    send("sender-0", "receiver-0", HEARTBEAT, "{\"type\":\"PING\"}");
                }
            } catch (InterruptedException ignored) {
                // Encerrando.
            } catch (IOException ignored) {
                // A thread de leitura percebe a queda e avisa.
            }
        }

        void close() {
            if (closed) {
                return;
            }
            closed = true;
            try {
                socket.close();
            } catch (IOException ignored) {
                // Já fechado.
            }
        }
    }

    // ---------- DLNA / UPnP ----------

    static final class Renderer {
        final String name;
        final String control;

        Renderer(String name, String control) {
            this.name = name;
            this.control = control;
        }
    }

    /** Endereço do controle de volume (RenderingControl) de cada TV, guardado ao descrevê-la: AVTransport -> RenderingControl. */
    private static final java.util.Map<String, String> RENDERING = new java.util.concurrent.ConcurrentHashMap<String, String>();

    interface Found {
        void renderer(Renderer renderer);
    }

    /** Deixa o Android amarrar o socket à rede Wi-Fi (sem isso, com dados móveis ligados a busca pode sair pelo lado errado). */
    interface Binder {
        void bind(DatagramSocket socket) throws IOException;
    }

    private static final String[] SEARCH_TARGETS = {
        "urn:schemas-upnp-org:device:MediaRenderer:1",
        "urn:schemas-upnp-org:service:AVTransport:1",
        "ssdp:all",
    };

    static Set<String> ssdp(InetAddress group, int port, int millis) throws IOException {
        return ssdp(group, port, millis, null);
    }

    /** M-SEARCH por reprodutores de mídia; devolve os endereços dos documentos de descrição. */
    static Set<String> ssdp(InetAddress group, int port, int millis, Binder binder) throws IOException {
        Set<String> locations = new LinkedHashSet<String>();
        DatagramSocket socket = new DatagramSocket();
        try {
            if (binder != null) {
                try {
                    binder.bind(socket);
                } catch (IOException ignored) {
                    // Sem a amarra, a busca ainda tenta pelo caminho padrão.
                }
            }
            // Alguns aparelhos só respondem a um dos alvos, e outros perdem o primeiro pacote: tudo é enviado duas vezes.
            for (int round = 0; round < 2; round++) {
                for (String target : SEARCH_TARGETS) {
                    String request = "M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\n"
                            + "ST: " + target + "\r\nUSER-AGENT: Equinox\r\n\r\n";
                    byte[] data = request.getBytes("US-ASCII");
                    try {
                        socket.send(new DatagramPacket(data, data.length, group, port));
                    } catch (IOException ignored) {
                        // Esse alvo não saiu; os outros ainda podem sair.
                    }
                }
                if (round == 0) {
                    try {
                        Thread.sleep(200);
                    } catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                        break;
                    }
                }
            }
            long until = System.currentTimeMillis() + millis;
            byte[] buffer = new byte[4096];
            while (true) {
                long left = until - System.currentTimeMillis();
                if (left <= 0) {
                    break;
                }
                socket.setSoTimeout((int) left);
                DatagramPacket packet = new DatagramPacket(buffer, buffer.length);
                try {
                    socket.receive(packet);
                } catch (SocketTimeoutException done) {
                    break;
                }
                String text = new String(packet.getData(), 0, packet.getLength(), "ISO-8859-1");
                Matcher match = Pattern.compile("(?im)^location:\\s*(\\S+)").matcher(text);
                if (match.find() && locations.size() < 96) {
                    locations.add(match.group(1));
                }
            }
        } finally {
            socket.close();
        }
        return locations;
    }

    static final class Http {
        final int status;
        final String body;

        Http(int status, String body) {
            this.status = status;
            this.body = body;
        }
    }

    /**
     * HTTP/1.1 simples sobre Socket. O Android bloqueia texto puro (http) no HttpURLConnection
     * (usesCleartextTraffic=false), e aparelhos DLNA só falam http na rede local.
     */
    static Http http(String method, URL url, String[] headers, String body) throws IOException {
        return http(method, url, headers, body, 8000);
    }

    static Http http(String method, URL url, String[] headers, String body, int readMillis) throws IOException {
        if (!"http".equals(url.getProtocol())) {
            throw new IOException("http only");
        }
        InetAddress address = local(url.getHost());
        int port = url.getPort() < 0 ? 80 : url.getPort();
        Socket socket = new Socket();
        try {
            socket.connect(new InetSocketAddress(address, port), 5000);
            socket.setSoTimeout(readMillis);
            byte[] payload = body == null ? new byte[0] : body.getBytes("UTF-8");
            StringBuilder head = new StringBuilder();
            String path = url.getFile().isEmpty() ? "/" : url.getFile();
            head.append(method).append(' ').append(path).append(" HTTP/1.1\r\nHost: ").append(url.getHost())
                    .append(':').append(port).append("\r\nConnection: close\r\nUser-Agent: Equinox\r\n");
            for (String header : headers) {
                head.append(header).append("\r\n");
            }
            if (body != null) {
                head.append("Content-Length: ").append(payload.length).append("\r\n");
            }
            head.append("\r\n");
            OutputStream out = socket.getOutputStream();
            out.write(head.toString().getBytes("UTF-8"));
            out.write(payload);
            out.flush();

            InputStream in = socket.getInputStream();
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            int count;
            while (all.size() < 512 * 1024 && (count = in.read(buffer)) != -1) {
                all.write(buffer, 0, count);
            }
            String raw = all.toString("UTF-8");
            int split = raw.indexOf("\r\n\r\n");
            if (split < 0 || !raw.startsWith("HTTP/1.")) {
                throw new IOException("invalid HTTP reply");
            }
            String headerText = raw.substring(0, split);
            int status = Integer.parseInt(headerText.substring(9, 12));
            String content = raw.substring(split + 4);
            if (headerText.toLowerCase(Locale.ROOT).contains("transfer-encoding: chunked")) {
                content = unchunk(content);
            }
            return new Http(status, content);
        } catch (NumberFormatException error) {
            throw new IOException("invalid HTTP reply");
        } catch (IndexOutOfBoundsException error) {
            throw new IOException("invalid HTTP reply");
        } finally {
            socket.close();
        }
    }

    private static String unchunk(String raw) {
        StringBuilder out = new StringBuilder();
        int at = 0;
        while (at < raw.length()) {
            int eol = raw.indexOf("\r\n", at);
            if (eol < 0) {
                break;
            }
            int size;
            try {
                size = Integer.parseInt(raw.substring(at, eol).split(";")[0].trim(), 16);
            } catch (NumberFormatException error) {
                break;
            }
            if (size == 0 || eol + 2 + size > raw.length()) {
                break;
            }
            out.append(raw, eol + 2, eol + 2 + size);
            at = eol + 2 + size + 2;
        }
        return out.toString();
    }

    private static String first(Element parent, String tag) {
        NodeList nodes = parent.getElementsByTagName(tag);
        return nodes.getLength() == 0 ? null : nodes.item(0).getTextContent().trim();
    }

    /** Lê o documento de descrição do aparelho; null se não é um reprodutor com AVTransport. */
    static Renderer describe(String location) {
        try {
            URL url = new URL(location);
            Http reply = http("GET", url, new String[0], null);
            if (reply.status != 200 || reply.body.toUpperCase(Locale.ROOT).contains("<!DOCTYPE")) {
                return null;
            }
            DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
            Document document = factory.newDocumentBuilder().parse(new InputSource(new java.io.StringReader(reply.body)));
            Element root = document.getDocumentElement();
            String name = first(root, "friendlyName");
            NodeList services = root.getElementsByTagName("service");
            String rendering = null;
            for (int i = 0; i < services.getLength(); i++) {
                Element service = (Element) services.item(i);
                String type = first(service, "serviceType");
                String control = first(service, "controlURL");
                if (type != null && control != null && type.startsWith("urn:schemas-upnp-org:service:RenderingControl:")) {
                    URL volume = new URL(url, control);
                    if ("http".equals(volume.getProtocol()) && volume.getHost().equals(url.getHost())) {
                        rendering = volume.toString();
                    }
                }
            }
            for (int i = 0; i < services.getLength(); i++) {
                Element service = (Element) services.item(i);
                String type = first(service, "serviceType");
                String control = first(service, "controlURL");
                if (type != null && control != null && type.startsWith("urn:schemas-upnp-org:service:AVTransport:")) {
                    URL resolved = new URL(url, control);
                    // O controle fica no mesmo aparelho que respondeu à busca.
                    if (!"http".equals(resolved.getProtocol()) || !resolved.getHost().equals(url.getHost())) {
                        return null;
                    }
                    if (rendering != null) {
                        RENDERING.put(resolved.toString(), rendering);
                    }
                    return new Renderer(name == null || name.isEmpty() ? url.getHost() : name, resolved.toString());
                }
            }
            return null;
        } catch (MalformedURLException error) {
            return null;
        } catch (IOException error) {
            return null;
        } catch (javax.xml.parsers.ParserConfigurationException error) {
            return null;
        } catch (org.xml.sax.SAXException error) {
            return null;
        } catch (RuntimeException error) {
            return null;
        }
    }

    static String escape(String value) {
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")
                .replace("'", "&apos;");
    }

    private static String clock(double seconds) {
        long total = (long) Math.max(0, seconds);
        return String.format(Locale.ROOT, "%d:%02d:%02d", total / 3600, (total / 60) % 60, total % 60);
    }

    static String dlnaMime(String mime) {
        return "application/x-mpegurl".equalsIgnoreCase(mime) ? "application/vnd.apple.mpegurl" : mime;
    }

    private static final String SERVICE = "urn:schemas-upnp-org:service:AVTransport:1";

    private static Http soap(String control, String name, String args, int readMillis) throws IOException {
        return soap(SERVICE, control, name, args, readMillis);
    }

    private static final String RENDERING_SERVICE = "urn:schemas-upnp-org:service:RenderingControl:1";

    private static Http soap(String service, String control, String name, String args, int readMillis) throws IOException {
        String envelope = "<?xml version=\"1.0\" encoding=\"utf-8\"?><s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\""
                + " s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\"><s:Body><u:" + name + " xmlns:u=\"" + service
                + "\">" + args + "</u:" + name + "></s:Body></s:Envelope>";
        return http("POST", new URL(control), new String[] {
            "Content-Type: text/xml; charset=\"utf-8\"", "SOAPACTION: \"" + service + "#" + name + "\""}, envelope, readMillis);
    }

    /** O código de erro UPnP de uma resposta de falha (701 = transição não permitida, 714 = formato não aceito...), ou 0. */
    static int fault(Http reply) {
        Matcher match = Pattern.compile("<(?:[A-Za-z0-9]+:)?errorCode>\\s*(\\d{1,5})\\s*<").matcher(reply.body);
        return match.find() ? Integer.parseInt(match.group(1)) : 0;
    }

    private static String tag(String xml, String name) {
        Matcher match = Pattern.compile("<(?:[A-Za-z0-9]+:)?" + name + ">([^<]*)<").matcher(xml);
        return match.find() ? match.group(1).trim() : null;
    }

    /** "1:02:03" ou "0:00:05.500" em segundos; -1 quando o aparelho não informa ("NOT_IMPLEMENTED"). */
    static double seconds(String clock) {
        if (clock == null) {
            return -1;
        }
        String[] parts = clock.split(":");
        if (parts.length != 3) {
            return -1;
        }
        try {
            return Long.parseLong(parts[0].replace("+", "")) * 3600 + Long.parseLong(parts[1]) * 60 + Double.parseDouble(parts[2]);
        } catch (NumberFormatException error) {
            return -1;
        }
    }

    /** Posição, duração e estado de reprodução da TV: { tempo, duração, estado }. */
    static String[] info(String control) throws IOException {
        Http position = soap(control, "GetPositionInfo", "<InstanceID>0</InstanceID>", 8000);
        if (position.status < 200 || position.status >= 300) {
            throw new IOException("http " + position.status);
        }
        String state = null;
        try {
            Http transport = soap(control, "GetTransportInfo", "<InstanceID>0</InstanceID>", 8000);
            if (transport.status >= 200 && transport.status < 300) {
                state = tag(transport.body, "CurrentTransportState");
            }
        } catch (IOException ignored) {
            // Só a posição já serve.
        }
        return new String[] {String.valueOf(seconds(tag(position.body, "RelTime"))),
            String.valueOf(seconds(tag(position.body, "TrackDuration"))), state == null ? "" : state};
    }


    /** O controle de volume da TV: o descrito por ela, ou o do mesmo nome do AVTransport (o padrão da maioria). */
    static String renderingControl(String control) throws IOException {
        String known = RENDERING.get(control);
        if (known != null) {
            return known;
        }
        String guess = control.replace("AVTransport", "RenderingControl");
        if (guess.equals(control)) {
            throw new IOException("no volume control");
        }
        local(new URL(guess).getHost());
        return guess;
    }

    private static final String MASTER = "<InstanceID>0</InstanceID><Channel>Master</Channel>";

    /** Muda o volume da TV em `delta` pontos (0 a 100) e devolve a resposta do SetVolume. */
    static Http volume(String control, double delta) throws IOException {
        String rendering = renderingControl(control);
        Http current = soap(RENDERING_SERVICE, rendering, "GetVolume", MASTER, 8000);
        if (current.status < 200 || current.status >= 300) {
            return current;
        }
        String level = tag(current.body, "CurrentVolume");
        int now;
        try {
            now = level == null ? 0 : Integer.parseInt(level);
        } catch (NumberFormatException error) {
            now = 0;
        }
        int next = (int) Math.max(0, Math.min(100, now + Math.round(delta)));
        // Mexer no volume tira a TV do mudo, como no controle remoto.
        Http reply = soap(RENDERING_SERVICE, rendering, "SetVolume", MASTER + "<DesiredVolume>" + next + "</DesiredVolume>", 8000);
        if (reply.status >= 200 && reply.status < 300 && delta > 0) {
            try {
                soap(RENDERING_SERVICE, rendering, "SetMute", MASTER + "<DesiredMute>0</DesiredMute>", 8000);
                return new Http(reply.status, "unmuted");
            } catch (IOException ignored) {
                // Só o volume já serve.
            }
        }
        return reply;
    }

    /** Liga ou desliga o mudo da TV. */
    static Http mute(String control) throws IOException {
        String rendering = renderingControl(control);
        Http current = soap(RENDERING_SERVICE, rendering, "GetMute", MASTER, 8000);
        if (current.status < 200 || current.status >= 300) {
            return current;
        }
        boolean on = isMuted(current.body);
        Http reply = soap(RENDERING_SERVICE, rendering, "SetMute", MASTER + "<DesiredMute>" + (on ? 0 : 1) + "</DesiredMute>", 8000);
        return reply.status >= 200 && reply.status < 300 ? new Http(reply.status, on ? "unmuted" : "muted") : reply;
    }

    private static boolean isMuted(String body) {
        String muted = tag(body, "CurrentMute");
        return "1".equals(muted) || "true".equalsIgnoreCase(muted);
    }

    /** Pergunta se a TV está no mudo; o corpo da resposta é "muted" ou "unmuted". */
    static Http muteState(String control) throws IOException {
        Http current = soap(RENDERING_SERVICE, renderingControl(control), "GetMute", MASTER, 8000);
        return current.status >= 200 && current.status < 300 ? new Http(current.status, isMuted(current.body) ? "muted" : "unmuted") : current;
    }

    /**
     * Comando AVTransport. `uri`, `mime` e `title` valem para "load"; `seconds`, para "seek".
     * Só estas ações existem: a interface não escolhe o texto do pedido.
     */
    static Http command(String control, String action, String uri, String mime, String title, double seconds)
            throws IOException {
        String name;
        String args;
        int wait = 8000;
        if ("volume".equals(action)) {
            return volume(control, seconds);
        } else if ("mute".equals(action)) {
            return mute(control);
        } else if ("mute-state".equals(action)) {
            return muteState(control);
        }
        if ("load".equals(action)) {
            if (uri == null || !(uri.startsWith("https://") || uri.startsWith("http://")) || mime == null
                    || !mime.matches("[A-Za-z]+/[A-Za-z0-9.+-]{1,100}")) {
                throw new IOException("bad media");
            }
            if (uri.startsWith("http://")) {
                // Texto puro só para o servidor de entrega do próprio celular, na rede local (CastProxy).
                local(new URL(uri).getHost());
            }
            // OP=01: a TV pode pedir trechos (Range), o que permite avançar e voltar. CI=0: o arquivo não foi convertido.
            String didl = "<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\""
                    + " xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\">"
                    + "<item id=\"0\" parentID=\"-1\" restricted=\"1\"><dc:title>" + escape(title == null ? "" : title)
                    + "</dc:title><upnp:class>object.item.videoItem</upnp:class><res protocolInfo=\"http-get:*:" + dlnaMime(mime)
                    + ":DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000\">" + escape(uri)
                    + "</res></item></DIDL-Lite>";
            name = "SetAVTransportURI";
            args = "<InstanceID>0</InstanceID><CurrentURI>" + escape(uri) + "</CurrentURI><CurrentURIMetaData>"
                    + escape(didl) + "</CurrentURIMetaData>";
        } else if ("play".equals(action)) {
            name = "Play";
            args = "<InstanceID>0</InstanceID><Speed>1</Speed>";
            // Algumas TVs (LG) só confirmam o Play depois de abrir o vídeo e encher o buffer.
            wait = 30000;
        } else if ("pause".equals(action)) {
            name = "Pause";
            args = "<InstanceID>0</InstanceID>";
        } else if ("stop".equals(action)) {
            name = "Stop";
            args = "<InstanceID>0</InstanceID>";
        } else if ("seek".equals(action)) {
            name = "Seek";
            args = "<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>" + clock(seconds) + "</Target>";
        } else {
            throw new IOException("unknown action");
        }
        return soap(control, name, args, wait);
    }

}
