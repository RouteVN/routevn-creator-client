import AVFoundation
import Foundation
import CryptoKit
import PhotosUI
import SQLite3
import UIKit
import UniformTypeIdentifiers
import WebKit

private let sqliteTransient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

@main
final class RouteVNAppDelegate: UIResponder, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        NativeCrashReporting.start()
        return true
    }

    // iOS 27 aborts scene creation when the app does not adopt the scene
    // lifecycle, so the window lives in the scene delegate below.
    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        configuration.delegateClass = RouteVNSceneDelegate.self
        return configuration
    }
}

final class RouteVNSceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = RouteVNViewController()
        self.window = window
        window.makeKeyAndVisible()
    }

    func sceneWillResignActive(_ scene: UIScene) {
        (window?.rootViewController as? RouteVNViewController)?.setAppActive(false)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        (window?.rootViewController as? RouteVNViewController)?.setAppActive(true)
    }
}

final class RouteVNViewController: UIViewController, WKNavigationDelegate, WKScriptMessageHandler, UIDocumentPickerDelegate, PHPickerViewControllerDelegate {
    override var preferredStatusBarStyle: UIStatusBarStyle {
        statusBarStyle
    }

    private var statusBarStyle: UIStatusBarStyle = .lightContent
    private var lastReportedWindowSize: CGSize = .zero
    private let storage = RouteVNNativeStorage()
    private var projectFolderSetup: ProjectFolderSetup { storage.projectFolderSetup }
    private var webView: WKWebView!
    private var sqliteDatabases: [String: OpaquePointer] = [:]
    private var appActive = false
    private var rendererLossGuard = RendererLossGuard()
    private var reloadWhenActive = false
    private var canGoBackInWebApp = false
    private var pendingDocumentPicker: PendingDocumentPicker?
    private let saveFileDestinations = SaveFileDestinations()
    private var didRunSmokeTest = false
    private lazy var devServerURL: URL? = configuredDevServerURL()
    private var securityScopedFolders: [String: SecurityScopedFolderSelection] = [:]
    private let securityScopedFoldersLock = NSLock()
    private let backgroundBridgeQueue = DispatchQueue(
        label: "com.routevn.creator.ios.bridge.background",
        qos: .userInitiated
    )
    // Publisher builds and uploads run apart from other long calls, so an
    // upload waiting on the network holds up no export or import.
    private let publisherBridgeQueue = DispatchQueue(
        label: "com.routevn.creator.ios.bridge.publisher",
        qos: .userInitiated
    )

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        configureWebView()
        loadInitialAppURL()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        publishWindowMetrics()
    }

    private func currentWindowMetrics() -> [String: CGFloat] {
        // The controller fills the app window. Keyboard occlusion changes the
        // WebKit visual viewport, not these bounds, including in Split View.
        return ["width": view.bounds.width, "height": view.bounds.height]
    }

    private func publishWindowMetrics(force: Bool = false) {
        guard webView != nil, view.bounds.width > 0, view.bounds.height > 0 else { return }
        let size = view.bounds.size
        guard force || size != lastReportedWindowSize else { return }
        lastReportedWindowSize = size
        webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('routevn:window-metrics', {detail: {width: \(size.width), height: \(size.height)}}));")
    }

    deinit {
        closeSqliteDatabases()
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: "RouteVNIOS")
    }

    private func configureWebView() {
        let configuration = WKWebViewConfiguration()
        // Muted thumbnail decoding must not open the native fullscreen player.
        configuration.allowsInlineMediaPlayback = true
        // Fullscreen preview creates its audio sink, and Route Graphics calls
        // video.play() from a render, after async loading and outside any tap.
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.websiteDataStore = .default()
        configuration.setURLSchemeHandler(
            RouteVNSchemeHandler(storage: storage),
            forURLScheme: "routevn"
        )

        let preferences = WKWebpagePreferences()
        preferences.allowsContentJavaScript = true
        configuration.defaultWebpagePreferences = preferences

        let contentController = WKUserContentController()
        // Gives the page's JavaScript error reporter its configuration before
        // any page script runs. Builds that do not report add nothing.
        if let errorReportingScript = NativeCrashReporting.webViewConfigScript() {
            contentController.addUserScript(
                WKUserScript(
                    source: errorReportingScript,
                    injectionTime: .atDocumentStart,
                    forMainFrameOnly: true
                )
            )
        }
        #if DEBUG
        if devServerURL != nil {
            contentController.addUserScript(WKUserScript(
                source: """
                window.addEventListener('error', (event) => {
                  window.webkit.messageHandlers.RouteVNIOS.postMessage({
                    method: 'devError',
                    payload: { message: event.message || ('Resource failed: ' + (event.target.src || event.target.href)), source: event.filename || '' }
                  });
                }, true);
                window.addEventListener('unhandledrejection', (event) => {
                  window.webkit.messageHandlers.RouteVNIOS.postMessage({
                    method: 'devError', payload: { message: String(event.reason) }
                  });
                });
                """,
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true
            ))
        }
        let initialPath = ProcessInfo.processInfo.environment["ROUTEVN_IOS_INITIAL_PATH"] ?? ""
        if !initialPath.isEmpty {
            contentController.addUserScript(
                WKUserScript(
                    source: "window.__ROUTEVN_IOS_INITIAL_PATH__ = \(javaScriptStringLiteral(initialPath));",
                    injectionTime: .atDocumentStart,
                    forMainFrameOnly: true
                )
            )
        }
        #endif
        if isSmokeTestEnabled() {
            contentController.addUserScript(
                WKUserScript(
                    source: "window.__ROUTEVN_IOS_SMOKE_TEST__ = true;",
                    injectionTime: .atDocumentStart,
                    forMainFrameOnly: true
                )
            )
        }
        contentController.add(self, name: "RouteVNIOS")
        configuration.userContentController = contentController

        webView = WKWebView(frame: view.bounds, configuration: configuration)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.navigationDelegate = self
        webView.backgroundColor = .black
        webView.isOpaque = false
        webView.allowsBackForwardNavigationGestures = false

        #if DEBUG
        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }
        #endif

        view.addSubview(webView)
    }

    func setAppActive(_ active: Bool) {
        // Only a change from active counts: didFinish also reports the launch
        // state, which is not yet active.
        if appActive, !active {
            rendererLossGuard.appLeftForeground()
        }
        appActive = active
        if active, reloadWhenActive {
            // The page is gone. didFinish sets the active state on the new one.
            reloadWhenActive = false
            loadInitialAppURL()
            return
        }
        if active {
            webView.setAllMediaPlaybackSuspended(false) { [weak self] in
                guard let self, self.appActive else { return }
                self.dispatchAppActiveState()
            }
        } else {
            dispatchAppActiveState()
            // Block native media too, even if WebKit suspends JavaScript first.
            webView.setAllMediaPlaybackSuspended(true, completionHandler: nil)
        }
    }

    private func dispatchAppActiveState() {
        let value = appActive ? "true" : "false"
        webView.evaluateJavaScript(
            "window.routeVNAppActive = \(value); window.routeVNSetAppActive?.(\(value));"
        )
    }

    private func loadInitialAppURL() {
        rendererLossGuard.pageLoadStarted(at: ProcessInfo.processInfo.systemUptime)
        if let url = devServerURL {
            recordDevEvent("Loading \(url.absoluteString)")
            webView.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15))
            return
        }

        let appURL = URL(string: "routevn://app/ios/index.html")!
        webView.load(URLRequest(url: appURL))
    }

    private func configuredDevServerURL() -> URL? {
        #if DEBUG
        // ios:dev writes this file so opening the app from the Home Screen also
        // uses watch mode. Release builds never read it. An explicit environment
        // value (including an empty one) takes precedence for Simulator/testing.
        let configurationURL = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("routevn-dev.json")
        let configuration = (try? Data(contentsOf: configurationURL))
            .flatMap { try? JSONDecoder().decode([String: String].self, from: $0) }
        let value = ProcessInfo.processInfo.environment["ROUTEVN_IOS_DEV_SERVER_URL"]
            ?? configuration?["url"] ?? ""
        guard let url = URL(string: value),
              url.scheme == "http" || url.scheme == "https",
              let host = url.host, !host.isEmpty,
              url.user == nil, url.password == nil else {
            return nil
        }
        return url
        #else
        return nil
        #endif
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }

        if isAppURL(url) || isDebugDevServerURL(url) {
            decisionHandler(.allow)
            return
        }

        if url.scheme == "http" || url.scheme == "https" {
            UIApplication.shared.open(url)
            decisionHandler(.cancel)
            return
        }

        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        publishWindowMetrics(force: true)
        setAppActive(UIApplication.shared.applicationState == .active)
        if devServerURL != nil {
            recordDevEvent("Document loaded: \(webView.url?.absoluteString ?? "")")
        }
        runSmokeTestIfNeeded()
    }

    // The system can end WebKit's content process to reclaim memory, and the
    // process can crash; the page goes blank but the web view stays usable.
    // Load the app again (see "WebView renderer loss" in
    // docs/mobile-crash-reporting.md). Nothing is reported, since WebKit does
    // not say which it was. If the process keeps dying right after its page
    // starts loading while the app stays active, crash, so a page that cannot
    // start does not reload forever (see RendererLossGuard).
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if rendererLossGuard.lossMeansPageCannotStart(at: ProcessInfo.processInfo.systemUptime) {
            fatalError("WebKit content process lost repeatedly")
        }
        // Page SQL runs on this main thread. Roll back any transaction the dead
        // page left open and close its handles, as a fresh launch would.
        closeSqliteDatabases()
        if appActive {
            loadInitialAppURL()
        } else {
            reloadWhenActive = true
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        handleDevServerFailure(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        handleDevServerFailure(error)
    }

    private func handleDevServerFailure(_ error: Error) {
        #if DEBUG
        guard let url = devServerURL else { return }
        let failure = error as NSError
        guard failure.code != NSURLErrorCancelled else { return }
        recordDevEvent("Navigation failed: \(failure)")
        guard presentedViewController == nil else { return }
        let alert = UIAlertController(
            title: "Could not load the development server",
            message: "\(url.absoluteString)\n\n\(failure.localizedDescription)\n\nKeep watch:ios running and connect the iPhone and Mac to the same local network.",
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "Retry", style: .default) { [weak self] _ in
            self?.loadInitialAppURL()
        })
        alert.addAction(UIAlertAction(title: "Use Installed App", style: .default) { [weak self] _ in
            guard let self else { return }
            let configurationURL = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0]
                .appendingPathComponent("routevn-dev.json")
            do {
                try Data("{\"url\":\"\"}".utf8).write(to: configurationURL, options: .atomic)
                self.devServerURL = nil
                self.loadInitialAppURL()
            } catch {
                self.recordDevEvent("Could not clear development setting: \(error)")
            }
        })
        present(alert, animated: true)
        #endif
    }

    private func recordDevEvent(_ message: String) {
        #if DEBUG
        NSLog("[RouteVN dev] %@", message)
        let logURL = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("routevn-dev.log")
        do {
            var data = (try? Data(contentsOf: logURL)) ?? Data()
            if data.count > 65536 { data.removeAll() }
            data.append(Data("\(Date()) \(message)\n".utf8))
            try data.write(to: logURL, options: .atomic)
        } catch {
            NSLog("[RouteVN dev] Could not write diagnostic log: %@", String(describing: error))
        }
        #endif
    }

    private func isAppURL(_ url: URL) -> Bool {
        url.scheme == "routevn" && url.host == "app"
    }

    private func isDebugDevServerURL(_ url: URL) -> Bool {
        guard let configuredURL = devServerURL else {
            return false
        }
        return url.scheme == configuredURL.scheme &&
            url.host == configuredURL.host &&
            url.port == configuredURL.port
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard message.name == "RouteVNIOS" else {
            return
        }

        guard
            let body = message.body as? [String: Any],
            let method = body["method"] as? String
        else {
            return
        }

        let requestId = body["id"] as? String
        let payload = body["payload"] as? [String: Any] ?? [:]

        if shouldHandleBridgeMethodInBackground(method) {
            handleBridgeMethodInBackground(method, payload: payload, requestId: requestId)
            return
        }
        if isPublisherBuildMethod(method) {
            handleBridgeMethodInBackground(
                method,
                payload: payload,
                requestId: requestId,
                queue: publisherBridgeQueue
            )
            return
        }

        do {
            let value = try handleBridgeMethod(method, payload: payload)
            if let requestId {
                sendBridgeSuccess(requestId: requestId, value: value)
            }
        } catch {
            if let requestId {
                sendBridgeFailure(requestId: requestId, error: error)
            } else {
                NSLog("RouteVN iOS bridge call failed: \(error)")
            }
        }
    }

    private func focusedTextInput(in view: UIView) -> (UIView, UITextInput)? {
        if view.isFirstResponder, let textInput = view as? UITextInput {
            return (view, textInput)
        }
        for child in view.subviews {
            if let input = focusedTextInput(in: child) {
                return input
            }
        }
        return nil
    }

    private func currentCaretRect() -> Any {
        guard
            let (inputView, input) = focusedTextInput(in: webView),
            let selection = input.selectedTextRange
        else {
            return NSNull()
        }
        let rect = inputView.convert(input.caretRect(for: selection.end), to: webView)
        guard !rect.isNull, !rect.isInfinite, rect.height > 0 else {
            return NSNull()
        }
        return [
            "x": rect.minX,
            "y": rect.minY,
            "width": rect.width,
            "height": rect.height,
            "viewWidth": webView.bounds.width,
        ]
    }

    // Crashes the app on purpose so crash reporting can be checked on release
    // builds, where no debugger can do it. Only a project created with a test
    // crash name reaches this (see src/internal/testCrashes.js). Returns false
    // for kinds iOS cannot produce, so the app carries on normally.
    private func triggerTestCrash(_ kind: String) -> Bool {
        guard ["panic", "native", "app"].contains(kind) else { return false }
        DispatchQueue.main.async {
            switch kind {
            case "panic":
                fatalError("RouteVN test panic")
            case "native":
                UnsafeMutablePointer<UInt8>(bitPattern: 8)!.pointee = 1
            default:
                NSException(
                    name: NSExceptionName("RouteVNTestCrash"),
                    reason: "RouteVN test crash",
                    userInfo: nil
                ).raise()
            }
        }
        return true
    }

    private func handleBridgeMethod(_ method: String, payload: [String: Any]) throws -> Any {
        switch method {
        #if DEBUG
        case "devError":
            if devServerURL != nil {
                recordDevEvent("JavaScript: \(payload)")
            }
            return true
        #endif
        case "getAppUpdateDeviceInfo":
            return try AppDeviceInfo.read(
                formFactor: AppDeviceInfo.currentFormFactor(),
                deviceLanguage: AppDeviceInfo.currentDeviceLanguage())
        case "getUpdateApiUrlOverride":
            if let override = AppDeviceInfo.updateApiUrlOverride() {
                return override
            }
            return NSNull()
        case "isDebugBuild":
            #if DEBUG
            return true
            #else
            return false
            #endif
        case "updateBackState":
            canGoBackInWebApp = boolValue(payload["canGoBack"])
            return true
        case "getCaretRect":
            return currentCaretRect()
        case "getWindowMetrics":
            return currentWindowMetrics()
        case "setStatusBarStyle":
            let nextStyle: UIStatusBarStyle
            switch try requiredString(payload, "style") {
            case "light":
                nextStyle = .lightContent
            case "dark":
                nextStyle = .darkContent
            default:
                throw RouteVNError.message("Unsupported status bar style.")
            }
            if statusBarStyle != nextStyle {
                statusBarStyle = nextStyle
                setNeedsStatusBarAppearanceUpdate()
            }
            return true
        case "triggerTestCrash":
            return triggerTestCrash(try requiredString(payload, "kind"))
        case "openExternalUrl":
            let urlString = stringValue(payload["url"])
            guard let url = URL(string: urlString), !urlString.isEmpty else {
                throw RouteVNError.message("URL is required.")
            }
            UIApplication.shared.open(url)
            return true
        case "markSplashReady":
            if devServerURL != nil {
                webView.evaluateJavaScript("JSON.stringify({readyState: document.readyState, appDefined: !!customElements.get('rvn-app'), appChildren: document.querySelector('rvn-app')?.shadowRoot?.childElementCount ?? 0})") { [weak self] result, error in
                    self?.recordDevEvent("Frontend ready: \(String(describing: result)), error: \(String(describing: error))")
                }
            }
            return true
        case "smokeResult":
            if isSmokeTestEnabled() {
                try writeSmokeResult(payload)
            }
            return true
        case "sqliteOpen":
            _ = try openDatabase(dbPath: requiredString(payload, "dbPath"))
            return true
        case "sqliteQuery":
            let database = try openDatabase(dbPath: requiredString(payload, "dbPath"))
            return try queryDatabase(
                database,
                sql: requiredString(payload, "sql"),
                args: payload["args"] as? [Any] ?? []
            )
        case "sqliteExec":
            let database = try openDatabase(dbPath: requiredString(payload, "dbPath"))
            return try executeDatabaseStatement(
                database,
                sql: requiredString(payload, "sql"),
                args: payload["args"] as? [Any] ?? []
            )
        case "sqliteClose":
            closeDatabase(dbPath: try requiredString(payload, "dbPath"))
            return true
        case "ensureProjectStorage":
            try storage.ensureProjectDirectories(projectId: requiredString(payload, "projectId"), createProject: true, projectName: payload["projectName"] as? String)
            return true
        case "previewNewProjectLocation":
            return try storage.previewNewProjectLocation(projectName: requiredString(payload, "name"))
        case "getProjectStorageStatus":
            return try storage.projectStorageStatus(projectId: requiredString(payload, "projectId"))
        case "listProjectFolders":
            return try listProjectFolders(payload)
        case "writeProjectFile":
            return try writeProjectFile(payload)
        case "deleteProjectFile":
            return try deleteProjectFile(payload)
        case "readProjectFile":
            return try readProjectFile(payload)
        case "readProjectFileMetadata":
            return try readProjectFileMetadata(payload)
        case "writeDownloadFile":
            return try writeDownloadFile(payload)
        case "writeFileToUri":
            return try writeFileToUri(payload)
        case "createDistributionZipStreamedToUri":
            return try createDistributionZipStreamedToUri(payload)
        case "getAndroidExportAvailability":
            return try AndroidApkExport.availability()
        case "exportAndroidApkToUri":
            return try exportAndroidToUri(payload, format: .apk)
        case "exportAndroidBundleToUri":
            return try exportAndroidToUri(payload, format: .bundle)
        case "getWindowsExportAvailability":
            return try WindowsExecutableExport.availability()
        case "exportWindowsExecutableToUri":
            return try exportWindowsExecutableToUri(payload)
        case "createAndroidSigningKey":
            return try AndroidApkExport.createSigningKey(payload)
        case "readAndroidKeystore":
            return try AndroidApkExport.readKeystore(payload)
        case "encodeAndroidKeystore":
            return try AndroidApkExport.encodeKeystore(payload)
        case "openFilePicker":
            try launchFilePicker(payload)
            return true
        case "openSaveFilePicker":
            try launchSaveFilePicker(payload)
            return true
        case "openFolderPicker":
            try launchFolderPicker(payload)
            return true
        case "openArchivePicker":
            try launchArchivePicker(payload)
            return true
        case "getProjectFolderSetup":
            return projectFolderSetup.status()
        case "previewProjectFolderSetup", "confirmProjectFolderSetup":
            let uri = try requiredString(payload, "uri")
            let access = try accessFolderURL(uriString: uri, missingMessage: "Select a project folder first.")
            defer { access.stop() }
            if method == "confirmProjectFolderSetup" {
                return try projectFolderSetup.confirm(selection: access.url)
            }
            var candidate = try projectFolderSetup.preview(selection: access.url)
            candidate["uri"] = uri
            return candidate
        case "createTempFolder", "removeTempFolder", "downloadFile", "copyImportFile",
             "listImportArchive", "extractImportArchive", "listImportDirectory", "importProjectFolder":
            return try handleImportBridgeMethod(method, payload: payload)
        case "renameLegacyProjectFolder":
            return try renameLegacyProjectFolder(projectId: requiredString(payload, "projectId"))
        case "exportProjectZip":
            return try exportProjectZip(
                projectId: requiredString(payload, "projectId"),
                uri: requiredString(payload, "uri")
            )
        case "deletePickerRequest":
            try storage.deletePickerRequestFiles(requestId: requiredString(payload, "requestId"))
            return true
        case "createPublisherBuild":
            return try createPublisherBuild(payload)
        case "createPublisherZipBuild":
            return try createPublisherZipBuild(payload)
        case "digestPublisherBuildFiles":
            return try digestPublisherBuildFiles(payload)
        case "uploadPublisherBuild":
            return try uploadPublisherBuild(payload)
        case "cancelPublisherUpload":
            PublisherUploader.cancel(exportId: try requiredString(payload, "exportId"))
            return true
        case "discardPublisherBuild":
            try PublisherBuilds.discard(requiredString(payload, "path"))
            return true
        default:
            throw RouteVNError.message("Unknown iOS bridge method: \(method)")
        }
    }

    private func shouldHandleBridgeMethodInBackground(_ method: String) -> Bool {
        switch method {
        case "createDistributionZipStreamedToUri", "importProjectFolder", "exportProjectZip",
             "getAndroidExportAvailability", "exportAndroidApkToUri", "exportAndroidBundleToUri",
             "getWindowsExportAvailability", "exportWindowsExecutableToUri",
             "createAndroidSigningKey", "readAndroidKeystore", "encodeAndroidKeystore",
             "renameLegacyProjectFolder", "getProjectFolderSetup", "previewProjectFolderSetup",
             "confirmProjectFolderSetup", "createTempFolder", "removeTempFolder",
             "downloadFile", "copyImportFile", "listImportArchive", "extractImportArchive",
             "listImportDirectory":
            return true
        default:
            return false
        }
    }

    private func isPublisherBuildMethod(_ method: String) -> Bool {
        switch method {
        case "createPublisherBuild", "createPublisherZipBuild", "digestPublisherBuildFiles",
             "uploadPublisherBuild":
            return true
        default:
            return false
        }
    }

    private func handleBridgeMethodInBackground(
        _ method: String,
        payload: [String: Any],
        requestId: String?,
        queue: DispatchQueue? = nil
    ) {
        let backgroundTime = BridgeBackgroundTime(name: "RouteVN \(method)")
        (queue ?? backgroundBridgeQueue).async { [weak self] in
            defer { DispatchQueue.main.async { backgroundTime.end() } }
            guard let self else {
                return
            }

            do {
                let value = try self.handleBridgeMethod(method, payload: payload)
                if let requestId {
                    self.sendBridgeSuccess(requestId: requestId, value: value)
                }
            } catch {
                if let requestId {
                    self.sendBridgeFailure(requestId: requestId, error: error)
                } else {
                    NSLog("RouteVN iOS bridge call failed: \(error)")
                }
            }
        }
    }

    private func sendBridgeSuccess(requestId: String, value: Any) {
        let result: [String: Any] = [
            "id": requestId,
            "ok": true,
            "value": value
        ]
        evaluateJavaScriptCallback(name: "__routeVNIOSBridgeResult", result: result)
    }

    private func sendBridgeFailure(requestId: String, error: Error) {
        NSLog("RouteVN iOS bridge call failed: \(error)")
        let result: [String: Any] = [
            "id": requestId,
            "ok": false,
            "error": [
                "message": error.localizedDescription,
                "code": bridgeFailureCode(error)
            ]
        ]
        evaluateJavaScriptCallback(name: "__routeVNIOSBridgeResult", result: result)
    }

    /// The code JavaScript reads from a failed bridge call. A write refused for
    /// lack of space is "storageFull", because the system's message for it
    /// follows the device language.
    private func bridgeFailureCode(_ error: Error) -> String {
        if isStorageFull(error) {
            return "storageFull"
        }
        if let exportError = error as? AndroidApkExportError {
            return exportError.code
        }
        return (error as? ProjectFolderSetupError)?.rawValue ?? String(describing: type(of: error))
    }

    private func isStorageFull(_ error: Error) -> Bool {
        let nsError = error as NSError
        if nsError.domain == NSCocoaErrorDomain && nsError.code == CocoaError.fileWriteOutOfSpace.rawValue {
            return true
        }
        if nsError.domain == NSPOSIXErrorDomain && nsError.code == Int(ENOSPC) {
            return true
        }
        if let underlying = nsError.userInfo[NSUnderlyingErrorKey] as? Error {
            return isStorageFull(underlying)
        }
        return false
    }

    private func evaluateJavaScriptCallback(name: String, result: [String: Any]) {
        guard
            let data = try? JSONSerialization.data(withJSONObject: result),
            let json = String(data: data, encoding: .utf8)
        else {
            return
        }

        DispatchQueue.main.async { [weak self] in
            self?.webView.evaluateJavaScript(
                "(function(result){if(window.\(name)){window.\(name)(result);}})(\(json));",
                completionHandler: nil
            )
        }
    }

    private func isSmokeTestEnabled() -> Bool {
        boolValue(ProcessInfo.processInfo.environment["ROUTEVN_IOS_SMOKE_TEST"])
    }

    private func runSmokeTestIfNeeded() {
        guard isSmokeTestEnabled(), !didRunSmokeTest else {
            return
        }

        didRunSmokeTest = true
        let script = """
        (async function() {
          const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
          const bodyText = () => {
            const collectText = (node) => {
              if (!node) {
                return "";
              }
              if (node.nodeType === Node.TEXT_NODE) {
                return node.textContent || "";
              }

              let text = "";
              if (node.shadowRoot) {
                text += " " + collectText(node.shadowRoot);
              }
              for (const child of node.childNodes || []) {
                text += " " + collectText(child);
              }
              return text;
            };

            return collectText(document.body);
          };
          const postResult = (payload) => {
            window.webkit.messageHandlers.RouteVNIOS.postMessage({
              method: "smokeResult",
              payload
            });
          };

          try {
            let helperReady = false;
            let renderedText = "";
            for (let index = 0; index < 100; index += 1) {
              helperReady = window.routeVNIOSSmoke && typeof window.routeVNIOSSmoke.run === "function";
              renderedText = bodyText();
              if (helperReady && renderedText.includes("Projects")) {
                break;
              }
              await sleep(100);
            }

            if (!helperReady) {
              postResult({
                ok: false,
                error: "iOS smoke helper was not ready.",
                bodyText: bodyText().slice(0, 500)
              });
              return;
            }

            const serviceResult = await window.routeVNIOSSmoke.run();
            const finalText = bodyText();
            postResult({
              ok: true,
              hasProjectsTitle: renderedText.includes("Projects") || finalText.includes("Projects"),
              hasCreatorVersion: renderedText.includes("RouteVN Creator") || finalText.includes("RouteVN Creator"),
              serviceResult
            });
          } catch (error) {
            postResult({
              ok: false,
              error: error && error.message ? error.message : String(error),
              stack: error && error.stack ? error.stack : ""
            });
          }
        })();
        """

        webView.evaluateJavaScript(script) { _, error in
            if let error {
                NSLog("RouteVN iOS smoke script failed: \(error)")
            }
        }
    }

    private func writeSmokeResult(_ result: [String: Any]) throws {
        try FileManager.default.createDirectory(at: storage.root, withIntermediateDirectories: true)
        let data = try JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys])
        let outputURL = storage.root.appendingPathComponent("ios-smoke-result.json")
        try data.write(to: outputURL, options: .atomic)
        NSLog("RouteVN iOS smoke result written: \(outputURL.path)")
    }

    private func openDatabase(dbPath: String) throws -> OpaquePointer {
        let databaseURL = try storage.databaseURL(dbPath: dbPath)
        if let cachedDatabase = sqliteDatabases[databaseURL.path] {
            return cachedDatabase
        }
        if dbPath.hasPrefix("projects/"),
           !FileManager.default.fileExists(atPath: databaseURL.deletingLastPathComponent().path) {
            // New projects explicitly create their storage first. Opening a
            // missing external project must not create an empty replacement.
            throw RouteVNError.message("Project folder is unavailable. Reconnect its folder in setup.")
        }
        try FileManager.default.createDirectory(
            at: databaseURL.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )

        var database: OpaquePointer?
        if sqlite3_open(databaseURL.path, &database) != SQLITE_OK {
            defer {
                if database != nil {
                    sqlite3_close(database)
                }
            }
            throw RouteVNError.message("Failed to open SQLite database.")
        }

        guard let openedDatabase = database else {
            throw RouteVNError.message("Failed to open SQLite database.")
        }

        sqlite3_busy_timeout(openedDatabase, 5_000)
        _ = try executeRawSQL(openedDatabase, sql: "PRAGMA journal_mode=WAL")
        _ = try executeRawSQL(openedDatabase, sql: "PRAGMA busy_timeout=5000")
        sqliteDatabases[databaseURL.path] = openedDatabase
        return openedDatabase
    }

    private func closeDatabase(dbPath: String) {
        if let databaseURL = try? storage.databaseURL(dbPath: dbPath),
           let database = sqliteDatabases.removeValue(forKey: databaseURL.path) {
            sqlite3_close(database)
        }
    }

    private func closeSqliteDatabases() {
        for database in sqliteDatabases.values {
            // End a transaction a dead page left open first, so its write lock
            // is released even if the handle cannot close.
            if sqlite3_get_autocommit(database) == 0 {
                sqlite3_exec(database, "ROLLBACK", nil, nil, nil)
            }
            sqlite3_close(database)
        }
        sqliteDatabases.removeAll()
    }

    private func executeRawSQL(_ database: OpaquePointer, sql: String) throws -> [String: Any] {
        try executeDatabaseStatement(database, sql: sql, args: [])
    }

    private func queryDatabase(
        _ database: OpaquePointer,
        sql: String,
        args: [Any]
    ) throws -> [[String: Any]] {
        let statement = try prepareStatement(database, sql: sql, args: args)
        defer {
            sqlite3_finalize(statement)
        }

        var rows: [[String: Any]] = []
        while true {
            let stepResult = sqlite3_step(statement)
            if stepResult == SQLITE_DONE {
                return rows
            }
            if stepResult != SQLITE_ROW {
                throw sqliteError(database)
            }

            var row: [String: Any] = [:]
            for index in 0..<sqlite3_column_count(statement) {
                let columnName = String(cString: sqlite3_column_name(statement, index))
                row[columnName] = columnValue(statement, index: index)
            }
            rows.append(row)
        }
    }

    private func executeDatabaseStatement(
        _ database: OpaquePointer,
        sql: String,
        args: [Any]
    ) throws -> [String: Any] {
        let statement = try prepareStatement(database, sql: sql, args: args)
        defer {
            sqlite3_finalize(statement)
        }

        while true {
            let stepResult = sqlite3_step(statement)
            if stepResult == SQLITE_DONE {
                return ["rowsAffected": Int(sqlite3_changes(database))]
            }
            if stepResult == SQLITE_ROW {
                continue
            }
            throw sqliteError(database)
        }
    }

    private func prepareStatement(
        _ database: OpaquePointer,
        sql: String,
        args: [Any]
    ) throws -> OpaquePointer {
        var statement: OpaquePointer?
        if sqlite3_prepare_v2(database, sql, -1, &statement, nil) != SQLITE_OK {
            throw sqliteError(database)
        }

        guard let preparedStatement = statement else {
            throw RouteVNError.message("Failed to prepare SQLite statement.")
        }

        do {
            try bindStatementArgs(preparedStatement, args: args)
            return preparedStatement
        } catch {
            sqlite3_finalize(preparedStatement)
            throw error
        }
    }

    private func bindStatementArgs(_ statement: OpaquePointer, args: [Any]) throws {
        for (index, arg) in args.enumerated() {
            let bindIndex = Int32(index + 1)
            if arg is NSNull {
                sqlite3_bind_null(statement, bindIndex)
            } else if let number = arg as? NSNumber {
                if CFGetTypeID(number) == CFBooleanGetTypeID() {
                    sqlite3_bind_int64(statement, bindIndex, number.boolValue ? 1 : 0)
                } else if floor(number.doubleValue) == number.doubleValue {
                    sqlite3_bind_int64(statement, bindIndex, number.int64Value)
                } else {
                    sqlite3_bind_double(statement, bindIndex, number.doubleValue)
                }
            } else if let object = arg as? [String: Any],
                      stringValue(object["__routevn_sql_type"]) == "bytes",
                      let values = object["data"] as? [Any] {
                let bytes = try values.map { value -> UInt8 in
                    guard let number = value as? NSNumber else {
                        throw RouteVNError.message("Invalid SQLite byte value.")
                    }
                    return UInt8(truncating: number)
                }
                _ = bytes.withUnsafeBytes { buffer in
                    sqlite3_bind_blob(statement, bindIndex, buffer.baseAddress, Int32(buffer.count), sqliteTransient)
                }
            } else {
                sqlite3_bind_text(statement, bindIndex, String(describing: arg), -1, sqliteTransient)
            }
        }
    }

    private func columnValue(_ statement: OpaquePointer, index: Int32) -> Any {
        switch sqlite3_column_type(statement, index) {
        case SQLITE_INTEGER:
            return NSNumber(value: sqlite3_column_int64(statement, index))
        case SQLITE_FLOAT:
            return NSNumber(value: sqlite3_column_double(statement, index))
        case SQLITE_BLOB:
            let byteCount = Int(sqlite3_column_bytes(statement, index))
            guard let bytes = sqlite3_column_blob(statement, index), byteCount > 0 else {
                return [
                    "__routevn_sql_type": "bytes",
                    "base64": ""
                ]
            }
            let data = Data(bytes: bytes, count: byteCount)
            return [
                "__routevn_sql_type": "bytes",
                "base64": data.base64EncodedString()
            ]
        case SQLITE_NULL:
            return NSNull()
        case SQLITE_TEXT:
            fallthrough
        default:
            guard let text = sqlite3_column_text(statement, index) else {
                return ""
            }
            return String(cString: text)
        }
    }

    private func sqliteError(_ database: OpaquePointer) -> RouteVNError {
        if let message = sqlite3_errmsg(database) {
            return .message(String(cString: message))
        }
        return .message("SQLite operation failed.")
    }

    private func writeProjectFile(_ payload: [String: Any]) throws -> [String: Any] {
        let projectId = try storage.safePathSegment(requiredString(payload, "projectId"))
        let fileId = try storage.safePathSegment(requiredString(payload, "fileId"))
        let mimeType = normalizeMimeType(stringValue(payload["mimeType"]))
        let base64 = try requiredString(payload, "base64")
        guard let data = Data(base64Encoded: base64) else {
            throw RouteVNError.message("Invalid project file payload.")
        }

        try storage.ensureProjectDirectories(projectId: projectId)
        try storage.writeProjectFile(
            projectId: projectId,
            fileId: fileId,
            data: data,
            mimeType: mimeType
        )

        return [
            "url": storage.projectFileURL(projectId: projectId, fileId: fileId, mimeType: mimeType)
        ]
    }

    private func readProjectFile(_ payload: [String: Any]) throws -> [String: Any] {
        let projectId = try storage.safePathSegment(requiredString(payload, "projectId"))
        let fileId = try storage.safePathSegment(requiredString(payload, "fileId"))
        let fileURL = try storage.projectFilePath(projectId: projectId, fileId: fileId)
        guard FileManager.default.fileExists(atPath: fileURL.path) else {
            throw RouteVNError.message("Project file was not found.")
        }

        return [
            "base64": try Data(contentsOf: fileURL).base64EncodedString(),
            "mimeType": try storage.projectFileMimeType(projectId: projectId, fileId: fileId)
        ]
    }

    private func deleteProjectFile(_ payload: [String: Any]) throws -> [String: Any] {
        let projectId = try storage.safePathSegment(requiredString(payload, "projectId"))
        let fileId = try storage.safePathSegment(requiredString(payload, "fileId"))
        try storage.deleteProjectFile(projectId: projectId, fileId: fileId)
        return ["deleted": true]
    }

    private func readProjectFileMetadata(_ payload: [String: Any]) throws -> [String: Any] {
        let projectId = try storage.safePathSegment(requiredString(payload, "projectId"))
        let fileId = try storage.safePathSegment(requiredString(payload, "fileId"))
        let fileURL = try storage.projectFilePath(projectId: projectId, fileId: fileId)
        guard FileManager.default.fileExists(atPath: fileURL.path) else {
            throw RouteVNError.message("Project file was not found.")
        }

        let attributes = try FileManager.default.attributesOfItem(atPath: fileURL.path)
        return [
            "mimeType": try storage.projectFileMimeType(projectId: projectId, fileId: fileId),
            "size": NSNumber(value: attributes[.size] as? Int64 ?? 0)
        ]
    }

    private func writeDownloadFile(_ payload: [String: Any]) throws -> String {
        let filename = sanitizeFilename(stringValue(payload["filename"]), fallback: "download")
        let base64 = try requiredString(payload, "base64")
        guard let data = Data(base64Encoded: base64) else {
            throw RouteVNError.message("Invalid download payload.")
        }

        let outputURL = try storage.downloadURL(filename: filename)
        try data.write(to: outputURL, options: .atomic)
        return outputURL.absoluteString
    }

    private func writeFileToUri(_ payload: [String: Any]) throws -> String {
        let uri = try requiredString(payload, "uri")
        let base64 = try requiredString(payload, "base64")
        guard let data = Data(base64Encoded: base64) else {
            throw RouteVNError.message("Invalid file payload.")
        }
        if SaveFileDestinations.isSaveURI(uri) {
            let result = try saveFileDestinations.write(to: uri) { stagedURL in
                try data.write(to: stagedURL, options: .atomic)
            }
            return result.url.absoluteString
        }
        guard let url = URL(string: uri), url.isFileURL else {
            throw RouteVNError.message("Only file URLs are supported by the iOS save path.")
        }

        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        try data.write(to: url, options: .atomic)
        return url.absoluteString
    }

    private func resizedWebIconData(_ sourceData: Data, size: CGFloat) throws -> Data {
        guard let sourceImage = UIImage(data: sourceData) else {
            throw RouteVNError.message("The Web application icon could not be decoded.")
        }

        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = false
        let targetSize = CGSize(width: size, height: size)
        let renderer = UIGraphicsImageRenderer(size: targetSize, format: format)
        let resizedImage = renderer.image { _ in
            sourceImage.draw(in: CGRect(origin: .zero, size: targetSize))
        }
        guard let pngData = resizedImage.pngData() else {
            throw RouteVNError.message("The Web application icon could not be encoded.")
        }
        return pngData
    }

    private func createDistributionZipStreamedToUri(
        _ payload: [String: Any],
        progress: TransferProgress? = nil
    ) throws -> [String: Any] {
        let projectId = try storage.safePathSegment(requiredString(payload, "projectId"))
        let uri = try requiredString(payload, "uri")
        let instructionsJson = try requiredString(payload, "instructionsJson")
        if SaveFileDestinations.isSaveURI(uri) {
            let result = try saveFileDestinations.write(to: uri) { stagedURL in
                var stagedPayload = payload
                stagedPayload["uri"] = stagedURL.absoluteString
                return try self.createDistributionZipStreamedToUri(stagedPayload, progress: progress)
            }
            var exported = result.value
            exported["uri"] = result.url.absoluteString
            return exported
        }
        guard let targetURL = URL(string: uri), targetURL.isFileURL else {
            throw RouteVNError.message("Only file URLs are supported by the iOS ZIP export path.")
        }

        let usePartFile = boolValue(payload["usePartFile"])
        let workURL = usePartFile ? URL(fileURLWithPath: targetURL.path + ".part") : targetURL
        let didAccess = targetURL.startAccessingSecurityScopedResource()
        defer {
            if didAccess {
                targetURL.stopAccessingSecurityScopedResource()
            }
        }

        let plan = try createDistributionPackagePlan(
            projectId: projectId,
            fileEntries: payload["fileEntries"] as? [[String: Any]] ?? [],
            instructionsJson: instructionsJson
        )

        try FileManager.default.createDirectory(
            at: targetURL.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        try FileManager.default.removeItemIfExists(at: workURL)

        do {
            let writer = try RouteVNZipStreamWriter(fileURL: workURL)
            try writeDistributionPackageBin(plan: plan, writer: writer, progress: progress)
            if let indexHtml = optionalString(payload, key: "indexHtml") {
                try writer.addDataEntry(name: "index.html", data: Data(indexHtml.utf8))
            }
            if let mainJs = optionalString(payload, key: "mainJs") {
                try writer.addDataEntry(name: "main.js", data: Data(mainJs.utf8))
            }
            if let manifestJson = optionalString(payload, key: "manifestJson") {
                try writer.addDataEntry(name: "manifest.webmanifest", data: Data(manifestJson.utf8))
            }
            if let requestedWebIconFileId = optionalString(payload, key: "webIconFileId") {
                let webIconFileId = try storage.safePathSegment(requestedWebIconFileId)
                let webIconURL = try storage.projectFilePath(
                    projectId: projectId,
                    fileId: webIconFileId
                )
                guard FileManager.default.fileExists(atPath: webIconURL.path) else {
                    throw RouteVNError.message("The Web application icon could not be exported.")
                }
                let sourceData = try Data(contentsOf: webIconURL)
                let webIconVariants = [
                    ("app-icon-192.png", CGFloat(192)),
                    ("app-icon-512.png", CGFloat(512))
                ]
                for (fileName, size) in webIconVariants {
                    try writer.addDataEntry(
                        name: fileName,
                        data: try resizedWebIconData(sourceData, size: size)
                    )
                }
            }
            let zipBytes = try writer.finalize()

            if usePartFile {
                try FileManager.default.removeItemIfExists(at: targetURL)
                try FileManager.default.moveItem(at: workURL, to: targetURL)
            }

            return [
                "uri": targetURL.absoluteString,
                "stats": plan.stats.dictionary(zipBytes: zipBytes)
            ]
        } catch {
            if usePartFile {
                try? FileManager.default.removeItemIfExists(at: workURL)
            }
            throw error
        }
    }

    /// Exports an APK or an App Bundle to the chosen location. The payload's
    /// `signingKey` signs it; a bundle needs one.
    private func exportAndroidToUri(
        _ payload: [String: Any],
        format: AndroidApkExport.Format
    ) throws -> [String: Any] {
        let uri = try requiredString(payload, "uri")
        if SaveFileDestinations.isSaveURI(uri) {
            let result = try saveFileDestinations.write(to: uri) { stagedURL in
                var stagedPayload = payload
                stagedPayload["uri"] = stagedURL.absoluteString
                return try self.exportAndroidToUri(stagedPayload, format: format)
            }
            var exported = result.value
            exported["uri"] = result.url.absoluteString
            return exported
        }
        guard let targetURL = URL(string: uri), targetURL.isFileURL else {
            throw RouteVNError.message("Only file URLs are supported by the iOS Android export path.")
        }
        let projectId = try storage.safePathSegment(requiredString(payload, "projectId"))
        let assets = try nativeExportAssets(projectId: projectId, payload: payload)
        let iconFileId = try storage.safePathSegment(requiredString(payload, "iconFileId"))
        let iconURL = try storage.projectFilePath(projectId: projectId, fileId: iconFileId)
        guard FileManager.default.fileExists(atPath: iconURL.path) else {
            throw RouteVNError.message("The Android application icon could not be exported.")
        }
        guard let versionCode = payload["versionCode"] as? NSNumber else {
            throw RouteVNError.message("versionCode is required.")
        }
        var request: [String: Any] = [
            "assets": assets,
            "instructionsJson": try requiredString(payload, "instructionsJson"),
            "applicationId": try requiredString(payload, "applicationId"),
            "applicationName": try requiredString(payload, "applicationName"),
            "versionName": try requiredString(payload, "versionName"),
            "versionCode": versionCode,
            "orientation": try requiredString(payload, "orientation"),
            "iconPath": iconURL.path,
            "iconBackgroundColor": try requiredString(payload, "iconBackgroundColor"),
            "splashBackgroundColor": try requiredString(payload, "splashBackgroundColor")
        ]
        for (fileIdKey, pathKey) in [
            ("adaptiveIconFileId", "adaptiveIconPath"),
            ("splashIconFileId", "splashIconPath")
        ] {
            if let value = payload[fileIdKey], !(value is NSNull) {
                let fileId = try storage.safePathSegment(requiredString(payload, fileIdKey))
                let fileURL = try storage.projectFilePath(projectId: projectId, fileId: fileId)
                var isDirectory: ObjCBool = false
                guard FileManager.default.fileExists(atPath: fileURL.path, isDirectory: &isDirectory), !isDirectory.boolValue else {
                    throw RouteVNError.message("Required project file is missing: \(fileId)")
                }
                request[pathKey] = fileURL.path
            }
        }
        if let signingKey = payload["signingKey"] as? [String: Any] {
            request["signingKey"] = signingKey
        }
        let progress = AndroidApkExportProgress(exportId: try requiredString(payload, "exportId")) { [weak self] json in
            self?.webView.evaluateJavaScript(
                "window.__routeVNApkExportProgress && window.__routeVNApkExportProgress(\(json));",
                completionHandler: nil
            )
        }
        return try AndroidApkExport.export(request: request, format: format, to: targetURL, progress: progress)
    }

    /// The project files a native export packages, from the payload's
    /// `fileEntries`. A file missing from the project is left out.
    private func nativeExportAssets(projectId: String, payload: [String: Any]) throws -> [[String: Any]] {
        var assets: [[String: Any]] = []
        for entry in payload["fileEntries"] as? [[String: Any]] ?? [] {
            let fileId = try storage.safePathSegment(requiredString(entry, "id"))
            let fileURL = try storage.projectFilePath(projectId: projectId, fileId: fileId)
            guard FileManager.default.fileExists(atPath: fileURL.path) else {
                NSLog("Skipping missing file during native iOS export: \(fileId)")
                continue
            }
            let mime = try resolveDistributionAssetMimeType(
                projectId: projectId,
                fileId: fileId,
                fileURL: fileURL,
                preferredMimeType: stringValue(entry["mimeType"])
            )
            assets.append(["id": fileId, "path": fileURL.path, "mime": mime])
        }
        return assets
    }

    /// Exports a portable Windows executable to the chosen location.
    private func exportWindowsExecutableToUri(_ payload: [String: Any]) throws -> [String: Any] {
        let uri = try requiredString(payload, "uri")
        if SaveFileDestinations.isSaveURI(uri) {
            let result = try saveFileDestinations.write(to: uri) { stagedURL in
                var stagedPayload = payload
                stagedPayload["uri"] = stagedURL.absoluteString
                return try self.exportWindowsExecutableToUri(stagedPayload)
            }
            var exported = result.value
            exported["uri"] = result.url.absoluteString
            return exported
        }
        guard let targetURL = URL(string: uri), targetURL.isFileURL else {
            throw RouteVNError.message("Only file URLs are supported by the iOS Windows export path.")
        }
        let projectId = try storage.safePathSegment(requiredString(payload, "projectId"))
        let iconFileId = try storage.safePathSegment(requiredString(payload, "iconFileId"))
        let iconURL = try storage.projectFilePath(projectId: projectId, fileId: iconFileId)
        guard FileManager.default.fileExists(atPath: iconURL.path) else {
            throw RouteVNError.message("Required project file is missing: \(iconFileId)")
        }
        var request: [String: Any] = [
            "assets": try nativeExportAssets(projectId: projectId, payload: payload),
            "instructionsJson": try requiredString(payload, "instructionsJson"),
            "title": try requiredString(payload, "title"),
            "version": try requiredString(payload, "version"),
            "applicationIdentifier": try requiredString(payload, "applicationIdentifier"),
            "iconPath": iconURL.path
        ]
        for key in ["publisher", "description", "copyright"] {
            if let value = payload[key] as? String, !value.isEmpty {
                request[key] = value
            }
        }
        let progress = AndroidApkExportProgress(exportId: try requiredString(payload, "exportId")) { [weak self] json in
            self?.webView.evaluateJavaScript(
                "window.__routeVNApkExportProgress && window.__routeVNApkExportProgress(\(json));",
                completionHandler: nil
            )
        }
        return try WindowsExecutableExport.export(request: request, to: targetURL, progress: progress)
    }

    private func createDistributionPackagePlan(
        projectId: String,
        fileEntries: [[String: Any]],
        instructionsJson: String
    ) throws -> RouteVNPackageBinPlan {
        var assets: [RouteVNDistributionAsset] = []
        var missingFileCount = 0

        for entry in fileEntries {
            let requestedFileId = stringValue(entry["id"]).isEmpty ?
                stringValue(entry["fileId"]) :
                stringValue(entry["id"])
            if requestedFileId.isEmpty {
                continue
            }

            let fileId = try storage.safePathSegment(requestedFileId)
            let fileURL = try storage.projectFilePath(projectId: projectId, fileId: fileId)
            guard FileManager.default.fileExists(atPath: fileURL.path) else {
                missingFileCount += 1
                NSLog("Skipping missing file during native iOS ZIP export: \(fileId)")
                continue
            }

            let attributes = try FileManager.default.attributesOfItem(atPath: fileURL.path)
            let size = (attributes[.size] as? NSNumber)?.uint64Value ?? 0
            let mimeType = try resolveDistributionAssetMimeType(
                projectId: projectId,
                fileId: fileId,
                fileURL: fileURL,
                preferredMimeType: stringValue(entry["mimeType"])
            )
            let sha256 = size == 0 ? "" : try sha256Hex(fileURL: fileURL)
            assets.append(
                RouteVNDistributionAsset(
                    id: fileId,
                    mimeType: mimeType,
                    fileURL: fileURL,
                    size: size,
                    sha256: sha256
                )
            )
        }

        return try buildPackageBinPlan(
            assets: assets,
            instructionsJson: instructionsJson,
            missingFileCount: missingFileCount
        )
    }

    private func resolveDistributionAssetMimeType(
        projectId: String,
        fileId: String,
        fileURL: URL,
        preferredMimeType: String
    ) throws -> String {
        let normalizedPreferredMimeType = normalizeMimeType(preferredMimeType)
        if !isUnreliableMimeType(normalizedPreferredMimeType) {
            return normalizedPreferredMimeType
        }

        let storedMimeType = try storage.projectFileMimeType(projectId: projectId, fileId: fileId)
        if !isUnreliableMimeType(storedMimeType) {
            return storedMimeType
        }

        return mimeTypeForURL(fileURL, fallbackName: fileId)
    }

    private func buildPackageBinPlan(
        assets: [RouteVNDistributionAsset],
        instructionsJson: String,
        missingFileCount: Int
    ) throws -> RouteVNPackageBinPlan {
        let instructionsData = Data(instructionsJson.utf8)
        let instructionsSha256 = instructionsData.isEmpty ? "" : sha256Hex(data: instructionsData)
        var assetEntries: [String: Any] = [:]
        var chunkPayloads: [RouteVNChunkPayload] = []
        var chunkIndexById: [String: Int] = [:]
        var rawAssetBytes: UInt64 = 0
        var chunkReferenceCount = 0

        func registerChunk(id: String, size: UInt64, source: RouteVNChunkSource) {
            if chunkIndexById[id] != nil {
                return
            }
            chunkIndexById[id] = chunkPayloads.count
            chunkPayloads.append(RouteVNChunkPayload(id: id, size: size, source: source))
        }

        for asset in assets {
            rawAssetBytes += asset.size
            let chunkIds = asset.size == 0 ? [] : [asset.sha256]
            if asset.size > 0 {
                registerChunk(
                    id: asset.sha256,
                    size: asset.size,
                    source: .file(asset.fileURL)
                )
                chunkReferenceCount += 1
            }

            assetEntries[asset.id] = [
                "encoding": "raw",
                "mime": asset.mimeType,
                "size": NSNumber(value: asset.size),
                "chunks": chunkIds
            ]
        }

        let instructionChunkIds = instructionsData.isEmpty ? [] : [instructionsSha256]
        if !instructionsData.isEmpty {
            registerChunk(
                id: instructionsSha256,
                size: UInt64(instructionsData.count),
                source: .data(instructionsData)
            )
            chunkReferenceCount += 1
        }

        var chunks: [String: Any] = [:]
        var currentChunkOffset: UInt64 = 0
        for chunk in chunkPayloads {
            chunks[chunk.id] = [
                "start": NSNumber(value: currentChunkOffset),
                "length": NSNumber(value: chunk.size),
                "sha256": chunk.id
            ]
            currentChunkOffset += chunk.size
        }

        let manifest: [String: Any] = [
            "chunking": [
                "algorithm": "none",
                "mode": "whole-file-only"
            ],
            "chunks": chunks,
            "assets": assetEntries,
            "atlases": [:],
            "instructions": [
                "encoding": "raw",
                "mime": "application/json",
                "size": NSNumber(value: instructionsData.count),
                "chunks": instructionChunkIds
            ]
        ]

        let manifestData = try JSONSerialization.data(withJSONObject: manifest, options: [.sortedKeys])
        if manifestData.count > Int(UInt32.max) {
            throw RouteVNError.message("Bundle manifest is too large.")
        }

        let headerData = try createBundleHeader(manifestLength: manifestData.count)
        let packageBinBytes =
            UInt64(headerData.count) + UInt64(manifestData.count) + currentChunkOffset
        let sourceBytes = rawAssetBytes + UInt64(instructionsData.count)
        let stats = RouteVNDistributionZipStats(
            assetCount: assets.count,
            missingFileCount: missingFileCount,
            rawAssetBytes: rawAssetBytes,
            packageBinBytes: packageBinBytes,
            uniqueChunkCount: chunkPayloads.count,
            chunkReferenceCount: chunkReferenceCount,
            storedChunkBytes: currentChunkOffset,
            dedupedBytes: sourceBytes > currentChunkOffset ? sourceBytes - currentChunkOffset : 0
        )

        return RouteVNPackageBinPlan(
            headerData: headerData,
            manifestData: manifestData,
            chunkPayloads: chunkPayloads,
            stats: stats
        )
    }

    /// Adds package.bin to a ZIP. Its chunks are read twice, for the CRC-32
    /// and to copy them; progress counts both reads.
    private func writeDistributionPackageBin(
        plan: RouteVNPackageBinPlan,
        writer: RouteVNZipStreamWriter,
        progress: TransferProgress? = nil
    ) throws {
        var done: UInt64 = 0
        let onBytes = { (count: UInt64) in
            done += count
            progress?.update(current: done)
        }
        progress?.start(total: plan.stats.storedChunkBytes * 2)
        var crc32 = RouteVNCRC32()
        crc32.update(plan.headerData)
        crc32.update(plan.manifestData)
        try updateCRC32ForChunkPayloads(plan.chunkPayloads, crc32: &crc32, onBytes: onBytes)

        try writer.addEntry(
            name: "package.bin",
            size: plan.stats.packageBinBytes,
            crc32: crc32.finalize()
        ) {
            try writer.writeEntryData(plan.headerData)
            try writer.writeEntryData(plan.manifestData)
            try writeChunkPayloads(plan.chunkPayloads, writer: writer, onBytes: onBytes)
        }
        progress?.finish(current: done)
    }

    private func updateCRC32ForChunkPayloads(
        _ chunkPayloads: [RouteVNChunkPayload],
        crc32: inout RouteVNCRC32,
        onBytes: (UInt64) -> Void
    ) throws {
        for payload in chunkPayloads {
            switch payload.source {
            case .data(let data):
                crc32.update(data)
                onBytes(UInt64(data.count))
            case .file(let url):
                try forEachFileChunk(url) { data in
                    crc32.update(data)
                    onBytes(UInt64(data.count))
                }
            }
        }
    }

    private func writeChunkPayloads(
        _ chunkPayloads: [RouteVNChunkPayload],
        writer: RouteVNZipStreamWriter,
        onBytes: (UInt64) -> Void
    ) throws {
        for payload in chunkPayloads {
            switch payload.source {
            case .data(let data):
                try writer.writeEntryData(data)
                onBytes(UInt64(data.count))
            case .file(let url):
                try writer.writeFileContents(url, onWrite: onBytes)
            }
        }
    }

    // MARK: RouteVN Publisher builds

    /// Progress of a publisher build or upload, sent to JavaScript tagged
    /// with the call's export ID.
    private func publisherProgress(_ payload: [String: Any], phase: String) -> TransferProgress {
        let exportId = stringValue(payload["exportId"])
        return TransferProgress { [weak self] current, total in
            self?.evaluateJavaScriptCallback(name: "__routeVNPublisherUploadProgress", result: [
                "exportId": exportId,
                "phase": phase,
                "current": NSNumber(value: current),
                "total": NSNumber(value: total)
            ])
        }
    }

    /// A version's build, made from the Web export as the desktop app makes
    /// it: package.bin on its own (`kind: "package"`) or the whole Web export
    /// ZIP (`kind: "zip"`), each project file copied from disk.
    private func createPublisherBuild(_ payload: [String: Any]) throws -> [String: Any] {
        let projectId = try storage.safePathSegment(requiredString(payload, "projectId"))
        let kind = try requiredString(payload, "kind")
        guard kind == "package" || kind == "zip" else {
            throw CodedError("buildFailed", "unknown build kind \(kind)")
        }
        let progress = publisherProgress(payload, phase: "writePackage")
        return try PublisherBuilds.build(suffix: kind == "zip" ? ".zip" : ".bin") { url in
            if kind == "zip" {
                var zipPayload = payload
                zipPayload["uri"] = url.absoluteString
                zipPayload["usePartFile"] = false
                _ = try createDistributionZipStreamedToUri(zipPayload, progress: progress)
                return
            }
            let plan = try createDistributionPackagePlan(
                projectId: projectId,
                fileEntries: payload["fileEntries"] as? [[String: Any]] ?? [],
                instructionsJson: requiredString(payload, "instructionsJson")
            )
            try writePackageBin(plan: plan, to: url, progress: progress)
        }
    }

    /// Writes package.bin as a file of its own.
    private func writePackageBin(
        plan: RouteVNPackageBinPlan,
        to url: URL,
        progress: TransferProgress
    ) throws {
        let handle = try FileHandle(forWritingTo: url)
        defer { try? handle.close() }
        try handle.truncate(atOffset: 0)
        var written: UInt64 = 0
        progress.start(total: plan.stats.storedChunkBytes)
        try handle.write(contentsOf: plan.headerData)
        try handle.write(contentsOf: plan.manifestData)
        for payload in plan.chunkPayloads {
            switch payload.source {
            case .data(let data):
                try handle.write(contentsOf: data)
                written += UInt64(data.count)
                progress.update(current: written)
            case .file(let fileURL):
                try forEachFileChunk(fileURL) { data in
                    try handle.write(contentsOf: data)
                    written += UInt64(data.count)
                    progress.update(current: written)
                }
            }
        }
        try handle.synchronize()
        progress.finish(current: written)
    }

    /// A ZIP Creator lists, such as an asset pack's or a project template's:
    /// project files by ID, copied from disk, bytes it made as base64, and
    /// folders.
    private func createPublisherZipBuild(_ payload: [String: Any]) throws -> [String: Any] {
        let projectId = try storage.safePathSegment(requiredString(payload, "projectId"))
        var entries: [PublisherBuilds.ZipEntry] = []
        for entry in payload["entries"] as? [[String: Any]] ?? [] {
            let name = try requiredString(entry, "name")
            switch stringValue(entry["kind"]) {
            case "file":
                let fileId = try storage.safePathSegment(requiredString(entry, "fileId"))
                entries.append(.file(
                    name: name,
                    url: try storage.projectFilePath(projectId: projectId, fileId: fileId)
                ))
            case "bytes":
                guard let data = Data(base64Encoded: stringValue(entry["base64"])) else {
                    throw CodedError("buildFailed", "the bytes of \(name) are not base64")
                }
                entries.append(.bytes(name: name, data: data))
            case "folder":
                entries.append(.folder(name: name))
            default:
                throw CodedError("buildFailed", "unknown entry kind for \(name)")
            }
        }
        return try PublisherBuilds.createZipBuild(
            entries: entries,
            progress: publisherProgress(payload, phase: "writeZip")
        )
    }

    private func digestPublisherBuildFiles(_ payload: [String: Any]) throws -> [[String: Any]] {
        let projectId = try storage.safePathSegment(requiredString(payload, "projectId"))
        var urls: [URL] = []
        for fileId in payload["fileIds"] as? [String] ?? [] {
            urls.append(try storage.projectFilePath(projectId: projectId, fileId: storage.safePathSegment(fileId)))
        }
        return try PublisherBuilds.digestFiles(urls, progress: publisherProgress(payload, phase: "readFiles"))
    }

    /// POSTs a build to a prepared upload's signed form. A debug build can
    /// send it over http to a RouteVN API running on this machine.
    private func uploadPublisherBuild(_ payload: [String: Any]) throws -> Bool {
        let fileURL = try PublisherBuilds.ownedBuild(requiredString(payload, "path"))
        var fields: [(String, String)] = []
        for pair in payload["fields"] as? [[Any]] ?? [] {
            guard pair.count == 2, let name = pair[0] as? String, let value = pair[1] as? String else {
                throw CodedError("uploadFailed", "a form field is not a name and a value")
            }
            fields.append((name, value))
        }
        #if DEBUG
        let allowLoopbackHttp = true
        #else
        let allowLoopbackHttp = false
        #endif
        let url = try PublisherUploader.validate(
            requiredString(payload, "url"),
            allowLoopbackHttp: allowLoopbackHttp
        )
        try PublisherUploader(exportId: requiredString(payload, "exportId")).upload(
            fileURL: fileURL,
            to: url,
            fields: fields,
            progress: publisherProgress(payload, phase: "upload")
        )
        return true
    }

    private func launchFilePicker(_ payload: [String: Any]) throws {
        guard pendingDocumentPicker == nil else {
            throw RouteVNError.message("Another document picker is already open.")
        }

        let requestId = try storage.safePathSegment(requiredString(payload, "requestId"))
        try storage.deletePickerRequestFiles(requestId: requestId)
        let contentTypes = resolveAcceptedContentTypes(stringValue(payload["accept"]))

        pendingDocumentPicker = PendingDocumentPicker(
            kind: .file,
            requestId: requestId,
            multiple: boolValue(payload["multiple"]),
            writable: false,
            contentTypes: contentTypes,
            maxFileBytes: payload["maxFileBytes"] as? Int
        )

        if contentTypes.allSatisfy({ $0.conforms(to: .image) || $0.conforms(to: .movie) }) {
            presentMediaSourcePicker()
        } else {
            presentFileDocumentPicker()
        }
    }

    private func presentMediaSourcePicker() {
        let sourcePicker = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
        sourcePicker.addAction(UIAlertAction(title: "Photo Library", style: .default) { [weak self, weak sourcePicker] _ in
            sourcePicker?.dismiss(animated: true) {
                self?.presentPhotoLibraryPicker()
            }
        })
        sourcePicker.addAction(UIAlertAction(title: "Choose Files", style: .default) { [weak self, weak sourcePicker] _ in
            sourcePicker?.dismiss(animated: true) {
                self?.presentFileDocumentPicker()
            }
        })
        sourcePicker.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in
            guard let self, let pending = self.pendingDocumentPicker else { return }
            self.pendingDocumentPicker = nil
            self.sendFilePickerResult(["requestId": pending.requestId, "files": []])
        })
        if let popover = sourcePicker.popoverPresentationController {
            popover.sourceView = view
            popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY, width: 0, height: 0)
            popover.permittedArrowDirections = []
        }
        present(sourcePicker, animated: true)
    }

    private func presentFileDocumentPicker() {
        guard let pending = pendingDocumentPicker else { return }
        let picker = UIDocumentPickerViewController(
            forOpeningContentTypes: pending.contentTypes,
            asCopy: pending.maxFileBytes == nil
        )
        picker.allowsMultipleSelection = pending.multiple
        picker.delegate = self
        present(picker, animated: true)
    }

    private func presentPhotoLibraryPicker() {
        guard let pending = pendingDocumentPicker else { return }
        var configuration = PHPickerConfiguration()
        let includesImages = pending.contentTypes.contains { $0.conforms(to: .image) }
        let includesVideos = pending.contentTypes.contains { $0.conforms(to: .movie) }
        configuration.filter = includesImages && includesVideos
            ? .any(of: [.images, .videos])
            : (includesVideos ? .videos : .images)
        configuration.selectionLimit = pending.multiple ? 0 : 1
        configuration.selection = .ordered
        configuration.preferredAssetRepresentationMode = .compatible
        let picker = PHPickerViewController(configuration: configuration)
        picker.delegate = self
        picker.isModalInPresentation = true
        present(picker, animated: true)
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let pending = pendingDocumentPicker else { return }
        let selectedResults = pending.multiple ? results : Array(results.prefix(1))

        Task { @MainActor in
            defer { pendingDocumentPicker = nil }
            do {
                var files: [[String: Any]] = []
                for (index, result) in selectedResults.enumerated() {
                    do {
                        if result.itemProvider.hasItemConformingToTypeIdentifier(UTType.movie.identifier) {
                            files.append(try await createPickedVideoResult(
                                result.itemProvider,
                                pending: pending,
                                index: index
                            ))
                            continue
                        }
                        let photo = try await readPickedPhoto(
                            result.itemProvider,
                            contentTypes: pending.contentTypes,
                            maxFileBytes: pending.maxFileBytes,
                            index: index
                        )
                        files.append(try createPickerFileResult(
                            requestId: pending.requestId,
                            data: photo.data,
                            maxFileBytes: pending.maxFileBytes,
                            displayName: photo.filename,
                            mimeType: photo.mimeType,
                            index: index
                        ))
                    } catch let oversized as OversizedPickerFile {
                        files.append(oversized.descriptor(requestId: pending.requestId))
                    }
                }
                sendFilePickerResult(["requestId": pending.requestId, "files": files])
            } catch {
                try? storage.deletePickerRequestFiles(requestId: pending.requestId)
                sendFilePickerError(requestId: pending.requestId, message: "Failed to load selected media.")
            }
        }
    }

    private func createPickedVideoResult(
        _ provider: NSItemProvider,
        pending: PendingDocumentPicker,
        index: Int
    ) async throws -> [String: Any] {
        let temporaryDirectory = FileManager.default.temporaryDirectory
            .appendingPathComponent("routevn-video-\(pending.requestId)-\(index)", isDirectory: true)
        try FileManager.default.createDirectory(at: temporaryDirectory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: temporaryDirectory) }

        let sourceURL: URL = try await withCheckedThrowingContinuation { continuation in
            provider.loadFileRepresentation(forTypeIdentifier: UTType.movie.identifier) { url, error in
                do {
                    if let error { throw error }
                    guard let url else { throw RouteVNError.message("The selected video is unavailable.") }
                    // The provider deletes its URL after this callback returns.
                    try OversizedPickerFile.check(url, name: url.lastPathComponent, limit: pending.maxFileBytes)
                    let copyURL = temporaryDirectory.appendingPathComponent(url.lastPathComponent)
                    try FileManager.default.copyItem(at: url, to: copyURL)
                    continuation.resume(returning: copyURL)
                } catch {
                    continuation.resume(throwing: error)
                }
            }
        }

        if let sourceType = UTType(filenameExtension: sourceURL.pathExtension),
           pending.contentTypes.contains(where: { sourceType.conforms(to: $0) }) {
            return try createPickerFileResult(requestId: pending.requestId, sourceURL: sourceURL, index: index, maxFileBytes: pending.maxFileBytes)
        }

        // Camera videos are commonly MOV; the Videos page accepts MP4 only.
        guard pending.contentTypes.contains(where: { UTType.mpeg4Movie.conforms(to: $0) }),
              let exporter = AVAssetExportSession(
                asset: AVURLAsset(url: sourceURL),
                presetName: AVAssetExportPresetHighestQuality
              ), exporter.supportedFileTypes.contains(.mp4) else {
            throw RouteVNError.message("The selected video cannot be imported in an accepted format.")
        }
        let outputURL = temporaryDirectory.appendingPathComponent("video-\(index + 1).mp4")
        exporter.outputURL = outputURL
        exporter.outputFileType = .mp4
        await exporter.export()
        guard exporter.status == .completed else {
            throw exporter.error ?? RouteVNError.message("The selected video could not be converted to MP4.")
        }
        return try createPickerFileResult(requestId: pending.requestId, sourceURL: outputURL, index: index, maxFileBytes: pending.maxFileBytes)
    }

    private func readPickedPhoto(
        _ provider: NSItemProvider,
        contentTypes: [UTType],
        maxFileBytes: Int?,
        index: Int
    ) async throws -> PickedPhoto {
        let supportedTypes: [UTType] = [.jpeg, .png, .webP]
        let availableType = provider.registeredTypeIdentifiers.compactMap { UTType($0) }.first { type in
            supportedTypes.contains(type) && contentTypes.contains { type.conforms(to: $0) }
        }
        let outputType = availableType ?? [.jpeg, .png].first { type in
            contentTypes.contains { type.conforms(to: $0) }
        }
        guard let outputType else {
            throw RouteVNError.message("The selected photo cannot be imported in an accepted format.")
        }
        let suggestedName = sanitizeFilename(provider.suggestedName ?? "", fallback: "photo-\(index + 1)")
        let baseName = (suggestedName as NSString).deletingPathExtension
        let filename = "\(baseName).\(outputType.preferredFilenameExtension ?? "jpg")"
        let mimeType = outputType.preferredMIMEType ?? "image/jpeg"

        let sourceType = availableType ?? provider.registeredTypeIdentifiers.compactMap { UTType($0) }
            .first { $0.conforms(to: .image) }
        guard let sourceType else {
            throw RouteVNError.message("The selected photo is unavailable.")
        }
        return try await withCheckedThrowingContinuation { continuation in
            provider.loadFileRepresentation(forTypeIdentifier: sourceType.identifier) { url, error in
                do {
                    if let error { throw error }
                    guard let url else { throw RouteVNError.message("The selected photo is unavailable.") }
                    try OversizedPickerFile.check(url, name: filename, limit: maxFileBytes)
                    let data: Data
                    if availableType != nil {
                        data = try Data(contentsOf: url, options: .mappedIfSafe)
                    } else {
                        // Convert other Photos formats only after checking the source file.
                        guard let image = UIImage(contentsOfFile: url.path),
                              let converted = outputType == .png ? image.pngData() : image.jpegData(compressionQuality: 0.95) else {
                            throw RouteVNError.message("The selected photo could not be decoded.")
                        }
                        data = converted
                    }
                    continuation.resume(returning: PickedPhoto(data: data, filename: filename, mimeType: mimeType))
                } catch {
                    continuation.resume(throwing: error)
                }
            }
        }
    }

    private func launchSaveFilePicker(_ payload: [String: Any]) throws {
        guard pendingDocumentPicker == nil else {
            throw RouteVNError.message("Another document picker is already open.")
        }
        let requestId = try storage.safePathSegment(requiredString(payload, "requestId"))
        let filename = sanitizeFilename(stringValue(payload["filename"]), fallback: "download")
        pendingDocumentPicker = PendingDocumentPicker(
            kind: .save(filename: filename),
            requestId: requestId,
            multiple: false,
            writable: true,
            contentTypes: [.folder]
        )
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
        picker.allowsMultipleSelection = false
        picker.title = stringValue(payload["title"])
        picker.delegate = self
        present(picker, animated: true)
    }

    private func launchFolderPicker(_ payload: [String: Any]) throws {
        guard pendingDocumentPicker == nil else {
            throw RouteVNError.message("Another document picker is already open.")
        }

        let requestId = try storage.safePathSegment(requiredString(payload, "requestId"))
        pendingDocumentPicker = PendingDocumentPicker(
            kind: .folder,
            requestId: requestId,
            multiple: false,
            writable: boolValue(payload["writable"]),
            contentTypes: [.folder]
        )

        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
        picker.allowsMultipleSelection = false
        picker.title = stringValue(payload["title"])
        picker.delegate = self
        present(picker, animated: true)
    }

    private func launchArchivePicker(_ payload: [String: Any]) throws {
        guard pendingDocumentPicker == nil else {
            throw RouteVNError.message("Another document picker is already open.")
        }

        let requestId = try storage.safePathSegment(requiredString(payload, "requestId"))
        pendingDocumentPicker = PendingDocumentPicker(
            kind: .archive,
            requestId: requestId,
            multiple: false,
            writable: false,
            contentTypes: Self.archiveContentTypes
        )

        let picker = UIDocumentPickerViewController(forOpeningContentTypes: Self.archiveContentTypes)
        picker.allowsMultipleSelection = false
        picker.title = stringValue(payload["title"])
        picker.delegate = self
        present(picker, animated: true)
    }

    /// Zip content types with the generic archive fallback, mirroring the
    /// Android picker's application/zip plus octet-stream fallbacks.
    private static let archiveContentTypes: [UTType] = [.zip, .archive]

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        guard let pending = pendingDocumentPicker else {
            return
        }
        pendingDocumentPicker = nil

        switch pending.kind {
        case .file:
            sendFilePickerResult([
                "requestId": pending.requestId,
                "files": []
            ])
        case .folder:
            sendFolderPickerResult([
                "requestId": pending.requestId,
                "folder": NSNull()
            ])
        case .archive:
            sendArchivePickerResult([
                "requestId": pending.requestId,
                "archive": NSNull()
            ])
        case .save:
            sendSaveFilePickerResult([
                "requestId": pending.requestId,
                "uri": NSNull()
            ])
        }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let pending = pendingDocumentPicker else {
            return
        }
        pendingDocumentPicker = nil

        do {
            switch pending.kind {
            case .file:
                let selectedURLs = pending.multiple ? urls : Array(urls.prefix(1))
                var files: [[String: Any]] = []
                for (index, url) in selectedURLs.enumerated() {
                    do {
                        files.append(try createPickerFileResult(requestId: pending.requestId, sourceURL: url, index: index, maxFileBytes: pending.maxFileBytes))
                    } catch let oversized as OversizedPickerFile {
                        files.append(oversized.descriptor(requestId: pending.requestId))
                    }
                }
                sendFilePickerResult([
                    "requestId": pending.requestId,
                    "files": files
                ])
            case .folder:
                guard let url = urls.first else {
                    sendFolderPickerResult([
                        "requestId": pending.requestId,
                        "folder": NSNull()
                    ])
                    return
                }
                let folderResult = try createFolderPickerResult(requestId: pending.requestId, sourceURL: url)
                sendFolderPickerResult([
                    "requestId": pending.requestId,
                    "folder": folderResult
                ])
            case .archive:
                guard let url = urls.first else {
                    sendArchivePickerResult([
                        "requestId": pending.requestId,
                        "archive": NSNull()
                    ])
                    return
                }
                let archiveResult = try createArchivePickerResult(requestId: pending.requestId, sourceURL: url)
                sendArchivePickerResult([
                    "requestId": pending.requestId,
                    "archive": archiveResult
                ])
            case .save(let filename):
                guard let folder = urls.first else {
                    sendSaveFilePickerResult([
                        "requestId": pending.requestId,
                        "uri": NSNull()
                    ])
                    return
                }
                let uri = try saveFileDestinations.select(folder: folder, filename: filename)
                sendSaveFilePickerResult([
                    "requestId": pending.requestId,
                    "uri": uri
                ])
            }
        } catch {
            switch pending.kind {
            case .file:
                sendFilePickerError(requestId: pending.requestId, message: error.localizedDescription)
            case .folder:
                sendFolderPickerError(requestId: pending.requestId, message: error.localizedDescription)
            case .archive:
                sendArchivePickerError(requestId: pending.requestId, message: error.localizedDescription)
            case .save:
                sendSaveFilePickerResult([
                    "requestId": pending.requestId,
                    "error": ["message": error.localizedDescription]
                ])
            }
        }
    }

    private func createFolderPickerResult(requestId: String, sourceURL: URL) throws -> [String: Any] {
        let safeRequestId = try storage.safePathSegment(requestId)
        storeSecurityScopedFolderSelection(requestId: safeRequestId, url: sourceURL)

        return [
            "uri": securityScopedFolderURI(requestId: safeRequestId),
            "name": sourceURL.lastPathComponent,
            "sourceUri": sourceURL.absoluteString
        ]
    }

    /**
     Keeps the picked zip behind the same security-scoped URI scheme as the
     folder picker; the archive importer resolves it back through
     accessFolderURL later.
     */
    private func createArchivePickerResult(requestId: String, sourceURL: URL) throws -> [String: Any] {
        let safeRequestId = try storage.safePathSegment(requestId)
        storeSecurityScopedFolderSelection(requestId: safeRequestId, url: sourceURL)

        return [
            "uri": securityScopedFolderURI(requestId: safeRequestId),
            "name": sourceURL.lastPathComponent
        ]
    }

    private func createPickerFileResult(requestId: String, sourceURL: URL, index: Int, maxFileBytes: Int?) throws -> [String: Any] {
        let displayName = sourceURL.lastPathComponent.isEmpty ? "file-\(index)" : sourceURL.lastPathComponent
        let mimeType = mimeTypeForURL(sourceURL, fallbackName: displayName)
        let didAccess = sourceURL.startAccessingSecurityScopedResource()
        defer {
            if didAccess {
                sourceURL.stopAccessingSecurityScopedResource()
            }
        }

        try OversizedPickerFile.check(sourceURL, name: displayName, limit: maxFileBytes)
        let data = try Data(contentsOf: sourceURL, options: .mappedIfSafe)
        return try createPickerFileResult(
            requestId: requestId,
            data: data,
            maxFileBytes: maxFileBytes,
            displayName: displayName,
            mimeType: mimeType,
            index: index
        )
    }

    private func createPickerFileResult(
        requestId: String,
        data: Data,
        maxFileBytes: Int?,
        displayName: String,
        mimeType: String,
        index: Int
    ) throws -> [String: Any] {
        if let maxFileBytes, data.count > maxFileBytes {
            throw OversizedPickerFile(name: displayName, size: data.count)
        }
        let fileId = try storage.safePathSegment("file-\(index)")
        try storage.writePickerFile(
            requestId: requestId,
            fileId: fileId,
            data: data,
            mimeType: mimeType
        )

        return [
            "requestId": requestId,
            "fileId": fileId,
            "name": displayName,
            "type": mimeType,
            "size": NSNumber(value: data.count),
            "url": "routevn://app/ios-files/picker/\(requestId)/files/\(fileId)"
        ]
    }

    private func securityScopedFolderURI(requestId: String) -> String {
        "routevn-folder://selected/\(requestId)"
    }

    private func securityScopedFolderRequestId(uriString: String) -> String? {
        guard let url = URL(string: uriString), url.scheme == "routevn-folder" else {
            return nil
        }

        if url.host == "selected" {
            return url.pathComponents.dropFirst().first
        }

        return url.host
    }

    private func storeSecurityScopedFolderSelection(requestId: String, url: URL) {
        securityScopedFoldersLock.lock()
        defer {
            securityScopedFoldersLock.unlock()
        }

        securityScopedFolders[requestId] = SecurityScopedFolderSelection(url: url)
    }

    private func loadSecurityScopedFolderSelection(requestId: String) -> SecurityScopedFolderSelection? {
        securityScopedFoldersLock.lock()
        defer {
            securityScopedFoldersLock.unlock()
        }

        return securityScopedFolders[requestId]
    }

    private func accessFolderURL(
        uriString: String,
        missingMessage: String
    ) throws -> SecurityScopedFolderAccess {
        if let requestId = securityScopedFolderRequestId(uriString: uriString) {
            let safeRequestId = try storage.safePathSegment(requestId)
            guard let selection = loadSecurityScopedFolderSelection(requestId: safeRequestId) else {
                throw RouteVNError.message("Selected folder access has expired.")
            }
            let didAccess = selection.url.startAccessingSecurityScopedResource()
            return SecurityScopedFolderAccess(url: selection.url, didAccess: didAccess)
        }

        if let selectedURL = URL(string: uriString), selectedURL.isFileURL {
            let didAccess = selectedURL.startAccessingSecurityScopedResource()
            return SecurityScopedFolderAccess(url: selectedURL, didAccess: didAccess)
        }

        throw RouteVNError.message(missingMessage)
    }

    private func sendFilePickerError(requestId: String, message: String) {
        sendFilePickerResult([
            "requestId": requestId,
            "error": ["message": message]
        ])
    }

    private func sendFilePickerResult(_ result: [String: Any]) {
        evaluateJavaScriptCallback(name: "__routeVNIOSFilePickerResult", result: result)
    }

    private func sendSaveFilePickerResult(_ result: [String: Any]) {
        evaluateJavaScriptCallback(name: "__routeVNIOSSaveFileResult", result: result)
    }

    private func sendFolderPickerError(requestId: String, message: String) {
        sendFolderPickerResult([
            "requestId": requestId,
            "error": ["message": message]
        ])
    }

    private func sendFolderPickerResult(_ result: [String: Any]) {
        evaluateJavaScriptCallback(name: "__routeVNIOSFolderPickerResult", result: result)
    }

    private func sendArchivePickerError(requestId: String, message: String) {
        sendArchivePickerResult([
            "requestId": requestId,
            "error": ["message": message]
        ])
    }

    private func sendArchivePickerResult(_ result: [String: Any]) {
        evaluateJavaScriptCallback(name: "__routeVNIOSArchivePickerResult", result: result)
    }

    private func transferProgress(tempFolderId: String) -> TransferProgress {
        TransferProgress { [weak self] current, total in
            self?.evaluateJavaScriptCallback(name: "__routeVNIOSTransferProgress", result: [
                "tempFolderId": tempFolderId,
                "current": NSNumber(value: current),
                "total": NSNumber(value: total)
            ])
        }
    }

    /**
     Lists the projects in the library. listedProjects ([{ id, projectFilePath }])
     says where the Projects list showed each project last time, so a folder
     duplicated in Files does not hide the original: the listed folder keeps the
     id and the copy is ignored until it is imported.
     */
    private func listProjectFolders(_ payload: [String: Any]) throws -> [[String: Any]] {
        var listedFiles: [String: String] = [:]
        for item in payload["listedProjects"] as? [[String: Any]] ?? [] {
            let projectId = stringValue(item["id"])
            let projectFilePath = stringValue(item["projectFilePath"])
            if !projectId.isEmpty && !projectFilePath.isEmpty {
                listedFiles[projectId] = projectFilePath
            }
        }
        storage.setListedProjectFiles(listedFiles)

        var projects: [[String: Any]] = []

        for projectId in try storage.projectIds() {
            let projectDbURL = try storage.databaseURL(dbPath: storage.projectDatabasePath(projectId: projectId))
            let filesURL = try storage.projectFilesRoot(projectId: projectId)
            guard
                FileManager.default.fileExists(atPath: projectDbURL.path),
                FileManager.default.fileExists(atPath: filesURL.path)
            else {
                continue
            }

            do {
                let projectInfo = try readProjectInfo(databaseURL: projectDbURL)
                guard try storage.safePathSegment(stringValue(projectInfo["id"])) == projectId else {
                    continue
                }
                projects.append(projectEntry(projectId: projectId, projectInfo: projectInfo, databaseURL: projectDbURL))
            } catch {
                NSLog("Skipping invalid iOS project folder \(projectId): \(error)")
            }
        }

        return projects
    }

    /**
     The import bridge methods: basic file operations on native-owned temporary
     folders and picked files. JavaScript decides what to download, which zip
     entries to extract and what a project is. Every failure leaves here as
     "<code>: <detail>" with one of the import error codes.
     */
    private func handleImportBridgeMethod(_ method: String, payload: [String: Any]) throws -> Any {
        do {
            switch method {
            case "createTempFolder":
                return ["tempFolderId": try TempFolders.create()]
            case "removeTempFolder":
                try TempFolders.remove(tempFolderId: requiredString(payload, "tempFolderId"))
                return [String: Any]()
            case "downloadFile":
                let tempFolderId = try requiredString(payload, "tempFolderId")
                let destination = try TempFolders.resolveNewFile(
                    tempFolderId: tempFolderId,
                    path: requiredString(payload, "path")
                )
                let downloader = FileDownloader(
                    maxBytes: try importLimit(payload, "maxBytes"),
                    progress: transferProgress(tempFolderId: tempFolderId)
                )
                let download = try downloader.download(url: requiredString(payload, "url"), to: destination)
                var result: [String: Any] = [
                    "finalUrl": download.finalUrl,
                    "bytes": NSNumber(value: download.bytes)
                ]
                result["contentDisposition"] = download.contentDisposition
                return result
            case "copyImportFile":
                let destination = try TempFolders.resolveNewFile(
                    tempFolderId: requiredString(payload, "tempFolderId"),
                    path: requiredString(payload, "path")
                )
                let access = try accessFolderURL(
                    uriString: requiredString(payload, "uri"),
                    missingMessage: "Select a file first."
                )
                defer { access.stop() }
                let bytes = try FileOps.copy(
                    from: access.url,
                    to: destination,
                    maxBytes: importLimit(payload, "maxBytes")
                )
                return ["bytes": NSNumber(value: bytes)]
            case "listImportArchive":
                let archiveURL = try TempFolders.resolve(
                    tempFolderId: requiredString(payload, "tempFolderId"),
                    path: requiredString(payload, "path")
                )
                let maxEntries = Int(clamping: try importLimit(payload, "maxEntries"))
                return ["entries": try ImportArchive.list(archiveURL, maxEntries: maxEntries)]
            case "extractImportArchive":
                let tempFolderId = try requiredString(payload, "tempFolderId")
                let result = try ImportArchive.extract(
                    TempFolders.resolve(tempFolderId: tempFolderId, path: requiredString(payload, "path")),
                    to: TempFolders.resolve(tempFolderId: tempFolderId, path: requiredString(payload, "destination")),
                    files: try importFileRequests(payload["files"]),
                    maxBytes: importLimit(payload, "maxBytes"),
                    progress: transferProgress(tempFolderId: tempFolderId)
                )
                return ["files": result.files, "bytes": NSNumber(value: result.bytes)]
            case "listImportDirectory":
                return try listImportDirectory(payload)
            case "importProjectFolder":
                return try importProjectFolder(payload)
            default:
                throw RouteVNError.message("Unknown iOS bridge method: \(method)")
            }
        } catch {
            throw codedImportError(error)
        }
    }

    private func importLimit(_ payload: [String: Any], _ key: String) throws -> UInt64 {
        guard let number = payload[key] as? NSNumber, number.doubleValue >= 0 else {
            throw CodedError("importFailed", "\(key) is required.")
        }
        return number.uint64Value
    }

    private func importFileRequests(_ value: Any?) throws -> [(entry: String, path: String)] {
        guard let items = value as? [[String: Any]] else {
            throw CodedError("importFailed", "files must be a list of { entry, path }.")
        }
        return try items.map { item in
            (try requiredString(item, "entry"), try requiredString(item, "path"))
        }
    }

    /// An empty path lists the folder itself: the temporary folder or the picked folder.
    private func listImportDirectory(_ payload: [String: Any]) throws -> [String: Any] {
        let path = stringValue(payload["path"])
        let names = path.isEmpty ? [] : try TempFolders.segments(of: path)
        var created: [URL] = []
        if let uri = optionalString(payload, key: "uri"), !uri.isEmpty {
            let access = try accessFolderURL(uriString: uri, missingMessage: "Select a project folder first.")
            defer { access.stop() }
            let folder = try FileOps.walk(access.url, names, create: false, created: &created)
            return ["entries": try FileOps.listDirectory(folder)]
        }
        let temporary = try TempFolders.existingFolder(tempFolderId: requiredString(payload, "tempFolderId"))
        let folder = try FileOps.walk(temporary, names, create: false, created: &created)
        return ["entries": try FileOps.listDirectory(folder)]
    }

    /**
     Imports the project folder JavaScript points at: a picked folder ({ uri })
     or a folder inside a temporary folder ({ tempFolderId, path }). fileRenames are
     applied to the copy's files/ only. copyProjectId is the id a picked folder
     gets when it is a copy of another library folder's project.
     */
    private func importProjectFolder(_ payload: [String: Any]) throws -> [String: Any] {
        var renames: [(from: String, to: String)] = []
        for item in payload["fileRenames"] as? [[String: Any]] ?? [] {
            let names = [try requiredString(item, "from"), try requiredString(item, "to")]
            for name in names where try TempFolders.segments(of: name).count != 1 {
                throw CodedError("importFailed", "A file rename needs plain names: \(name)")
            }
            renames.append((names[0], names[1]))
        }

        if let uri = optionalString(payload, key: "uri"), !uri.isEmpty {
            let access = try accessFolderURL(uriString: uri, missingMessage: "Project folder is required.")
            defer { access.stop() }
            return try importAccessibleProjectFolder(
                folderURL: access.url,
                sourceUri: access.url.absoluteString,
                sourceName: access.url.lastPathComponent,
                fileRenames: renames,
                isStaged: false,
                copyProjectId: optionalString(payload, key: "copyProjectId")
            )
        }
        let folder = try TempFolders.resolve(
            tempFolderId: requiredString(payload, "tempFolderId"),
            path: requiredString(payload, "path")
        )
        return try importAccessibleProjectFolder(
            folderURL: folder,
            sourceUri: folder.absoluteString,
            sourceName: folder.lastPathComponent,
            fileRenames: renames,
            isStaged: true
        )
    }

    /**
     Import tail for every source: takes an already-accessible project folder
     URL, copies project.db (+ sidecars), files/ and file-metadata/ into app
     storage, applies the requested file renames to the copy, restores the
     project identity, and returns the registered entry. A staged folder
     (prepared by JavaScript) may lack files/ or file-metadata/, which are then
     created empty; a picked folder must have files/. A project whose id is
     already in the library (project.db and files/ present) is never modified:
     the import is reported with alreadyImported = true and the incoming source
     is dropped. A picked folder inside the library that holds a copy of
     another folder's project becomes a project of its own instead (see
     adoptLibraryCopy).
     */
    private func importAccessibleProjectFolder(
        folderURL: URL,
        sourceUri: String,
        sourceName: String,
        fileRenames: [(from: String, to: String)],
        isStaged: Bool,
        copyProjectId: String? = nil
    ) throws -> [String: Any] {
        do {
            let projectDbURL = folderURL.appendingPathComponent("project.db")
            let sourceFilesURL = folderURL.appendingPathComponent("files")
            guard FileManager.default.fileExists(atPath: projectDbURL.path) else {
                throw CodedError("importFailed", "Selected folder is missing project.db.")
            }
            // copyItem keeps a symlink as a symlink, so a linked files folder
            // would make the renames touch the original assets.
            let sourceFilesType = FileOps.fileType(sourceFilesURL)
            if sourceFilesType == nil && !isStaged {
                throw CodedError("importFailed", "Selected folder is missing files.")
            }
            if let sourceFilesType, sourceFilesType != mode_t(S_IFDIR) {
                throw CodedError("importFailed", "Selected folder's files is not a regular folder.")
            }

            let projectInfo = try readProjectInfo(databaseURL: projectDbURL)
            let projectId = try storage.safePathSegment(stringValue(projectInfo["id"]))
            if !isStaged, let copyFolder = try storage.libraryCopy(of: projectId, at: folderURL) {
                return try adoptLibraryCopy(
                    folderURL: copyFolder,
                    projectInfo: projectInfo,
                    newProjectId: copyProjectId,
                    fileRenames: fileRenames,
                    sourceUri: sourceUri,
                    sourceName: sourceName
                )
            }
            let projectDbPath = storage.projectDatabasePath(projectId: projectId)
            // Where the library already keeps this project, whatever its folder
            // is called (an identity file maps the id to it), or the legacy
            // id-named path when there is none.
            var targetProjectRoot = try storage.projectRoot(projectId: projectId)
            var targetDbURL = targetProjectRoot.appendingPathComponent("project.db")
            var targetFilesURL = targetProjectRoot.appendingPathComponent("files", isDirectory: true)
            var targetMetadataURL = targetProjectRoot.appendingPathComponent("file-metadata", isDirectory: true)
            let alreadyImported =
                FileManager.default.fileExists(atPath: targetDbURL.path) &&
                FileManager.default.fileExists(atPath: targetFilesURL.path)

            if !alreadyImported {
                closeDatabase(dbPath: projectDbPath)
                // An unfinished earlier import of this project (project.db
                // without files/) is not a project the app lists. It is removed
                // first, so the new copy gets a folder named after the project
                // instead of inheriting the leftover's name, which is the id for
                // imports made by older builds. Anything else at the id's
                // location (the user's own folder or file named like the id)
                // is never removed: the import stops instead.
                if FileOps.fileType(targetProjectRoot) != nil {
                    let isLeftover = storage.isUnfinishedImport(projectId: projectId, directory: targetProjectRoot) { database in
                        (try? readProjectInfo(databaseURL: database)).map { stringValue($0["id"]) }
                    }
                    guard isLeftover else {
                        throw CodedError("importFailed", "An item in the library already uses this project's id and was not changed.")
                    }
                    try FileManager.default.removeItem(at: targetProjectRoot)
                }
                // A new project gets a folder named after it, like a project
                // created in the app: sanitized, with " (2)" when taken.
                targetProjectRoot = try storage.createProjectDirectory(
                    projectId: projectId,
                    projectName: stringValue(projectInfo["name"])
                )
                targetDbURL = targetProjectRoot.appendingPathComponent("project.db")
                targetFilesURL = targetProjectRoot.appendingPathComponent("files", isDirectory: true)
                targetMetadataURL = targetProjectRoot.appendingPathComponent("file-metadata", isDirectory: true)
                do {
                    try FileManager.default.copyItem(at: projectDbURL, to: targetDbURL)
                    try copySidecarIfPresent(source: projectDbURL, suffix: "-wal", target: targetDbURL)
                    try copySidecarIfPresent(source: projectDbURL, suffix: "-shm", target: targetDbURL)
                    try copySidecarIfPresent(source: projectDbURL, suffix: "-journal", target: targetDbURL)
                    if sourceFilesType == nil {
                        try FileManager.default.createDirectory(at: targetFilesURL, withIntermediateDirectories: false)
                    } else {
                        try FileManager.default.copyItem(at: sourceFilesURL, to: targetFilesURL)
                    }

                    let sourceMetadataURL = folderURL.appendingPathComponent("file-metadata")
                    if FileManager.default.fileExists(atPath: sourceMetadataURL.path) {
                        try FileManager.default.copyItem(at: sourceMetadataURL, to: targetMetadataURL)
                    } else if isStaged {
                        try FileManager.default.createDirectory(at: targetMetadataURL, withIntermediateDirectories: false)
                    }

                    try FileOps.rename(fileRenames, in: targetFilesURL)
                } catch {
                    // Any failure while building the copy (a full disk, a name
                    // conflict) removes the partial project. Left behind, a
                    // retry would see project.db and files and report success
                    // for an incomplete import.
                    closeDatabase(dbPath: projectDbPath)
                    try? FileManager.default.removeItemIfExists(at: targetProjectRoot)
                    throw error
                }
                // The folder is not named after the id, so the identity file is
                // what maps the id to it. It was written when the folder was
                // created; writing it again is a harmless safeguard.
                try storage.recordProjectDirectory(projectId: projectId, directory: targetProjectRoot)
            }

            // A project that is already in the library is left exactly as it
            // is: no copy, no file renames, nothing deleted. The incoming
            // source is ignored, and the result describes the library's own
            // copy, so the name and metadata of the incoming project never
            // replace the existing ones. JavaScript decides whether to tell
            // the user it already exists or to restore a hidden entry.
            let resultInfo = alreadyImported
                ? ((try? readProjectInfo(databaseURL: targetDbURL)) ?? projectInfo)
                : projectInfo
            var result = projectEntry(projectId: projectId, projectInfo: resultInfo, databaseURL: targetDbURL)
            result["sourceUri"] = sourceUri
            result["sourceName"] = sourceName
            result["alreadyImported"] = alreadyImported
            return result
        } catch {
            throw codedImportError(error)
        }
    }

    /**
     Restoring a hidden project whose folder is still named after its id (made
     by older builds): rename the folder after the project, like every other
     import, and report the project at its new path. A folder with any other
     name is left alone.
     */
    private func renameLegacyProjectFolder(projectId: String) throws -> [String: Any] {
        let safeProjectId = try storage.safePathSegment(projectId)
        let projectDbPath = storage.projectDatabasePath(projectId: safeProjectId)
        let currentDbURL = try storage.databaseURL(dbPath: projectDbPath)
        let projectInfo = try readProjectInfo(databaseURL: currentDbURL)
        closeDatabase(dbPath: projectDbPath)
        let directory = try storage.renameLegacyIdFolder(
            projectId: safeProjectId,
            projectName: stringValue(projectInfo["name"])
        )
        return projectEntry(
            projectId: safeProjectId,
            projectInfo: projectInfo,
            databaseURL: directory.appendingPathComponent("project.db")
        )
    }

    /**
     Makes a picked folder inside the library that holds a copy of another
     folder's project a project of its own, where it is. A Files duplicate
     copies the hidden identity file too, so two folders claim one id and
     neither can be found. Nothing is copied: the requested renames are applied
     to this folder's files/, which is now the library copy, and the folder
     gets newProjectId in its identity file and its project.db. The other
     folder keeps the original id.

     The identity file is written first. If the database step then fails or
     the app is stopped, this folder no longer claims the original id, so the
     other folder is found again, and importing this folder again finishes the
     job under another new id.
     */
    private func adoptLibraryCopy(
        folderURL: URL,
        projectInfo: [String: Any],
        newProjectId: String?,
        fileRenames: [(from: String, to: String)],
        sourceUri: String,
        sourceName: String
    ) throws -> [String: Any] {
        guard let newProjectId, !newProjectId.isEmpty else {
            throw CodedError("importFailed", "copyProjectId is required to import a copy of a library project.")
        }
        let projectId = try storage.safePathSegment(newProjectId)
        let sourceProjectId = try storage.safePathSegment(stringValue(projectInfo["id"]))
        let databaseURL = folderURL.appendingPathComponent("project.db")
        // A connection opened while this folder held the original id must not
        // be reused for the new one.
        if let database = sqliteDatabases.removeValue(forKey: databaseURL.path) {
            sqlite3_close(database)
        }
        try FileOps.rename(fileRenames, in: folderURL.appendingPathComponent("files", isDirectory: true))
        try storage.replaceProjectIdentity(projectId: projectId, directory: folderURL)

        var copyInfo = projectInfo
        copyInfo["id"] = projectId
        try ProjectIdentityRewrite.rewrite(
            databaseURL: databaseURL,
            projectInfo: copyInfo,
            from: sourceProjectId,
            to: projectId
        )

        var result = projectEntry(
            projectId: projectId,
            projectInfo: copyInfo,
            databaseURL: try storage.databaseURL(dbPath: storage.projectDatabasePath(projectId: projectId))
        )
        result["sourceUri"] = sourceUri
        result["sourceName"] = sourceName
        result["alreadyImported"] = false
        return result
    }

    /**
     Every failure in the archive/URL import paths carries a stable
     "code: detail" message; unexpected native failures fold into
     importFailed.
     */
    private func codedImportError(_ error: Error) -> Error {
        if error is CodedError {
            return error
        }
        let detail = (error as? LocalizedError)?.errorDescription ?? String(describing: error)
        return CodedError("importFailed", detail)
    }

    /// Saves the project as a zip (see `ProjectExportZip`) to a location from
    /// the save file picker. The zip is built in a staging folder and only
    /// appears at the location once it is complete.
    private func exportProjectZip(projectId: String, uri: String) throws -> [String: Any] {
        guard SaveFileDestinations.isSaveURI(uri) else {
            throw RouteVNError.message("Select where to save the project again.")
        }
        let safeProjectId = try storage.safePathSegment(projectId)
        try checkpointProjectDatabase(projectId: safeProjectId)

        let projectDbURL = try storage.databaseURL(dbPath: storage.projectDatabasePath(projectId: safeProjectId))
        let projectFilesURL = try storage.projectFilesRoot(projectId: safeProjectId)
        guard FileManager.default.fileExists(atPath: projectDbURL.path),
              FileManager.default.fileExists(atPath: projectFilesURL.path) else {
            throw RouteVNError.message("Project storage was not found.")
        }
        _ = try readProjectInfo(databaseURL: projectDbURL)
        let metadataURL = try storage.projectMetadataRoot(projectId: safeProjectId)

        let saved = try saveFileDestinations.write(to: uri) { stagedURL in
            try ProjectExportZip.write(
                to: stagedURL,
                database: projectDbURL,
                files: projectFilesURL,
                metadata: metadataURL
            )
        }
        return [
            "uri": saved.url.absoluteString,
            "name": saved.url.lastPathComponent
        ]
    }

    private func checkpointProjectDatabase(projectId: String) throws {
        let dbPath = storage.projectDatabasePath(projectId: projectId)
        closeDatabase(dbPath: dbPath)

        let databaseURL = try storage.databaseURL(dbPath: dbPath)
        var database: OpaquePointer?
        if sqlite3_open(databaseURL.path, &database) != SQLITE_OK {
            defer {
                if database != nil {
                    sqlite3_close(database)
                }
            }
            throw RouteVNError.message("Failed to checkpoint project database.")
        }

        guard let openedDatabase = database else {
            throw RouteVNError.message("Failed to checkpoint project database.")
        }
        defer {
            sqlite3_close(openedDatabase)
        }

        // The zip holds project.db alone, so a busy checkpoint, which leaves
        // committed changes in project.db-wal, stops the export.
        let checkpoint = try queryDatabase(openedDatabase, sql: "PRAGMA wal_checkpoint(TRUNCATE)", args: [])
        if ((checkpoint.first?["busy"] as? NSNumber)?.intValue ?? 0) != 0 {
            throw RouteVNError.message("The project database is busy. Try exporting again.")
        }
    }

    private func readProjectInfo(databaseURL: URL) throws -> [String: Any] {
        try ProjectDatabaseReader.read(at: databaseURL) { openedDatabase in
            try self.readProjectInfo(database: openedDatabase)
        }
    }

    private func readProjectInfo(database openedDatabase: OpaquePointer) throws -> [String: Any] {
        let rawProjectInfo =
            try readAppStateValue(database: openedDatabase, tableName: "app_state", key: "projectInfo") ??
            readAppStateValue(database: openedDatabase, tableName: "kv", key: "projectInfo")
        guard let rawProjectInfo, !rawProjectInfo.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw RouteVNError.message("Selected folder is not a RouteVN project.")
        }

        guard
            let data = rawProjectInfo.data(using: .utf8),
            let projectInfo = try JSONSerialization.jsonObject(with: data) as? [String: Any],
            !stringValue(projectInfo["id"]).isEmpty
        else {
            throw RouteVNError.message("Selected project is missing an id.")
        }

        return projectInfo
    }

    private func readAppStateValue(database: OpaquePointer, tableName: String, key: String) throws -> String? {
        guard try hasTable(database: database, tableName: tableName) else {
            return nil
        }

        let rows = try queryDatabase(
            database,
            sql: "SELECT value FROM \(tableName) WHERE key = ?",
            args: [key]
        )
        return rows.first?["value"] as? String
    }

    private func hasTable(database: OpaquePointer, tableName: String) throws -> Bool {
        let rows = try queryDatabase(
            database,
            sql: "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
            args: [tableName]
        )
        return !rows.isEmpty
    }

    private func projectEntry(projectId: String, projectInfo: [String: Any], databaseURL: URL) -> [String: Any] {
        var entry: [String: Any] = [
            "id": projectId,
            "projectFilePath": databaseURL.path,
            "name": stringValue(projectInfo["name"]),
            "description": stringValue(projectInfo["description"]),
            "language": stringValue(projectInfo["language"])
        ]
        if let iconFileId = projectInfo["iconFileId"], !(iconFileId is NSNull) {
            entry["iconFileId"] = stringValue(iconFileId)
        } else {
            entry["iconFileId"] = NSNull()
        }
        return entry
    }

    private func resolveAcceptedContentTypes(_ accept: String) -> [UTType] {
        let tokens = accept
            .split(separator: ",")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
            .filter { !$0.isEmpty }
        let contentTypes = tokens.compactMap { token -> UTType? in
            if let wildcardType = wildcardContentType(token) {
                return wildcardType
            }

            if token.hasPrefix(".") {
                return UTType(filenameExtension: String(token.dropFirst()))
            }
            return UTType(mimeType: token)
        }
        return contentTypes.isEmpty ? [.item] : contentTypes
    }

    private func wildcardContentType(_ token: String) -> UTType? {
        switch token {
        case "image/*":
            return .image
        case "audio/*":
            return .audio
        case "video/*":
            return .movie
        case "text/*":
            return .text
        default:
            return nil
        }
    }

    private func copySidecarIfPresent(source: URL, suffix: String, target: URL) throws {
        let sourceSidecar = URL(fileURLWithPath: source.path + suffix)
        guard FileManager.default.fileExists(atPath: sourceSidecar.path) else {
            return
        }
        let targetSidecar = URL(fileURLWithPath: target.path + suffix)
        try FileManager.default.copyItem(at: sourceSidecar, to: targetSidecar)
    }
}

