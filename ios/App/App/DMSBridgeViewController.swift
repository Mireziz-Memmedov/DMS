import Capacitor

class DMSBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(DMSCallKitPlugin())
    }
}
