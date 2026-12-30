// The camera that reads the code on your Mac.
import AVFoundation
import SwiftUI
import UIKit
import Vision
import VisionKit

struct ScanPage: View {
    let found: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    private enum Camera { case asking, on, off, none }
    @State private var camera = Camera.asking
    /// Something was scanned that isn't a code from your Mac.
    @State private var wrong = false

    var body: some View {
        NavigationStack {
            Group {
                switch camera {
                case .asking: Color.black
                case .on: scanner
                case .off:
                    ContentUnavailableView { Label("The camera is off for this app", systemImage: "camera") } description: { Text("Allow it in Settings to scan the code. Or go back and paste the link.") } actions: {
                        Button("Open Settings") { if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) } }.prominent()
                    }
                case .none: ContentUnavailableView("There’s no camera here", systemImage: "camera", description: Text("Go back and paste the link instead."))
                }
            }
            .navigationTitle("Scan the code").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        .task(id: phase) { if phase == .active { await look() } }
    }
    private var scanner: some View {
        Group { if DataScannerViewController.isSupported { NewScanner(found: check) } else { OldScanner(found: check) } }
            .ignoresSafeArea(edges: .bottom)
            .overlay(alignment: .bottom) {
                Text(wrong ? "That’s another code. Scan the one in Settings, iPhone on your Mac." : "Point the camera at the code on your Mac.")
                    .font(.headline).multilineTextAlignment(.center).padding(.horizontal, 18).padding(.vertical, 12).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16)).padding(24)
            }
    }
    private func check(_ text: String) {
        if PairLink(text) == nil { wrong = true } else { found(text) }
    }
    private func look() async {
        guard AVCaptureDevice.default(for: .video) != nil else { camera = .none; return }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: camera = .on
        case .notDetermined: camera = await AVCaptureDevice.requestAccess(for: .video) ? .on : .off
        default: camera = .off
        }
    }
}

/// On newer iPhones the system finds the code and marks it.
private struct NewScanner: UIViewControllerRepresentable {
    let found: (String) -> Void
    func makeCoordinator() -> Eye { Eye(found: found) }
    func makeUIViewController(context: Context) -> DataScannerViewController {
        let c = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], qualityLevel: .balanced, recognizesMultipleItems: false, isHighFrameRateTrackingEnabled: false, isPinchToZoomEnabled: true, isGuidanceEnabled: false, isHighlightingEnabled: true)
        c.delegate = context.coordinator
        // It can only start once it's on the screen, which takes a moment.
        Task {
            for _ in 0..<20 {
                if c.isScanning { return }
                if c.view.window != nil { try? c.startScanning() }
                try? await Task.sleep(for: .milliseconds(150))
            }
        }
        return c
    }
    func updateUIViewController(_ c: DataScannerViewController, context: Context) { if !c.isScanning { try? c.startScanning() } }
    static func dismantleUIViewController(_ c: DataScannerViewController, coordinator: Eye) { c.stopScanning() }

    final class Eye: NSObject, DataScannerViewControllerDelegate {
        private let found: (String) -> Void
        init(found: @escaping (String) -> Void) { self.found = found }
        func dataScanner(_ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem], allItems: [RecognizedItem]) {
            for item in addedItems { if case .barcode(let code) = item, let text = code.payloadStringValue { found(text); return } }
        }
    }
}

/// On the others the plain camera does it.
private struct OldScanner: UIViewControllerRepresentable {
    let found: (String) -> Void
    func makeUIViewController(context: Context) -> CameraController { let c = CameraController(); c.found = found; return c }
    func updateUIViewController(_ c: CameraController, context: Context) {}
}
private final class CameraController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    var found: ((String) -> Void)?
    private let session = AVCaptureSession()
    private var preview: AVCaptureVideoPreviewLayer?
    private var last = ""

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        guard let camera = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: camera), session.canAddInput(input) else { return }
        session.addInput(input)
        let output = AVCaptureMetadataOutput()
        guard session.canAddOutput(output) else { return }
        session.addOutput(output)
        output.setMetadataObjectsDelegate(self, queue: .main)
        output.metadataObjectTypes = [.qr]
        let layer = AVCaptureVideoPreviewLayer(session: session)
        layer.videoGravity = .resizeAspectFill
        view.layer.addSublayer(layer)
        preview = layer
    }
    override func viewDidLayoutSubviews() { super.viewDidLayoutSubviews(); preview?.frame = view.bounds }
    override func viewWillAppear(_ animated: Bool) { super.viewWillAppear(animated); run(true) }
    override func viewWillDisappear(_ animated: Bool) { super.viewWillDisappear(animated); run(false) }
    /// Starting takes a moment, so it doesn't happen on the main thread.
    private func run(_ on: Bool) {
        nonisolated(unsafe) let s = session
        DispatchQueue.global(qos: .userInitiated).async { if on { s.startRunning() } else { s.stopRunning() } }
    }
    nonisolated func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput metadataObjects: [AVMetadataObject], from connection: AVCaptureConnection) {
        let text = metadataObjects.compactMap { ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }.first
        // It's called on the main queue, as asked for above.
        MainActor.assumeIsolated { if let text, text != last { last = text; found?(text) } }
    }
}