private enum RouteVNError: LocalizedError {
    case message(String)

    var errorDescription: String? {
        switch self {
        case .message(let message):
            return message
        }
    }
}

private enum PendingDocumentPickerKind {
    case file
    case folder
    case archive
    case save(filename: String)
}

private struct PendingDocumentPicker {
    let kind: PendingDocumentPickerKind
    let requestId: String
    let multiple: Bool
    let writable: Bool
    let contentTypes: [UTType]
    var maxFileBytes: Int?
}

private struct OversizedPickerFile: Error {
    let name: String
    let size: Int

    func descriptor(requestId: String) -> [String: Any] {
        ["requestId": requestId, "name": name, "size": size]
    }

    static func check(_ url: URL, name: String, limit: Int?) throws {
        guard let limit else { return }
        if let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > limit {
            throw Self(name: name, size: size)
        }
    }
}

private struct PickedPhoto {
    let data: Data
    let filename: String
    let mimeType: String
}

private struct SecurityScopedFolderSelection {
    let url: URL
}

private struct SecurityScopedFolderAccess {
    let url: URL
    let didAccess: Bool

    func stop() {
        if didAccess {
            url.stopAccessingSecurityScopedResource()
        }
    }
}

private struct RouteVNDistributionAsset {
    let id: String
    let mimeType: String
    let fileURL: URL
    let size: UInt64
    let sha256: String
}

