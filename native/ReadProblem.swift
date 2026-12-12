import Foundation
import Vision

// One isolated process per user-selected image. No file paths or network calls.
let bytes = FileHandle.standardInput.readDataToEndOfFile()
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["zh-Hans", "en-US"]
request.usesLanguageCorrection = false
request.minimumTextHeight = 0.004
do {
    try VNImageRequestHandler(data: bytes, options: [:]).perform([request])
    for line in request.results ?? [] {
        if let top = line.topCandidates(1).first { print(top.string) }
    }
} catch { exit(1) }
