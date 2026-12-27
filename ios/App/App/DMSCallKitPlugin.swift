import AVFAudio
import CallKit
import Capacitor
import PushKit

@objc(DMSCallKitPlugin)
public class DMSCallKitPlugin: CAPPlugin, CAPBridgedPlugin, PKPushRegistryDelegate, CXProviderDelegate {
    public let identifier = "DMSCallKitPlugin"
    public let jsName = "DMSCallKit"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "registerVoip", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startOutgoingCall", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "markCallConnected", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startCallAudio", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSpeakerEnabled", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "endCallAudio", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reportCallEnded", returnType: CAPPluginReturnPromise)
    ]

    private var registry: PKPushRegistry?
    private var provider: CXProvider?
    private var calls: [UUID: [String: String]] = [:]
    private var answeredCalls: Set<UUID> = []

    public override func load() {
        super.load()
        let configuration = CXProviderConfiguration(localizedName: "DMS")
        configuration.supportsVideo = false
        configuration.maximumCallsPerCallGroup = 1
        configuration.maximumCallGroups = 1
        configuration.supportedHandleTypes = [.generic]
        provider = CXProvider(configuration: configuration)
        provider?.setDelegate(self, queue: nil)

        let pushRegistry = PKPushRegistry(queue: .main)
        pushRegistry.delegate = self
        pushRegistry.desiredPushTypes = [.voIP]
        registry = pushRegistry
    }

    @objc public func registerVoip(_ call: CAPPluginCall) {
        registry?.desiredPushTypes = [.voIP]
        call.resolve()
    }

    @objc public func startOutgoingCall(_ call: CAPPluginCall) {
        guard let callId = call.getString("callId"),
              let uuid = UUID(uuidString: callId) else {
            call.reject("Call ID düzgün UUID deyil.")
            return
        }
        let name = call.getString("name") ?? "DMS istifadəçisi"
        let conversationId = call.getString("conversationId") ?? ""
        let userId = call.getString("userId") ?? ""
        calls[uuid] = [
            "call_id": callId,
            "conversation_id": conversationId,
            "to_user_id": userId
        ]
        let handle = CXHandle(type: .generic, value: name)
        let action = CXStartCallAction(call: uuid, handle: handle)
        action.contactIdentifier = name
        let transaction = CXTransaction(action: action)
        CXCallController().request(transaction) { error in
            if let error = error {
                self.calls.removeValue(forKey: uuid)
                call.reject(error.localizedDescription)
            } else {
                call.resolve()
            }
        }
    }

    @objc public func markCallConnected(_ call: CAPPluginCall) {
        guard let callId = call.getString("callId"),
              let uuid = UUID(uuidString: callId) else {
            call.resolve()
            return
        }
        if calls[uuid]?["to_user_id"] != nil {
            provider?.reportOutgoingCall(with: uuid, connectedAt: Date())
        }
        call.resolve()
    }

    @objc public func startCallAudio(_ call: CAPPluginCall) {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth])
            try session.setActive(true)
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc public func setSpeakerEnabled(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled") ?? false
        do {
            try AVAudioSession.sharedInstance().overrideOutputAudioPort(enabled ? .speaker : .none)
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc public func endCallAudio(_ call: CAPPluginCall) {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.overrideOutputAudioPort(.none)
            try session.setActive(false, options: .notifyOthersOnDeactivation)
        } catch {
            // CallKit may have already deactivated the session.
        }
        call.resolve()
    }

    @objc public func reportCallEnded(_ call: CAPPluginCall) {
        guard let callId = call.getString("callId"),
              let uuid = UUID(uuidString: callId) else {
            call.resolve()
            return
        }
        provider?.reportCall(with: uuid, endedAt: Date(), reason: .remoteEnded)
        calls.removeValue(forKey: uuid)
        answeredCalls.remove(uuid)
        call.resolve()
    }

    public func pushRegistry(
        _ registry: PKPushRegistry,
        didUpdate pushCredentials: PKPushCredentials,
        for type: PKPushType
    ) {
        guard type == .voIP else { return }
        let token = pushCredentials.token.map { String(format: "%02x", $0) }.joined()
        notifyListeners("voipToken", data: ["value": token], retainUntilConsumed: true)
    }

    public func pushRegistry(
        _ registry: PKPushRegistry,
        didInvalidatePushTokenFor type: PKPushType
    ) {
        if type == .voIP {
            notifyListeners("voipTokenInvalidated", data: [:], retainUntilConsumed: true)
        }
    }

    public func pushRegistry(
        _ registry: PKPushRegistry,
        didReceiveIncomingPushWith payload: PKPushPayload,
        for type: PKPushType,
        completion: @escaping () -> Void
    ) {
        guard type == .voIP else {
            completion()
            return
        }
        let values = payload.dictionaryPayload
        guard let callId = values["call_id"] as? String,
              let conversationId = values["conversation_id"] as? String,
              let callerId = values["from_user_id"] as? String else {
            completion()
            return
        }
        let uuid = UUID(uuidString: callId) ?? UUID()
        let caller = values["title"] as? String ?? "DMS istifadəçisi"
        calls[uuid] = [
            "call_id": callId,
            "conversation_id": conversationId,
            "from_user_id": callerId
        ]

        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: caller)
        update.localizedCallerName = caller
        update.hasVideo = false
        update.supportsDTMF = false
        update.supportsHolding = false
        update.supportsGrouping = false
        update.supportsUngrouping = false

        provider?.reportNewIncomingCall(with: uuid, update: update) { [weak self] error in
            if error == nil {
                self?.notifyListeners(
                    "incomingCall",
                    data: self?.callEvent(uuid: uuid, action: "incoming") ?? [:],
                    retainUntilConsumed: true
                )
            } else {
                self?.calls.removeValue(forKey: uuid)
            }
            completion()
        }
    }

    public func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        answeredCalls.insert(action.callUUID)
        notifyListeners(
            "callAction",
            data: callEvent(uuid: action.callUUID, action: "accept"),
            retainUntilConsumed: true
        )
        action.fulfill()
    }

    public func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
        provider.reportOutgoingCall(with: action.callUUID, startedConnectingAt: Date())
        action.fulfill()
    }

    public func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        let event = callEvent(
            uuid: action.callUUID,
            action: (answeredCalls.contains(action.callUUID) || calls[action.callUUID]?["to_user_id"] != nil) ? "end" : "reject"
        )
        notifyListeners("callAction", data: event, retainUntilConsumed: true)
        calls.removeValue(forKey: action.callUUID)
        answeredCalls.remove(action.callUUID)
        action.fulfill()
    }

    public func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
        do {
            try audioSession.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth])
            try audioSession.setActive(true)
        } catch {
            notifyListeners("audioSessionError", data: ["message": error.localizedDescription])
        }
    }

    public func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
        do {
            try audioSession.setActive(false, options: .notifyOthersOnDeactivation)
        } catch {
            // CallKit owns audio-session deactivation; a failure must not block call teardown.
        }
    }

    public func providerDidReset(_ provider: CXProvider) {
        for uuid in calls.keys {
            notifyListeners("callAction", data: callEvent(uuid: uuid, action: "end"))
        }
        calls.removeAll()
        answeredCalls.removeAll()
    }

    private func callEvent(uuid: UUID, action: String) -> [String: Any] {
        var event: [String: Any] = ["action": action]
        for (key, value) in calls[uuid] ?? [:] {
            event[key] = value
        }
        return event
    }
}
