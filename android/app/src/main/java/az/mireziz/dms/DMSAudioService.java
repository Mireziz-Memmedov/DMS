package az.mireziz.dms;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.os.IBinder;
import androidx.core.app.NotificationCompat;

public class DMSAudioService extends Service {
    private static final String CHANNEL = "dms_active_audio";

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (android.os.Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL, "Aktiv zəng", NotificationManager.IMPORTANCE_LOW));
        }
        Intent resume = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(this, 0, resume, PendingIntent.FLAG_IMMUTABLE);
        try {
            startForeground(7401, new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_dms)
                .setContentTitle("DMS zəngi davam edir")
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setOngoing(true).setContentIntent(tap).build());
        } catch (SecurityException denied) {
            stopSelf();
        }
        return START_NOT_STICKY;
    }
}