private enum RouteVNChunkSource {
    case data(Data)
    case file(URL)
}

private struct RouteVNChunkPayload {
    let id: String
    let size: UInt64
    let source: RouteVNChunkSource
}

private struct RouteVNPackageBinPlan {
    let headerData: Data
    let manifestData: Data
    let chunkPayloads: [RouteVNChunkPayload]
    let stats: RouteVNDistributionZipStats
}

private struct RouteVNDistributionZipStats {
    let assetCount: Int
    let missingFileCount: Int
    let rawAssetBytes: UInt64
    let packageBinBytes: UInt64
    let uniqueChunkCount: Int
    let chunkReferenceCount: Int
    let storedChunkBytes: UInt64
    let dedupedBytes: UInt64

    func dictionary(zipBytes: UInt64) -> [String: Any] {
        [
            "assetCount": NSNumber(value: assetCount),
            "missingFileCount": NSNumber(value: missingFileCount),
            "rawAssetBytes": NSNumber(value: rawAssetBytes),
            "packageBinBytes": NSNumber(value: packageBinBytes),
            "zipBytes": NSNumber(value: zipBytes),
            "uniqueChunkCount": NSNumber(value: uniqueChunkCount),
            "chunkReferenceCount": NSNumber(value: chunkReferenceCount),
            "storedChunkBytes": NSNumber(value: storedChunkBytes),
            "dedupedBytes": NSNumber(value: dedupedBytes),
            "dicedAssetCount": NSNumber(value: 0),
            "atlasCount": NSNumber(value: 0),
            "imageOptimizedBytesSaved": NSNumber(value: 0)
        ]
    }
}

