package az.mireziz.dms;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import com.getcapacitor.BridgeActivity;
import java.util.UUID;

public class MainActivity extends BridgeActivity {
    private Intent initialIntent;

    // The launcher is exported. Only immutable PendingIntents created by this app
    // may carry a call action to the WebView. Bind each grant to its exact URI.
    static void authorizeAction(Context context, Intent intent) {
        String grant = UUID.randomUUID().toString();
        String key = intent.getData().getQueryParameter("action");
        context.getSharedPreferences("callActions", MODE_PRIVATE).edit()
            .putString(key, grant + intent.getDataString())
            .putLong(key + "Expires", System.currentTimeMillis() + 45000L).apply();
        intent.putExtra("dmsGrant", grant);
    }

    private void filterAction(Intent intent) {
        Uri uri = intent.getData();
        if (uri == null) return;
        String grant = intent.getStringExtra("dmsGrant");
        intent.removeExtra("dmsGrant");
        if (grant != null && "az.mireziz.dms".equals(uri.getScheme()) && "call".equals(uri.getHost())) {
            String key = uri.getQueryParameter("action");
            SharedPreferences allowed = getSharedPreferences("callActions", MODE_PRIVATE);
            if (("open".equals(key) || "accept".equals(key) || "reject".equals(key))
                && (grant + uri).equals(allowed.getString(key, null))
                && System.currentTimeMillis() < allowed.getLong(key + "Expires", 0)) {
                allowed.edit().remove(key).remove(key + "Expires").apply();
                return;
            }
        }
        intent.setData(null);
    }

    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        initialIntent = getIntent();
        filterAction(initialIntent);
        registerPlugin(DMSCallAudioPlugin.class);
        super.onCreate(savedInstanceState);
        initialIntent = null;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        if (intent != initialIntent) filterAction(intent);
        super.onNewIntent(intent);
    }
}
