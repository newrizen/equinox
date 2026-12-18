package io.github.equinoxnostr;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;
import android.os.PowerManager;
import android.webkit.WebSettings;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Procura TVs e conversa com elas (Chromecast e DLNA). O protocolo mora em src/core/cast.js;
 * aqui ficam só os sockets, que a WebView não tem. Tudo volta à interface em window.__equinoxCast.
 */
final class CastService {
    private static final String CAST_TYPE = "_googlecast._tcp.";
    private static final int SCAN_MILLIS = 9000;

    private final MainActivity activity;
    private final Map<String, CastTransport.Link> links = new HashMap<String, CastTransport.Link>();
    private final List<NsdServiceInfo> resolveQueue = new ArrayList<NsdServiceInfo>();
    private boolean resolving;
    private NsdManager nsd;
    private NsdManager.DiscoveryListener discovery;
    private WifiManager.MulticastLock lock;
    private volatile String scanning;
    private int resolveAttempt;
    private final CastProxy proxy = new CastProxy(new CastProxy.Web());
    private PowerManager.WakeLock wake;
    private WifiManager.WifiLock wifiLock;

    CastService(MainActivity activity) {
        this.activity = activity;
    }

    private void emit(JSONObject message) {
        activity.runScript("window.__equinoxCast && window.__equinoxCast(" + message + ")");
    }

    private void event(String id, String name, String key, Object value) {
        try {
            JSONObject message = new JSONObject().put("id", id).put("event", name);
            if (key != null) {
                message.put(key, value);
            }
            emit(message);
        } catch (JSONException ignored) {
            // Chaves fixas: não acontece.
        }
    }

    // ---------- Busca ----------

