package io.github.equinoxnostr;

import java.net.InetAddress;
import java.net.URL;
import java.util.Base64;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** Roda o CastTransport fora do Android, para test/cast-transport.test.mjs. */
public final class CastHarness {
    private static String b64(String text) throws Exception {
        return Base64.getEncoder().encodeToString(text.getBytes("UTF-8"));
    }

    private static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder();
        for (byte b : bytes) {
            out.append(String.format("%02x", b & 0xff));
        }
        return out.toString();
    }

    public static void main(String[] args) throws Exception {
        String command = args[0];
        if ("local".equals(command)) {
            for (int i = 1; i < args.length; i++) {
                try {
                    CastTransport.local(args[i]);
                    System.out.println("ok");
                } catch (java.io.IOException error) {
                    System.out.println("recusado");
                }
            }
        } else if ("encode".equals(command)) {
            System.out.println(hex(CastTransport.encode(args[1], args[2], args[3], new String(Base64.getDecoder().decode(args[4]), "UTF-8"))));
        } else if ("decode".equals(command)) {
            byte[] body = new byte[args[1].length() / 2];
            for (int i = 0; i < body.length; i++) {
                body[i] = (byte) Integer.parseInt(args[1].substring(2 * i, 2 * i + 2), 16);
            }
            try {
                CastTransport.Message m = CastTransport.decode(body);
                System.out.println(m == null ? "binario" : m.source + " " + m.destination + " " + m.namespace + " " + b64(m.payload));
            } catch (java.io.IOException error) {
                System.out.println("invalida");
            }
        } else if ("link".equals(command)) {
            CastTransport.allowLoopback = true;
            final CountDownLatch closed = new CountDownLatch(1);
            final StringBuilder seen = new StringBuilder();
            CastTransport.Link link = new CastTransport.Link("127.0.0.1", Integer.parseInt(args[1]), new CastTransport.Listener() {
                @Override
                public void message(CastTransport.Message message) {
                    synchronized (seen) {
                        try {
                            seen.append(message.source).append(' ').append(message.namespace).append(' ')
                                    .append(b64(message.payload)).append('\n');
                        } catch (Exception ignored) {
                            // Não acontece.
                        }
                    }
                }

                @Override
                public void closed(String reason) {
                    synchronized (seen) {
                        seen.append("closed ").append(reason).append('\n');
                    }
                    closed.countDown();
                }
            });
            link.start();
            link.send("sender-0", "receiver-0", "urn:x-cast:com.google.cast.tp.connection", "{\"type\":\"CONNECT\"}");
            closed.await(6, TimeUnit.SECONDS);
            link.close();
            synchronized (seen) {
                System.out.print(seen);
            }
        } else if ("ssdp".equals(command)) {
            CastTransport.allowLoopback = true;
            Set<String> found = CastTransport.ssdp(InetAddress.getByName("127.0.0.1"), Integer.parseInt(args[1]), 1500);
            for (String location : found) {
                CastTransport.Renderer renderer = CastTransport.describe(location);
                System.out.println(renderer == null ? "sem-renderer" : renderer.name + " " + renderer.control);
            }
        } else if ("describe".equals(command)) {
            CastTransport.allowLoopback = true;
            CastTransport.Renderer renderer = CastTransport.describe(args[1]);
            System.out.println(renderer == null ? "sem-renderer" : renderer.name + " " + renderer.control);
        } else if ("info".equals(command)) {
            CastTransport.allowLoopback = true;
            try {
                System.out.println(String.join("|", CastTransport.info(args[1])));
            } catch (java.io.IOException error) {
                System.out.println("erro " + error.getMessage());
            }
        } else if ("fault".equals(command)) {
            CastTransport.allowLoopback = true;
            CastTransport.Http reply = CastTransport.command(args[1], args[2], args[3], args[4], "t", 0);
            System.out.println(reply.status + " " + CastTransport.fault(reply));
        } else if ("clock".equals(command)) {
            System.out.println(CastTransport.seconds(args[1]));
        } else if ("dlna".equals(command)) {
            CastTransport.allowLoopback = true;
            try {
                CastTransport.Http reply = CastTransport.command(args[1], args[2], args[3], args[4],
                        new String(Base64.getDecoder().decode(args[5]), "UTF-8"), Double.parseDouble(args[6]));
                System.out.println(reply.status);
            } catch (java.io.IOException error) {
                System.out.println("erro " + error.getMessage());
            }
        }
    }
}