/// Background time for one long bridge call, such as an export or an import,
/// so that leaving the app does not suspend the work at once. iOS allows
/// about 30 seconds. Past that the app is suspended, and the work continues
/// when the creator returns unless iOS ends the app in the meantime.
///
/// Create it, and call `end()`, on the main thread. iOS also calls the
/// expiration handler there, so the identifier needs no lock.
final class BridgeBackgroundTime {
    private var identifier = UIBackgroundTaskIdentifier.invalid

    init(name: String) {
        identifier = UIApplication.shared.beginBackgroundTask(withName: name) { [weak self] in
            self?.end()
        }
    }

    func end() {
        guard identifier != .invalid else {
            return
        }
        UIApplication.shared.endBackgroundTask(identifier)
        identifier = .invalid
    }
}

final class RouteVNSchemeHandler: NSObject, WKURLSchemeHandler {
    private let storage: RouteVNNativeStorage
    private let fileQueue = DispatchQueue(label: "vn.routevn.scheme-files", qos: .userInitiated, attributes: .concurrent)
    private var liveTasks = Set<ObjectIdentifier>()

    init(storage: RouteVNNativeStorage) {
        self.storage = storage
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        let taskID = ObjectIdentifier(urlSchemeTask)
        liveTasks.insert(taskID)
        do {
            guard let url = urlSchemeTask.request.url else {
                throw RouteVNError.message("Invalid routevn URL.")
            }
            let resolved = try storage.resolveRouteVNURL(url)
            let rangeHeader = urlSchemeTask.request.value(forHTTPHeaderField: "Range")
            fileQueue.async {
                let result = Result {
                    try ByteRangeResponse.make(fileURL: resolved.url, contentType: resolved.mimeType, rangeHeader: rangeHeader)
                }
                DispatchQueue.main.async {
                    guard self.liveTasks.contains(taskID) else { return }
                    switch result {
                    case let .success(value):
                        guard let response = HTTPURLResponse(
                            url: url,
                            statusCode: value.statusCode,
                            httpVersion: "HTTP/1.1",
                            headerFields: value.headers
                        ) else {
                            urlSchemeTask.didFailWithError(RouteVNError.message("Could not create routevn response."))
                            self.liveTasks.remove(taskID)
                            return
                        }
                        urlSchemeTask.didReceive(response)
                        if !value.body.isEmpty {
                            urlSchemeTask.didReceive(value.body)
                        }
                        urlSchemeTask.didFinish()
                    case let .failure(error):
                        urlSchemeTask.didFailWithError(error)
                    }
                    self.liveTasks.remove(taskID)
                }
            }
        } catch {
            urlSchemeTask.didFailWithError(error)
            liveTasks.remove(taskID)
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        liveTasks.remove(ObjectIdentifier(urlSchemeTask))
    }
}

final class RouteVNNativeStorage {
    let root: URL
    let databasesRoot: URL
    let pickerRoot: URL
    let downloadsRoot: URL
    let webRoot: URL
    let projectFolderSetup: ProjectFolderSetup
    private let projectStoragePaths: ProjectStoragePaths