    synchronized void scan(final String id) {
        stopScan();
        scanning = id;
        try {
            WifiManager wifi = (WifiManager) activity.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wifi != null) {
                lock = wifi.createMulticastLock("equinox-cast");
                lock.setReferenceCounted(false);
                lock.acquire();
            }
        } catch (RuntimeException ignored) {
            // Sem a trava, a busca ainda acha o que responder direto.
        }
        startChromecastSearch(id);
        Thread dlna = new Thread(new Runnable() {
            @Override
            public void run() {
                searchDlna(id);
            }
        }, "cast-dlna-scan");
        dlna.setDaemon(true);
        dlna.start();
        Thread timer = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    Thread.sleep(SCAN_MILLIS);
                } catch (InterruptedException ignored) {
                    return;
                }
                if (id.equals(scanning)) {
                    stopScan();
                    event(id, "done", null, null);
                }
            }
        }, "cast-scan-timer");
        timer.setDaemon(true);
        timer.start();
    }

    synchronized void stopScan() {
        scanning = null;
        if (nsd != null && discovery != null) {
            try {
                nsd.stopServiceDiscovery(discovery);
            } catch (RuntimeException ignored) {
                // Já parada.
            }
        }
        discovery = null;
        synchronized (resolveQueue) {
            resolveQueue.clear();
        }
        if (lock != null && lock.isHeld()) {
            lock.release();
        }
    }

    private void startChromecastSearch(final String id) {
        try {
            nsd = (NsdManager) activity.getApplicationContext().getSystemService(Context.NSD_SERVICE);
            discovery = new NsdManager.DiscoveryListener() {
                @Override
                public void onDiscoveryStarted(String type) {
                }

                @Override
                public void onServiceFound(NsdServiceInfo info) {
                    synchronized (resolveQueue) {
                        resolveQueue.add(info);
                    }
                    resolveNext(id);
                }

                @Override
                public void onServiceLost(NsdServiceInfo info) {
                }

                @Override
                public void onDiscoveryStopped(String type) {
                }

                @Override
                public void onStartDiscoveryFailed(String type, int code) {
                }

                @Override
                public void onStopDiscoveryFailed(String type, int code) {
                }
            };
            nsd.discoverServices(CAST_TYPE, NsdManager.PROTOCOL_DNS_SD, discovery);
        } catch (RuntimeException error) {
            discovery = null;
        }
    }

    /** O NsdManager resolve um serviço por vez. */
    private void resolveNext(final String id) {
        NsdServiceInfo next;
        final int attempt;
        synchronized (resolveQueue) {
            if (resolving || resolveQueue.isEmpty() || nsd == null) {
                return;
            }
            resolving = true;
            attempt = ++resolveAttempt;
            next = resolveQueue.remove(0);
        }
        // O NsdManager de alguns aparelhos às vezes nunca chama de volta: sem isto, uma resolução presa
        // travaria a fila e as outras TVs nunca apareceriam.
        Thread watchdog = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    Thread.sleep(5000);
                } catch (InterruptedException ignored) {
                    return;
                }
                synchronized (resolveQueue) {
                    if (!resolving || attempt != resolveAttempt) {
                        return;
                    }
                    resolving = false;
                }
                resolveNext(id);
            }
        }, "cast-resolve-watchdog");
        watchdog.setDaemon(true);
        watchdog.start();
        try {
            nsd.resolveService(next, new NsdManager.ResolveListener() {
                @Override
                public void onResolveFailed(NsdServiceInfo info, int code) {
                    done();
                }

                @Override
                public void onServiceResolved(NsdServiceInfo info) {
                    try {
                        InetAddress host = info.getHost();
                        if (host != null && id.equals(scanning)) {
                            String name = info.getServiceName();
                            byte[] friendly = info.getAttributes().get("fn");
                            if (friendly != null && friendly.length > 0) {
                                name = new String(friendly, "UTF-8");
                            }
                            String address = host.getHostAddress();
                            CastTransport.local(address);
                            JSONObject device = new JSONObject().put("kind", "cast").put("name", name)
                                    .put("host", address).put("port", info.getPort())
                                    .put("key", "cast:" + address + ":" + info.getPort());
                            event(id, "device", "device", device);
                        }
                    } catch (IOException ignored) {
                        // Fora da rede local: ignorado.
                    } catch (JSONException ignored) {
                        // Chaves fixas.
                    } finally {
                        done();
                    }
                }

                private void done() {
                    synchronized (resolveQueue) {
                        if (attempt != resolveAttempt) {
                            return;
                        }
                        resolving = false;
                    }
                    resolveNext(id);
                }
            });
        } catch (RuntimeException error) {
            synchronized (resolveQueue) {
                resolving = false;
            }
        }
    }

    /** Amarra o socket da busca à rede Wi-Fi: com dados móveis ligados, o multicast pode sair pela interface errada. */
    private CastTransport.Binder wifiBinder() {
        return new CastTransport.Binder() {
            @Override
            @SuppressWarnings("deprecation")
            public void bind(DatagramSocket socket) throws IOException {
                try {
                    ConnectivityManager connectivity = (ConnectivityManager) activity.getApplicationContext()
                            .getSystemService(Context.CONNECTIVITY_SERVICE);
                    if (connectivity == null) {
                        return;
                    }
                    for (Network network : connectivity.getAllNetworks()) {
                        NetworkCapabilities capabilities = connectivity.getNetworkCapabilities(network);
                        if (capabilities != null && capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                            network.bindSocket(socket);
                            return;
                        }
                    }
                } catch (SecurityException error) {
                    throw new IOException("no network access");
                }
            }
        };
    }

    private void searchDlna(final String id) {
        try {
            Set<String> locations = CastTransport.ssdp(InetAddress.getByName("239.255.255.250"), 1900, 5000, wifiBinder());
            // As descrições são pedidas em paralelo: um aparelho lento (ou que não é de mídia) não segura os outros.
            ExecutorService describers = Executors.newFixedThreadPool(8);
            for (final String location : locations) {
                describers.execute(new Runnable() {
                    @Override
                    public void run() {
                        if (!id.equals(scanning)) {
                            return;
                        }
                        CastTransport.Renderer renderer = CastTransport.describe(location);
                        if (renderer != null && id.equals(scanning)) {
                            try {
                                JSONObject device = new JSONObject().put("kind", "dlna").put("name", renderer.name)
                                        .put("control", renderer.control).put("key", "dlna:" + renderer.control);
                                event(id, "device", "device", device);
                            } catch (JSONException ignored) {
                                // Chaves fixas.
                            }
                        }
                    }
                });
            }
            describers.shutdown();
        } catch (IOException ignored) {
            // Sem rede ou sem multicast: só o Chromecast aparece.
        }
    }

    // ---------- Chromecast ----------

    void open(final String id, final String host, final int port) {
        Thread thread = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    CastTransport.Link link = new CastTransport.Link(host, port, new CastTransport.Listener() {
                        @Override
                        public void message(CastTransport.Message message) {
                            try {
                                emit(new JSONObject().put("id", id).put("event", "message")
                                        .put("source", message.source).put("destination", message.destination)
                                        .put("namespace", message.namespace).put("payload", message.payload));
                            } catch (JSONException ignored) {
                                // Chaves fixas.
                            }
                        }

                        @Override
                        public void closed(String reason) {
                            synchronized (links) {
                                links.remove(id);
                            }
                            event(id, "closed", "reason", reason);
                        }
                    });
                    CastTransport.Link old;
                    synchronized (links) {
                        old = links.put(id, link);
                    }
                    if (old != null) {
                        old.close();
                    }
                    link.start();
                    event(id, "open", null, null);
                } catch (IOException error) {
                    event(id, "closed", "reason", "connect");
                }
            }
        }, "cast-open");
        thread.setDaemon(true);
        thread.start();
    }

    void send(final String id, final String source, final String destination, final String namespace, final String payload) {
        final CastTransport.Link link;
        synchronized (links) {
            link = links.get(id);
        }
        if (link == null) {
            event(id, "closed", "reason", "closed");
            return;
        }
        // A rede não pode ser usada na thread da interface.
        Thread thread = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    link.send(source, destination, namespace, payload);
                } catch (IOException error) {
                    link.close();
                }
            }
        }, "cast-send");
        thread.setDaemon(true);
        thread.start();
    }

    void close(String id) {
        CastTransport.Link link;
        synchronized (links) {
            link = links.remove(id);
        }
        if (link != null) {
            link.close();
        }
    }

    void closeAll() {
        stopScan();
        unserve();
        List<CastTransport.Link> open;
        synchronized (links) {
            open = new ArrayList<CastTransport.Link>(links.values());
            links.clear();
        }
        for (CastTransport.Link link : open) {
            link.close();
        }
    }

    // ---------- Entrega do vídeo (celular → TV) ----------

    /**
     * Prepara a entrega: o celular busca a fonte e a serve na rede local. Responde "served" com o
     * endereço que a TV deve abrir, ou "failed" com o motivo (wifi, source, network).
     */
    void serve(final String id, final String url, final String mime, final String host) {
        Thread thread = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    String served = proxy.serve(url, mime, host, WebSettings.getDefaultUserAgent(activity));
                    hold();
                    emit(new JSONObject().put("id", id).put("event", "served").put("url", served).put("mime", mime));
                } catch (IOException error) {
                    String reason = String.valueOf(error.getMessage());
                    event(id, "failed", "reason", reason.startsWith("wifi") ? "wifi" : (reason.startsWith("source") ? reason : "network"));
                } catch (JSONException ignored) {
                    // Chaves fixas.
                } catch (RuntimeException error) {
                    event(id, "failed", "reason", "network");
                }
            }
        }, "cast-serve");
        thread.setDaemon(true);
        thread.start();
    }

    void unserve() {
        proxy.stop();
        synchronized (this) {
            if (wake != null && wake.isHeld()) {
                wake.release();
            }
            if (wifiLock != null && wifiLock.isHeld()) {
                wifiLock.release();
            }
        }
    }

    /** Com a tela apagada, o Wi-Fi e o processador não podem dormir enquanto a TV puxa o vídeo. */
    @SuppressWarnings("deprecation")
    private synchronized void hold() {
        try {
            PowerManager power = (PowerManager) activity.getApplicationContext().getSystemService(Context.POWER_SERVICE);
            if (power != null) {
                if (wake == null) {
                    wake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "equinox:cast");
                    wake.setReferenceCounted(false);
                }
                if (!wake.isHeld()) {
                    wake.acquire(6 * 60 * 60 * 1000L);
                }
            }
            WifiManager wifi = (WifiManager) activity.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wifi != null) {
                if (wifiLock == null) {
                    wifiLock = wifi.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "equinox-cast-stream");
                    wifiLock.setReferenceCounted(false);
                }
                if (!wifiLock.isHeld()) {
                    wifiLock.acquire();
                }
            }
        } catch (RuntimeException ignored) {
            // Sem as travas a entrega ainda funciona com a tela ligada.
        }
    }

    // ---------- DLNA ----------

    void dlna(final String id, final String control, final String action, final String uri, final String mime,
            final String title, final double seconds) {
        Thread thread = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    if ("info".equals(action)) {
                        String[] info = CastTransport.info(control);
                        emit(new JSONObject().put("id", id).put("event", "reply").put("ok", true).put("status", 200)
                                .put("time", Double.parseDouble(info[0])).put("duration", Double.parseDouble(info[1]))
                                .put("state", info[2]));
                        return;
                    }
                    CastTransport.Http reply = CastTransport.command(control, action, uri, mime, title, seconds);
                    boolean ok = reply.status >= 200 && reply.status < 300;
                    JSONObject message = new JSONObject().put("id", id).put("event", "reply")
                            .put("ok", ok).put("status", reply.status);
                    if (ok && ("mute".equals(action) || "mute-state".equals(action) || "volume".equals(action))
                            && ("muted".equals(reply.body) || "unmuted".equals(reply.body))) {
                        message.put("state", reply.body);
                    }
                    if (!ok) {
                        message.put("code", CastTransport.fault(reply));
                    }
                    emit(message);
                } catch (IOException error) {
                    event(id, "reply", "error", "network");
                } catch (JSONException ignored) {
                    // Chaves fixas.
                }
            }
        }, "cast-dlna");
        thread.setDaemon(true);
        thread.start();
    }
}
