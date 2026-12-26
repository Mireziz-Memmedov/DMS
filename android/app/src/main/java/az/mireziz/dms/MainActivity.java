package az.mireziz.dms;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(DMSCallAudioPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
