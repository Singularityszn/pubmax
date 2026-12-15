import Capacitor
import ImageIO
import UIKit

@objc(SignPostcardPlugin)
public final class SignPostcardPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SignPostcardPlugin"
    public let jsName = "SignPostcard"
    public let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "cache", returnType: CAPPluginReturnPromise)]

    @objc func cache(_ call: CAPPluginCall) {
        guard let base64 = call.getString("png"), base64.utf8.count <= 1024 * 1024,
              let data = Data(base64Encoded: base64),
              let source = CGImageSourceCreateWithData(data as CFData, nil),
              CGImageSourceGetType(source) as String? == "public.png",
              let size = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              size[kCGImagePropertyPixelWidth] as? Int == 1440,
              size[kCGImagePropertyPixelHeight] as? Int == 960,
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
              let png = UIImage(cgImage: image).pngData(),
              let cache = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else {
            call.reject("Invalid postcard")
            return
        }
        let file = cache.appendingPathComponent("pub-sign-safari.png")
        do {
            try png.write(to: file, options: .atomic)
            call.resolve(["uri": file.absoluteString])
        } catch {
            call.reject("Could not prepare the postcard")
        }
    }
}
