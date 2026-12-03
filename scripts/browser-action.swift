import AppKit
import ApplicationServices

let pid = Int32(CommandLine.arguments[1])!
let browser = AXUIElementCreateApplication(pid)

func attribute(_ node: AXUIElement, _ key: String) -> CFTypeRef? {
    var result: CFTypeRef?
    return AXUIElementCopyAttributeValue(node, key as CFString, &result) == .success ? result : nil
}

func actionButton(in node: AXUIElement) -> AXUIElement? {
    let role = attribute(node, kAXRoleAttribute) as? String
    if role == "AXWebArea" || role == "AXMenuBar" { return nil }
    let title = attribute(node, kAXTitleAttribute) as? String ?? ""
    let description = attribute(node, kAXDescriptionAttribute) as? String ?? ""
    if role?.contains("Button") == true && (title.hasPrefix("AnnoToAI") || description.hasPrefix("AnnoToAI")) { return node }
    if title.contains("AnnoToAI") || description.contains("AnnoToAI") {
        fputs("Observed \(role ?? "") \(title) \(description)\n", stderr)
    }
    for child in attribute(node, kAXChildrenAttribute) as? [AXUIElement] ?? [] {
        if let button = actionButton(in: child) { return button }
    }
    return nil
}

if let button = actionButton(in: browser) {
    let result = AXUIElementPerformAction(button, kAXPressAction as CFString)
    if result == .success { exit(0) }
    fputs("AXPress failed with \(result.rawValue).\n", stderr)
}
fputs("Could not press the pinned AnnoToAI button. Check macOS Accessibility for the test runner.\n", stderr)
exit(1)