    init() {
        let fileManager = FileManager.default
        let appSupport = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let documents = fileManager.urls(for: .documentDirectory, in: .userDomainMask)[0]
        root = appSupport.appendingPathComponent("RouteVN Creator", isDirectory: true)
        databasesRoot = root.appendingPathComponent("databases", isDirectory: true)
        pickerRoot = root.appendingPathComponent("picker", isDirectory: true)
        downloadsRoot = documents.appendingPathComponent("RouteVN Creator", isDirectory: true)
        webRoot = Bundle.main.resourceURL?.appendingPathComponent("web", isDirectory: true) ?? Bundle.main.bundleURL
        let setup = ProjectFolderSetup(
            configurationURL: root.appendingPathComponent("project-folder-setup.json"),
            deviceName: UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone"
        )
        projectFolderSetup = setup
        projectStoragePaths = ProjectStoragePaths(
            libraryFolder: { try setup.openProjectFolder() }
        )

        try? fileManager.createDirectory(at: root, withIntermediateDirectories: true)
        try? fileManager.createDirectory(at: databasesRoot, withIntermediateDirectories: true)
        try? fileManager.createDirectory(at: pickerRoot, withIntermediateDirectories: true)
    }

    func databaseURL(dbPath: String) throws -> URL {
        if dbPath.hasPrefix("projects/") {
            let components = dbPath.split(separator: "/", omittingEmptySubsequences: false)
            guard components.count == 3, components[2] == "project.db" else {
                throw RouteVNError.message("Invalid project database path.")
            }
            return try projectStoragePaths.location(projectId: String(components[1])).database
        }
        return try safeRelativeURL(root: databasesRoot, relativePath: dbPath)
    }

