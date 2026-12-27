package az.mireziz.dms;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.app.NotificationManager;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.List;

@CapacitorPlugin(
    name = "DMSCallAudio",
    permissions = @Permission(strings = { Manifest.permission.BLUETOOTH_CONNECT }, alias = "bluetooth")
)
public class DMSCallAudioPlugin extends Plugin {
    private AudioManager audioManager;
    static volatile String visibleChat = "";

    @PluginMethod
    public void setPushState(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled"));
        String owner = call.getString("owner", "");
        visibleChat = enabled ? call.getString("conversation", "") : "";
        getContext().getSharedPreferences("dmsPush", Context.MODE_PRIVATE).edit()
            .putBoolean("enabled",enabled).putString("owner",owner).apply();
        if (!enabled) getContext().getSystemService(NotificationManager.class).cancelAll();
        call.resolve();
    }

    @Override protected void handleOnPause() {
        visibleChat = "";
        super.handleOnPause();
    }


    @Override
    public void load() {
        audioManager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
    }

    @PluginMethod
    public void getPushStatus(PluginCall call) {
        Context context = getContext();
        int appId = context.getResources().getIdentifier("google_app_id", "string", context.getPackageName());
        JSObject result = new JSObject();
        result.put("configured", appId != 0 && !context.getString(appId).isEmpty());
        call.resolve(result);
    }

    @PluginMethod
    public void keepCallActive(PluginCall call) {
        Context context = getContext();
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO)
            != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            call.reject("Mikrofon icazəsi verilməyib.");
            return;
        }
        try {
            androidx.core.content.ContextCompat.startForegroundService(context, new Intent(context, DMSAudioService.class));
            call.resolve();
        } catch (SecurityException | IllegalStateException error) {
            call.reject("Arxa fon səs xidməti başladıla bilmədi.");
        }
    }

    @Override protected void handleOnDestroy() {
        getContext().stopService(new Intent(getContext(), DMSAudioService.class));
        super.handleOnDestroy();
    }

    @PluginMethod
    public void startCallAudio(PluginCall call) {
        audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION);
        call.resolve();
    }

    @PluginMethod
    public void requestBluetoothPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
            getPermissionState("bluetooth") == PermissionState.GRANTED) {
            call.resolve();
        } else {
            requestPermissionForAlias("bluetooth", call, "bluetoothPermissionCallback");
        }
    }

    @PluginMethod
    public void requestFullScreenIntentPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < 34) {
            JSObject result = new JSObject();
            result.put("granted", true);
            call.resolve(result);
            return;
        }
        NotificationManager manager = getContext().getSystemService(NotificationManager.class);
        if (manager.canUseFullScreenIntent()) {
            JSObject result = new JSObject();
            result.put("granted", true);
            call.resolve(result);
            return;
        }
        Intent settings = new Intent(
            android.provider.Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
            Uri.parse("package:" + getContext().getPackageName())
        );
        getActivity().startActivity(settings);
        JSObject result = new JSObject();
        result.put("granted", false);
        call.resolve(result);
    }

    @PermissionCallback
    private void bluetoothPermissionCallback(PluginCall call) {
        if (getPermissionState("bluetooth") == PermissionState.GRANTED) {
            call.resolve();
        } else {
            call.reject("Bluetooth səs çıxışı üçün icazə verilmədi.");
        }
    }

    @PluginMethod
    public void listDevices(PluginCall call) {
        JSArray devices = new JSArray();
        int selectedId = -1;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            AudioDeviceInfo selected = audioManager.getCommunicationDevice();
            if (selected != null) selectedId = selected.getId();
            for (AudioDeviceInfo device : audioManager.getAvailableCommunicationDevices()) {
                if (device.isSink()) {
                    devices.put(deviceJson(device));
                }
            }
        } else {
            for (AudioDeviceInfo device : audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
                devices.put(deviceJson(device));
            }
        }
        JSObject result = new JSObject();
        result.put("devices", devices);
        result.put("selectedId", selectedId);
        call.resolve(result);
    }

    @PluginMethod
    public void setRoute(PluginCall call) {
        Integer id = call.getInt("deviceId");
        if (id == null) {
            call.reject("Səs cihazı seçilməyib.");
            return;
        }
        boolean accepted = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            List<AudioDeviceInfo> devices = audioManager.getAvailableCommunicationDevices();
            for (AudioDeviceInfo device : devices) {
                if (device.getId() == id && device.isSink()) {
                    accepted = audioManager.setCommunicationDevice(device);
                    break;
                }
            }
        } else {
            AudioDeviceInfo target = findLegacyOutput(id);
            if (target != null) {
                if (target.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                    audioManager.setSpeakerphoneOn(true);
                } else {
                    audioManager.setSpeakerphoneOn(false);
                }
                accepted = true;
            }
        }
        if (accepted) {
            JSObject result = new JSObject();
            result.put("deviceId", id);
            call.resolve(result);
        } else {
            call.reject("Android bu səs cihazını seçə bilmədi.");
        }
    }

    @PluginMethod
    public void useSystemRoute(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            audioManager.clearCommunicationDevice();
        } else {
            audioManager.setSpeakerphoneOn(false);
        }
        call.resolve();
    }

    @PluginMethod
    public void endCallAudio(PluginCall call) {
        getContext().stopService(new Intent(getContext(), DMSAudioService.class));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            audioManager.clearCommunicationDevice();
        } else {
            audioManager.setSpeakerphoneOn(false);
        }
        audioManager.setMode(AudioManager.MODE_NORMAL);
        call.resolve();
    }

    @PluginMethod
    public void dismissIncomingCall(PluginCall call) {
        String callId = call.getString("callId");
        if (callId != null) {
            NotificationManager manager = getContext().getSystemService(NotificationManager.class);
            getContext().getSharedPreferences("dmsPush", Context.MODE_PRIVATE).edit()
                .putString("dismissed",callId).apply();
            manager.cancel(callId.hashCode());
        }
        call.resolve();
    }

    private AudioDeviceInfo findLegacyOutput(int id) {
        for (AudioDeviceInfo device : audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            if (device.getId() == id) return device;
        }
        return null;
    }

    private JSObject deviceJson(AudioDeviceInfo device) {
        JSObject json = new JSObject();
        json.put("id", device.getId());
        json.put("type", device.getType());
        json.put("label", deviceLabel(device));
        return json;
    }

    private String deviceLabel(AudioDeviceInfo device) {
        switch (device.getType()) {
            case AudioDeviceInfo.TYPE_BUILTIN_EARPIECE: return "Telefon dinamiki";
            case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER: return "Xarici dinamik";
            case AudioDeviceInfo.TYPE_WIRED_HEADSET: return "Naqilli qulaqlıq və mikrofon";
            case AudioDeviceInfo.TYPE_WIRED_HEADPHONES: return "Naqilli qulaqlıq";
            case AudioDeviceInfo.TYPE_USB_HEADSET: return "USB qulaqlıq";
            case AudioDeviceInfo.TYPE_BLUETOOTH_SCO: return "Bluetooth qulaqlıq";
            case AudioDeviceInfo.TYPE_BLE_HEADSET: return "Bluetooth LE qulaqlıq";
            case AudioDeviceInfo.TYPE_BLE_SPEAKER: return "Bluetooth LE dinamik";
            default:
                CharSequence name = device.getProductName();
                return name == null || name.length() == 0 ? "Səs cihazı" : name.toString();
        }
    }
}
