package io.github.equinoxnostr;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.util.Base64;
import java.util.LinkedHashMap;

/** Roda o MediaTransport fora do Android, para test/transport.test.mjs. */
public final class TransportHarness {
    private static MediaTransport.Source source(final String path) {
        return new MediaTransport.Source() {
            @Override
            public InputStream open() throws IOException {
                return new FileInputStream(path);
            }
        };
    }

    private static String encode(String text) throws IOException {
        return Base64.getEncoder().encodeToString(text.getBytes("UTF-8"));
    }

    private static final MediaTransport.Progress QUIET = new MediaTransport.Progress() {
        @Override
        public void at(double fraction) {
        }
    };

    /**
     * digest ARQUIVO
     * check MÉTODO ENDEREÇO temArquivo
     * header NOME VALOR
     * send MÉTODO ENDEREÇO ARQUIVO|- TIPO|- campos(k=v&k=v, vazio ou -) campoDoArquivo [nome valor]...
     */
    public static void main(String[] args) throws Exception {
        try {
            if ("digest".equals(args[0])) {
                MediaTransport.Digest digest = MediaTransport.digest(source(args[1]),
                        new File(args[1]).length(), QUIET, new MediaTransport.Job());
                System.out.println(digest.sha256 + " " + digest.size);
            } else if ("check".equals(args[0])) {
                MediaTransport.check(args[1], args[2], Boolean.parseBoolean(args[3]));
                System.out.println("allowed");
            } else if ("header".equals(args[0])) {
                MediaTransport.header(new MediaTransport.Request(), args[1], args[2]);
                System.out.println("allowed");
            } else {
                MediaTransport.Request request = new MediaTransport.Request();
                request.method = args[1];
                request.url = new URL(args[2]);
                if (!"-".equals(args[3])) {
                    request.file = source(args[3]);
                    request.size = new File(args[3]).length();
                    request.fileName = new File(args[3]).getName();
                    request.mime = args[4];
                }
                if (!"-".equals(args[5])) {
                    request.fields = new LinkedHashMap<String, String>();
                    for (String pair : args[5].split("&")) {
                        if (pair.isEmpty()) {
                            continue;
                        }
                        request.fields.put(pair.split("=")[0], pair.split("=", 2)[1]);
                    }
                }
                request.fileField = args[6];
                for (int i = 7; i + 1 < args.length; i += 2) {
                    MediaTransport.header(request, args[i], args[i + 1]);
                }
                MediaTransport.Reply reply = MediaTransport.send(request, QUIET, new MediaTransport.Job());
                System.out.println("reply " + reply.status + " ." + encode(reply.reason) + " ." + encode(reply.text));
            }
        } catch (MediaTransport.Failure failure) {
            System.out.println("failure " + failure.code + " " + failure.percent + " ." + encode(failure.getMessage()));
        }
    }
}