    func projectIds() throws -> [String] {
        try projectStoragePaths.projectIds()
    }

    func projectDatabasePath(projectId: String) -> String {
        "projects/\(projectId)/project.db"
    }

    func projectRoot(projectId: String) throws -> URL {
        try projectStoragePaths.location(projectId: safePathSegment(projectId)).directory
    }

    func projectFilesRoot(projectId: String) throws -> URL {
        try projectRoot(projectId: projectId).appendingPathComponent("files", isDirectory: true)
    }

    func projectMetadataRoot(projectId: String) throws -> URL {
        try projectRoot(projectId: projectId).appendingPathComponent("file-metadata", isDirectory: true)
    }

    func projectFilePath(projectId: String, fileId: String) throws -> URL {
        try safeRelativeURL(root: projectFilesRoot(projectId: projectId), relativePath: safePathSegment(fileId))
    }

    func ensureProjectDirectories(projectId: String, createProject: Bool = false, projectName: String? = nil) throws {
        try projectStoragePaths.ensureDirectories(projectId: safePathSegment(projectId), createProject: createProject, projectName: projectName)
    }

    func previewNewProjectLocation(projectName: String) throws -> [String: Any] {
        let directory = try projectStoragePaths.preview(projectName: projectName)
        return ["folderName": directory.lastPathComponent, "folderPath": directory.path]
    }

