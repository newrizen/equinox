package io.github.equinoxnostr;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Baixa o texto de uma página do Rumble (o oEmbed ou a própria página) para achar o endereço do player incorporado,
 * e a lista de vídeos de uma playlist do YouTube (feed RSS ou InnerTube, por POST).
 * A WebView não pode fazer isso por conta do CORS; por isso o Android busca, e só em rumble.com e youtube.com.
 */
final class PageFetch {
    private static final int LIMIT = 600 * 1024;

    private PageFetch() {
    }

    static boolean allowed(URL url) {
        String host = url.getHost();
        return "https".equals(url.getProtocol()) && url.getUserInfo() == null
                && ("rumble.com".equals(host) || "www.rumble.com".equals(host)
                || "youtube.com".equals(host) || "www.youtube.com".equals(host));
    }

    static String get(String address) throws IOException {
        return request(address, null);
    }

    static String post(String address, String body) throws IOException {
        return request(address, body);
    }

    private static String request(String address, String body) throws IOException {
        URL url = new URL(address);
        for (int hop = 0; hop < 4; hop++) {
            if (!allowed(url)) {
                throw new IOException("host not allowed");
            }
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(12000);
            connection.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36");
            connection.setRequestProperty("Accept", "application/json,text/html;q=0.9,*/*;q=0.5");
            try {
                if (body != null) {
                    byte[] bytes = body.getBytes("UTF-8");
                    connection.setRequestMethod("POST");
                    connection.setDoOutput(true);
                    connection.setRequestProperty("Content-Type", "application/json");
                    connection.setFixedLengthStreamingMode(bytes.length);
                    java.io.OutputStream sink = connection.getOutputStream();
                    try {
                        sink.write(bytes);
                    } finally {
                        sink.close();
                    }
                }
                int status = connection.getResponseCode();
                if (body == null && status >= 300 && status < 400) {
                    String next = connection.getHeaderField("Location");
                    if (next == null) {
                        throw new IOException("redirect without location");
                    }
                    url = new URL(url, next);
                    continue;
                }
                if (status < 200 || status >= 300) {
                    throw new IOException("status " + status);
                }
                InputStream in = connection.getInputStream();
                try {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] buffer = new byte[8192];
                    int count;
                    while ((count = in.read(buffer)) != -1 && out.size() < LIMIT) {
                        out.write(buffer, 0, count);
                    }
                    return out.toString("UTF-8");
                } finally {
                    in.close();
                }
            } finally {
                connection.disconnect();
            }
        }
        throw new IOException("too many redirects");
    }
}
