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
        java.util.Map<String,String> data = message.getData();
        String kind = data.get("kind");
        String event = data.get("notification_id");
        String conversation = data.get("conversation_id");
        if (event == null || conversation == null || !conversation.matches("[1-9][0-9]{0,18}")) return;
        android.content.SharedPreferences prefs = getSharedPreferences("dmsPush", MODE_PRIVATE);
        if (!prefs.getBoolean("enabled", false)) return;
        if (!prefs.getString("owner","").equals(data.get("recipient_id"))) return;
        String slot = "recent." + Math.floorMod(event.hashCode(), 128);
        if (event.equals(prefs.getString(slot, null))) return;
        prefs.edit().putString(slot,event).apply();
        String callId = data.get("call_id");
        if ("call".equals(kind)) {
            if (callId == null || callId.equals(prefs.getString("dismissed",null))) return;
            if (message.getSentTime() > 0 && System.currentTimeMillis() - message.getSentTime() > 45000L) return;
            showIncomingCall(data);
        } else if ("message".equals(kind) || "missed".equals(kind)) {
            if ("missed".equals(kind) && callId != null) {
                getSystemService(NotificationManager.class).cancel(callId.hashCode());
                prefs.edit().putString("dismissed",callId).apply();
            }
            if ("message".equals(kind) && conversation.equals(DMSCallAudioPlugin.visibleChat)) return;
            showMessage(data, event, conversation);
        }
    }

    private void showMessage(java.util.Map<String,String> data, String event, String conversation) {
        createChannels();
        Intent intent = new Intent(this, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra("google.message_id", event)
            .putExtra("conversation_id",conversation)
            .putExtra("kind",data.get("kind"));
        PendingIntent tap = PendingIntent.getActivity(this,event.hashCode(),intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, MESSAGE_CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_dms)
            .setContentTitle(data.get("title")).setContentText(data.get("body"))
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true).setOnlyAlertOnce(true)
            .setDefaults(NotificationCompat.DEFAULT_SOUND | NotificationCompat.DEFAULT_VIBRATE)
            .setContentIntent(tap);
        try {
            getSystemService(NotificationManager.class).notify("message",event.hashCode(),builder.build());
        } catch (SecurityException ignored) {
            // Android notification permission may have been withdrawn.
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
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setOngoing(true)
            .setAutoCancel(false)
            .setContentIntent(open)
            .setTimeoutAfter(45000L)
            .setFullScreenIntent(open, true)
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
        MainActivity.authorizeAction(this, intent);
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
        calls.setLockscreenVisibility(NotificationCompat.VISIBILITY_PRIVATE);
        calls.enableVibration(true);
        calls.setSound(android.provider.Settings.System.DEFAULT_RINGTONE_URI,
            new android.media.AudioAttributes.Builder()
                .setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build());
        manager.createNotificationChannel(calls);

        NotificationChannel messages = new NotificationChannel(
            MESSAGE_CHANNEL, "DMS mesajları", NotificationManager.IMPORTANCE_DEFAULT
        );
        manager.createNotificationChannel(messages);
    }
}
