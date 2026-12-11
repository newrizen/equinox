package io.github.equinoxnostr;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;

/** Roda o CastProxy fora do Android, para test/cast-proxy.test.mjs. A "internet" é um servidor local em http. */
public final class ProxyHarness {
    private ProxyHarness() {
    }

    public static void main(String[] args) throws Exception {
        String command = args[0];
        if ("public".equals(command)) {
            for (int i = 1; i < args.length; i++) {
                System.out.println(CastProxy.isPublic(InetAddress.getByName(args[i])) ? "publico" : "bloqueado");
            }
        } else if ("guard".equals(command)) {
            try {
                CastProxy.guard(new URL(args[1]));
                System.out.println("ok");
            } catch (IOException error) {
                System.out.println(error.getMessage());
            }
        } else if ("serve".equals(command)) {
            CastTransport.allowLoopback = true;
            CastProxy.allowCleartext = true;
            CastProxy proxy = new CastProxy(new CastProxy.Upstream() {
                @Override
                public CastProxy.Reply open(String url, String range, String agent) throws IOException {
                    HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
                    connection.setRequestProperty("User-Agent", agent);
                    connection.setRequestProperty("Accept-Encoding", "identity");
                    if (range != null) {
                        connection.setRequestProperty("Range", range);
                    }
                    int status = connection.getResponseCode();
                    String ranges = connection.getHeaderField("Accept-Ranges");
                    return new CastProxy.Reply(status, connection.getContentType(), connection.getContentLengthLong(),
                            connection.getHeaderField("Content-Range"), status == 206 || ranges != null,
                            status >= 400 ? connection.getErrorStream() : connection.getInputStream(),
                            connection.getURL().toString(), connection);
                }
            });
            try {
                String served = proxy.serve(args[1], args[2], "127.0.0.1", "TestAgent/1");
                if (args.length > 3 && "strict".equals(args[3])) {
                    CastTransport.allowLoopback = false; // a partir daqui, 127.0.0.1 não é "rede local"
                }
                System.out.println(served);
                System.out.flush();
                while (System.in.read() != -1) {
                    // Fica de pé até o teste fechar a entrada.
                }
            } catch (IOException error) {
                System.out.println("erro " + error.getMessage());
            }
            proxy.stop();
        }
    }
}