    func recordProjectDirectory(projectId: String, directory: URL) throws {
        try projectStoragePaths.recordIdentity(projectId: projectId, directory: directory)
    }

    func isUnfinishedImport(projectId: String, directory: URL, databaseProjectId: (URL) -> String?) -> Bool {
        projectStoragePaths.isUnfinishedImport(projectId: projectId, directory: directory, databaseProjectId: databaseProjectId)
    }

    func libraryCopy(of projectId: String, at directory: URL) throws -> URL? {
        try projectStoragePaths.libraryCopy(of: safePathSegment(projectId), at: directory)
    }

    func setListedProjectFiles(_ files: [String: String]) {
        projectStoragePaths.setListedProjectFiles(files)
    }

    func replaceProjectIdentity(projectId: String, directory: URL) throws {
        try projectStoragePaths.replaceIdentity(projectId: safePathSegment(projectId), directory: directory)
    }

    func createProjectDirectory(projectId: String, projectName: String) throws -> URL {
        try projectStoragePaths.createProjectDirectory(projectId: safePathSegment(projectId), projectName: projectName)
    }

    func renameLegacyIdFolder(projectId: String, projectName: String) throws -> URL {
        try projectStoragePaths.renameLegacyIdFolder(projectId: safePathSegment(projectId), projectName: projectName)
    }

