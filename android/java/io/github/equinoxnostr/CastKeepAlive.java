package io.github.equinoxnostr;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.IBinder;
import java.util.Locale;

/**
 * Mantém a transmissão para a TV viva com o app em segundo plano: serviço em primeiro plano (o Android não
 * encerra o processo) e uma notificação com a TV, o título e os botões de pausar/tocar e parar.
 */
public final class CastKeepAlive extends Service {
    static final String ACTION_TOGGLE = "io.github.equinoxnostr.CAST_TOGGLE";
    static final String ACTION_STOP = "io.github.equinoxnostr.CAST_STOP";
    private static final String CHANNEL = "equinox_cast";
    private static final int ID = 4107;

    private static volatile boolean running;
    private static volatile String name = "";
    private static volatile String title = "";
    private static volatile boolean playing;

    /** Mostra (ou atualiza) a notificação; a primeira vez também inicia o serviço. */
    static void show(Context context, String tv, String video, boolean isPlaying) {
        name = tv == null ? "" : tv;
        title = video == null ? "" : video;
        playing = isPlaying;
        Context app = context.getApplicationContext();
        try {
            if (running) {
                NotificationManager manager = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
                if (manager != null) {
                    manager.notify(ID, build(app));
                }
                return;
            }
            Intent intent = new Intent(app, CastKeepAlive.class);
            if (Build.VERSION.SDK_INT >= 26) {
                app.startForegroundService(intent);
            } else {
                app.startService(intent);
            }
        } catch (RuntimeException ignored) {
            // Sem o serviço a transmissão segue enquanto o app estiver na tela.
        }
    }

    static void hide(Context context) {
        Context app = context.getApplicationContext();
        try {
            app.stopService(new Intent(app, CastKeepAlive.class));
        } catch (RuntimeException ignored) {
            // Já parado.
        }
    }

    private static String say(String pt, String es, String en) {
        String language = Locale.getDefault().getLanguage();
        return "pt".equals(language) ? pt : "es".equals(language) ? es : en;
    }

    private static PendingIntent broadcast(Context context, String action, int code) {
        Intent intent = new Intent(action).setPackage(context.getPackageName());
        return PendingIntent.getBroadcast(context, code, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    @SuppressWarnings("deprecation")
    private static Notification build(Context context) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null && manager.getNotificationChannel(CHANNEL) == null) {
                NotificationChannel channel = new NotificationChannel(CHANNEL,
                        say("Transmissão para a TV", "Transmisión al televisor", "Casting to TV"), NotificationManager.IMPORTANCE_LOW);
                channel.setShowBadge(false);
                manager.createNotificationChannel(channel);
            }
        }
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(context, CHANNEL) : new Notification.Builder(context);
        Intent open = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        String heading = say("Transmitindo para ", "Transmitiendo a ", "Casting to ") + name;
        builder.setSmallIcon(context.getResources().getIdentifier("ic_cast", "drawable", context.getPackageName()))
                .setContentTitle(heading)
                .setContentText(title)
                .setOngoing(true)
                .setShowWhen(false)
                .setContentIntent(PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        int toggleIcon = context.getResources().getIdentifier(playing ? "ic_pip_pause" : "ic_pip_play", "drawable", context.getPackageName());
        int stopIcon = context.getResources().getIdentifier("ic_cast_stop", "drawable", context.getPackageName());
        builder.addAction(new Notification.Action.Builder(Icon.createWithResource(context, toggleIcon),
                playing ? say("Pausar", "Pausar", "Pause") : say("Tocar", "Reproducir", "Play"), broadcast(context, ACTION_TOGGLE, 1)).build());
        builder.addAction(new Notification.Action.Builder(Icon.createWithResource(context, stopIcon),
                say("Parar transmissão", "Detener transmisión", "Stop casting"), broadcast(context, ACTION_STOP, 2)).build());
        builder.setStyle(new Notification.MediaStyle().setShowActionsInCompactView(0, 1));
        return builder.build();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification notification = build(this);
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(ID, notification);
            }
            running = true;
        } catch (RuntimeException error) {
            // O sistema recusou o primeiro plano (permissão ou restrição): sem serviço, só a tela cuida da transmissão.
            running = false;
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
