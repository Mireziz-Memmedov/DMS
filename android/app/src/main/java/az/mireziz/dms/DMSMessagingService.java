package az.mireziz.dms;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

public class DMSMessagingService extends FirebaseMessagingService {
    private static final String MESSAGE_CHANNEL = "dms_messages";
    private static final String CALL_CHANNEL = "dms_calls";

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        String kind = message.getData().get("kind");
        if ("call".equals(kind)) {
            showIncomingCall(message.getData());
        } else {
            PushNotificationsPlugin.sendRemoteMessage(message);
        }
    }

    @Override
    public void onNewToken(@NonNull String token) {
        PushNotificationsPlugin.onNewToken(token);
    }

    private void showIncomingCall(java.util.Map<String, String> data) {
        createChannels();
        String conversationId = data.get("conversation_id");
        String callId = data.get("call_id");
        String fromUserId = data.get("from_user_id");
        if (conversationId == null || callId == null || fromUserId == null) return;

        String title = data.getOrDefault("title", "DMS zəngi");
        String body = data.getOrDefault("body", "Sizə səsli zəng gəlir");
        Person caller = new Person.Builder().setName(title).setImportant(true).build();
        PendingIntent reject = callIntent(conversationId, callId, fromUserId, "reject", 1);
        PendingIntent accept = callIntent(conversationId, callId, fromUserId, "accept", 2);
        PendingIntent open = callIntent(conversationId, callId, fromUserId, "open", 3);

        NotificationCompat.CallStyle style = NotificationCompat.CallStyle
            .forIncomingCall(caller, reject, accept);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CALL_CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_dms)
            .setContentTitle(title)
            .setContentText(body)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setContentIntent(open)
            .setFullScreenIntent(accept, true)
            .setStyle(style);

        NotificationManager manager = getSystemService(NotificationManager.class);
        try {
            manager.notify(callId.hashCode(), builder.build());
        } catch (SecurityException ignored) {
            // Android 13+ requires notification permission; the app asks before registration.
        }
    }

    private PendingIntent callIntent(
        String conversationId, String callId, String fromUserId, String action, int requestCode
    ) {
        Uri uri = new Uri.Builder()
            .scheme("az.mireziz.dms")
            .authority("call")
            .appendQueryParameter("conversation", conversationId)
            .appendQueryParameter("call_id", callId)
            .appendQueryParameter("from_user_id", fromUserId)
            .appendQueryParameter("action", action)
            .build();
        Intent intent = new Intent(this, MainActivity.class)
            .setAction(Intent.ACTION_VIEW)
            .setData(uri)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(
            this,
            callId.hashCode() + requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private void createChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        NotificationChannel calls = new NotificationChannel(
            CALL_CHANNEL, "DMS zəngləri", NotificationManager.IMPORTANCE_HIGH
        );
        calls.setDescription("DMS-də gələn səsli zənglər");
        calls.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        calls.enableVibration(true);
        manager.createNotificationChannel(calls);

        NotificationChannel messages = new NotificationChannel(
            MESSAGE_CHANNEL, "DMS mesajları", NotificationManager.IMPORTANCE_DEFAULT
        );
        manager.createNotificationChannel(messages);
    }
}