    func projectStorageStatus(projectId: String) throws -> [String: Any] {
        let safeProjectId = try safePathSegment(projectId)
        let databaseURL = try databaseURL(dbPath: projectDatabasePath(projectId: safeProjectId))
        let databaseDirectoryURL = databaseURL.deletingLastPathComponent()
        let projectDirectoryURL = try projectRoot(projectId: safeProjectId)
        let fileManager = FileManager.default
        let databaseFileExists = fileManager.fileExists(atPath: databaseURL.path)
        let databaseDirectoryExists = fileManager.fileExists(
            atPath: databaseDirectoryURL.path
        )
        let projectDirectoryExists = fileManager.fileExists(
            atPath: projectDirectoryURL.path
        )

        return [
            "exists": databaseFileExists ||
                databaseDirectoryExists ||
                projectDirectoryExists,
            "projectFilePath": databaseURL.path,
            "databaseFileExists": databaseFileExists,
            "databaseDirectoryExists": databaseDirectoryExists,
            "projectDirectoryExists": projectDirectoryExists
        ]
    }

    func writeProjectFile(projectId: String, fileId: String, data: Data, mimeType: String) throws {
        try ensureProjectDirectories(projectId: projectId)
        try data.write(to: projectFilePath(projectId: projectId, fileId: fileId), options: .atomic)
        try writeMimeType(
            mimeType,
            metadataRoot: projectMetadataRoot(projectId: projectId),
            fileId: fileId
        )
    }

    func deleteProjectFile(projectId: String, fileId: String) throws {
        let safeProjectId = try safePathSegment(projectId)
        let safeFileId = try safePathSegment(fileId)
        try FileManager.default.removeItemIfExists(
            at: projectFilePath(projectId: safeProjectId, fileId: safeFileId)
        )
        try FileManager.default.removeItemIfExists(
            at: projectMetadataRoot(projectId: safeProjectId)
                .appendingPathComponent("\(safeFileId).mime")
        )
    }

    func projectFileMimeType(projectId: String, fileId: String) throws -> String {
        try readMimeType(metadataRoot: projectMetadataRoot(projectId: projectId), fileId: fileId)
    }

    func projectFileURL(projectId: String, fileId: String, mimeType: String) -> String {
        let extensionValue = projectFileExtension(mimeType: mimeType)
        if let extensionValue {
            return "routevn://app/ios-files/projects/\(projectId)/typed-files/\(fileId)/asset.\(extensionValue)"
        }
        return "routevn://app/ios-files/projects/\(projectId)/files/\(fileId)"
    }

    func writePickerFile(requestId: String, fileId: String, data: Data, mimeType: String) throws {
        let filesRoot = try safeRelativeURL(
            root: pickerRequestRoot(requestId: requestId),
            relativePath: "files"
        )
        let metadataRoot = try safeRelativeURL(
            root: pickerRequestRoot(requestId: requestId),
            relativePath: "file-metadata"
        )
        try FileManager.default.createDirectory(at: filesRoot, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: metadataRoot, withIntermediateDirectories: true)
        try data.write(to: try safeRelativeURL(root: filesRoot, relativePath: fileId), options: .atomic)
        try writeMimeType(mimeType, metadataRoot: metadataRoot, fileId: fileId)
    }

    func deletePickerRequestFiles(requestId: String) throws {
        try FileManager.default.removeItemIfExists(at: pickerRequestRoot(requestId: requestId))
    }

    func downloadURL(filename: String) throws -> URL {
        try FileManager.default.createDirectory(at: downloadsRoot, withIntermediateDirectories: true)
        return downloadsRoot.appendingPathComponent(sanitizeFilename(filename, fallback: "download"))
    }

    func resolveRouteVNURL(_ url: URL) throws -> (url: URL, mimeType: String) {
        let path = normalizedPath(url.path)
        if path == "" || path == "/" {
            return try resolveWebPath("ios/index.html")
        }
        if path.hasPrefix("ios-files/") {
            return try resolveInternalFilePath(String(path.dropFirst("ios-files/".count)))
        }
        return try resolveWebPath(path)
    }

    func safePathSegment(_ value: String) throws -> String {
        let segment = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard segment.range(of: "^[A-Za-z0-9_-]{1,128}$", options: .regularExpression) != nil else {
            throw RouteVNError.message("Invalid app storage path segment.")
        }
        return segment
    }

    private func pickerRequestRoot(requestId: String) throws -> URL {
        try safeRelativeURL(root: pickerRoot, relativePath: safePathSegment(requestId))
    }

    private func resolveWebPath(_ path: String) throws -> (url: URL, mimeType: String) {
        let fileURL = try safeRelativeURL(root: webRoot, relativePath: normalizedPath(path))
        guard FileManager.default.fileExists(atPath: fileURL.path) else {
            throw RouteVNError.message("Packaged web asset was not found.")
        }
        return (fileURL, mimeTypeForURL(fileURL, fallbackName: fileURL.lastPathComponent))
    }

    private func resolveInternalFilePath(_ path: String) throws -> (url: URL, mimeType: String) {
        let parts = normalizedPath(path).split(separator: "/").map(String.init)
        if parts.count == 4 && parts[0] == "projects" && parts[2] == "files" {
            let projectId = try safePathSegment(parts[1])
            let fileId = try safePathSegment(parts[3])
            let fileURL = try projectFilePath(projectId: projectId, fileId: fileId)
            return (fileURL, try projectFileMimeType(projectId: projectId, fileId: fileId))
        }

        if parts.count == 5 && parts[0] == "projects" && parts[2] == "typed-files" && parts[4].hasPrefix("asset.") {
            let projectId = try safePathSegment(parts[1])
            let fileId = try safePathSegment(parts[3])
            let fileURL = try projectFilePath(projectId: projectId, fileId: fileId)
            return (fileURL, try projectFileMimeType(projectId: projectId, fileId: fileId))
        }

        if parts.count == 4 && parts[0] == "picker" && parts[2] == "files" {
            let requestId = try safePathSegment(parts[1])
            let fileId = try safePathSegment(parts[3])
            let requestRoot = try pickerRequestRoot(requestId: requestId)
            let filesRoot = try safeRelativeURL(root: requestRoot, relativePath: "files")
            let metadataRoot = try safeRelativeURL(root: requestRoot, relativePath: "file-metadata")
            let fileURL = try safeRelativeURL(root: filesRoot, relativePath: fileId)
            return (fileURL, try readMimeType(metadataRoot: metadataRoot, fileId: fileId))
        }

        throw RouteVNError.message("Invalid app file URL.")
    }

    private func safeRelativeURL(root: URL, relativePath: String) throws -> URL {
        let normalizedRelativePath = normalizedPath(relativePath)
        guard !normalizedRelativePath.isEmpty else {
            throw RouteVNError.message("Relative path is required.")
        }

        let rootURL = root.standardizedFileURL
        let targetURL = rootURL.appendingPathComponent(normalizedRelativePath).standardizedFileURL
        let rootPath = rootURL.path
        let targetPath = targetURL.path
        guard targetPath == rootPath || targetPath.hasPrefix(rootPath + "/") else {
            throw RouteVNError.message("Path escapes app storage.")
        }
        return targetURL
    }

    private func normalizedPath(_ value: String) -> String {
        var path = value.trimmingCharacters(in: .whitespacesAndNewlines)
        while path.hasPrefix("/") {
            path.removeFirst()
        }
        return path
    }

    private func writeMimeType(_ mimeType: String, metadataRoot: URL, fileId: String) throws {
        try FileManager.default.createDirectory(at: metadataRoot, withIntermediateDirectories: true)
        try normalizeMimeType(mimeType)
            .data(using: .utf8)?
            .write(to: metadataRoot.appendingPathComponent("\(try safePathSegment(fileId)).mime"), options: .atomic)
    }

    private func readMimeType(metadataRoot: URL, fileId: String) throws -> String {
        let metadataURL = metadataRoot.appendingPathComponent("\(try safePathSegment(fileId)).mime")
        guard let data = try? Data(contentsOf: metadataURL),
              let mimeType = String(data: data, encoding: .utf8) else {
            return "application/octet-stream"
        }
        return normalizeMimeType(mimeType)
    }
}

private extension FileManager {
    func removeItemIfExists(at url: URL) throws {
        if fileExists(atPath: url.path) {
            try removeItem(at: url)
        }
    }
}

private func requiredString(_ payload: [String: Any], _ key: String) throws -> String {
    let value = stringValue(payload[key])
    if value.isEmpty {
        throw RouteVNError.message("\(key) is required.")
    }
    return value
}

private func stringValue(_ value: Any?) -> String {
    if let value = value as? String {
        return value
    }
    if let value = value {
        return String(describing: value)
    }
    return ""
}

private func optionalString(_ payload: [String: Any], key: String) -> String? {
    guard let value = payload[key], !(value is NSNull) else {
        return nil
    }
    return stringValue(value)
}

private func javaScriptStringLiteral(_ value: String) -> String {
    guard
        let data = try? JSONEncoder().encode(value),
        let json = String(data: data, encoding: .utf8)
    else {
        return "\"\""
    }

    return json
}

private func boolValue(_ value: Any?) -> Bool {
    if let value = value as? Bool {
        return value
    }
    if let value = value as? NSNumber {
        return value.boolValue
    }
    let normalizedValue = stringValue(value).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return ["1", "true", "yes", "on"].contains(normalizedValue)
}

private func normalizeMimeType(_ value: String) -> String {
    let mimeType = value.trimmingCharacters(in: .whitespacesAndNewlines)
    return mimeType.isEmpty ? "application/octet-stream" : mimeType
}

private func isUnreliableMimeType(_ value: String) -> Bool {
    let mimeType = normalizeMimeType(value).lowercased()
    return mimeType == "application/octet-stream" || mimeType == "text/plain"
}

private func mimeTypeForURL(_ url: URL, fallbackName: String) -> String {
    if let resourceValues = try? url.resourceValues(forKeys: [.contentTypeKey]),
       let mimeType = resourceValues.contentType?.preferredMIMEType {
        return normalizeMimeType(mimeType)
    }

    if let type = UTType(filenameExtension: url.pathExtension),
       let mimeType = type.preferredMIMEType {
        return normalizeMimeType(mimeType)
    }

    if let type = UTType(filenameExtension: URL(fileURLWithPath: fallbackName).pathExtension),
       let mimeType = type.preferredMIMEType {
        return normalizeMimeType(mimeType)
    }

    return "application/octet-stream"
}

private func createBundleHeader(manifestLength: Int) throws -> Data {
    if manifestLength > Int(UInt32.max) {
        throw RouteVNError.message("Bundle manifest is too large.")
    }

    var header = Data(repeating: 0, count: 16)
    header[0] = 4
    var bigEndianManifestLength = UInt32(manifestLength).bigEndian
    let lengthData = withUnsafeBytes(of: &bigEndianManifestLength) { Data($0) }
    header.replaceSubrange(1..<5, with: lengthData)
    return header
}

private func sha256Hex(data: Data) -> String {
    hexString(SHA256.hash(data: data))
}

private func sha256Hex(fileURL: URL) throws -> String {
    var hasher = SHA256()
    try forEachFileChunk(fileURL) { data in
        hasher.update(data: data)
    }
    return hexString(hasher.finalize())
}

private func hexString<DigestBytes: Sequence>(_ bytes: DigestBytes) -> String where DigestBytes.Element == UInt8 {
    bytes.map { String(format: "%02x", $0) }.joined()
}

private func projectFileExtension(mimeType: String) -> String? {
    switch normalizeMimeType(mimeType).lowercased() {
    case "audio/mpeg", "audio/mp3":
        return "mp3"
    case "audio/ogg":
        return "ogg"
    case "audio/wav", "audio/wave", "audio/x-wav":
        return "wav"
    case "image/gif":
        return "gif"
    case "image/jpeg":
        return "jpg"
    case "image/png":
        return "png"
    case "image/svg+xml":
        return "svg"
    case "image/webp":
        return "webp"
    case "video/mp4":
        return "mp4"
    case "video/quicktime":
        return "mov"
    case "video/webm":
        return "webm"
    default:
        return nil
    }
}

private func sanitizeFilename(_ filename: String, fallback: String) -> String {
    var resolvedFilename = filename.trimmingCharacters(in: .whitespacesAndNewlines)
    if resolvedFilename.isEmpty {
        resolvedFilename = fallback
    }
    resolvedFilename = resolvedFilename.replacingOccurrences(of: "/", with: "-")
    resolvedFilename = resolvedFilename.replacingOccurrences(of: "\\", with: "-")
    resolvedFilename = resolvedFilename.replacingOccurrences(of: "\n", with: " ")
    resolvedFilename = resolvedFilename.replacingOccurrences(of: "\r", with: " ")
    resolvedFilename = resolvedFilename.replacingOccurrences(of: "\t", with: " ")
    if resolvedFilename.count > 160 {
        resolvedFilename = String(resolvedFilename.prefix(160))
    }
    return resolvedFilename
}
