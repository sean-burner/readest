import Foundation
import Tauri

#if canImport(FoundationModels)
  import FoundationModels
#endif

// Apple's on-device language model (Foundation Models, iOS 26+): the ~3B model
// behind Apple Intelligence. Free, offline and private, but with a small
// context window (4,096 tokens for instructions, prompt and reply together),
// so the web side only sends it short tasks such as word lookups and chapter
// recaps, and falls back to Claude when it is unavailable or fails.
//
// The SDK check (canImport) keeps the app building with Xcode versions older
// than 26; the #available check keeps it running on iOS versions older than 26.

class OnDeviceLLMGenerateArgs: Decodable {
  let instructions: String?
  let prompt: String
  let temperature: Double?
  let maxTokens: Int?
}

extension NativeBridgePlugin {
  @objc public func on_device_llm_status(_ invoke: Invoke) {
    #if canImport(FoundationModels)
      if #available(iOS 26.0, *) {
        let availability = SystemLanguageModel.default.availability
        if case .available = availability {
          invoke.resolve(["available": true])
          return
        }
        var reason = "unavailable"
        if case .unavailable(let why) = availability {
          // deviceNotEligible, appleIntelligenceNotEnabled or modelNotReady.
          reason = String(describing: why)
        }
        invoke.resolve(["available": false, "reason": reason])
        return
      }
      invoke.resolve(["available": false, "reason": "osTooOld"])
    #else
      invoke.resolve(["available": false, "reason": "sdkTooOld"])
    #endif
  }

  @objc public func on_device_llm_generate(_ invoke: Invoke) {
    let args: OnDeviceLLMGenerateArgs
    do {
      args = try invoke.parseArgs(OnDeviceLLMGenerateArgs.self)
    } catch {
      invoke.reject("Invalid arguments: \(error.localizedDescription)")
      return
    }
    #if canImport(FoundationModels)
      if #available(iOS 26.0, *) {
        Task {
          do {
            // A fresh session per request: every lookup gets the whole
            // context window, and no earlier lookup leaks into the next one.
            let session: LanguageModelSession
            if let instructions = args.instructions, !instructions.isEmpty {
              session = LanguageModelSession(instructions: instructions)
            } else {
              session = LanguageModelSession()
            }
            let options = GenerationOptions(
              temperature: args.temperature,
              maximumResponseTokens: args.maxTokens
            )
            let response = try await session.respond(to: args.prompt, options: options)
            invoke.resolve(["text": response.content])
          } catch {
            invoke.reject("On-device model failed: \(error)")
          }
        }
        return
      }
      invoke.reject("The on-device model needs iOS 26 or later")
    #else
      invoke.reject("This build has no on-device model support")
    #endif
  }
}
