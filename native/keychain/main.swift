// Only this signed helper can create account keys in Weft's access group. A query by public
// key verifies that this iCloud Keychain owns the private half without reading its data.
import CryptoKit
import Foundation
import LocalAuthentication
import Security

let group = "H78XB55WG8.app.weft.desktop.shared"

func out(_ result: [String: Any], _ code: Int32 = 0) -> Never {
  let data = try! JSONSerialization.data(withJSONObject: result)
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write(Data([10]))
  exit(code)
}

func fail(_ status: OSStatus) -> Never {
  out(["error": (SecCopyErrorMessageString(status, nil) as String?) ?? "Keychain error",
       "status": Int(status)], 1)
}

func query(_ account: String, _ publicKey: String) -> [String: Any] {
  [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "zip.weft.account-key.presence.v1",
    kSecAttrAccount as String: "\(account):\(publicKey)",
    kSecAttrSynchronizable as String: true,
    kSecUseDataProtectionKeychain as String: true,
    kSecAttrAccessGroup as String: group,
  ]
}

// A process outside the signed desktop must not use the helper as its own Keychain client.
func requireWeftParent() {
  let flags = SecCSFlags()
  var caller: SecCode?
  var required: SecRequirement?
  let parent = [kSecGuestAttributePid as String: NSNumber(value: getppid())] as CFDictionary
  let identity = #"anchor apple generic and identifier "app.weft.desktop" and certificate leaf[subject.OU] = "H78XB55WG8""# as CFString
  guard SecCodeCopyGuestWithAttributes(nil, parent, flags, &caller) == errSecSuccess, let caller,
        SecRequirementCreateWithString(identity, flags, &required) == errSecSuccess, let required,
        SecCodeCheckValidity(caller, flags, required) == errSecSuccess else {
    out(["error": "The signed Weft desktop is required"], 1)
  }
}

requireWeftParent()
let args = CommandLine.arguments
guard args.count >= 2 else { out(["error": "Missing operation"], 2) }
if args[1] == "probe" {
  let status = SecItemCopyMatching(query("probe", "") as CFDictionary, nil)
  guard status == errSecSuccess || status == errSecItemNotFound else { fail(status) }
  out(["ok": true, "version": 2])
}
guard args.count >= 3, UUID(uuidString: args[2]) != nil else { out(["error": "Invalid Weft account"], 2) }
if args[1] == "create" {
  let key = Curve25519.KeyAgreement.PrivateKey()
  let publicKey = key.publicKey.rawRepresentation.base64EncodedString()
  var item = query(args[2], publicKey)
  // Security.framework rejects synchronizable items with access-control constraints.
  // The access group restricts this item to the provisioned helper. Its only data read,
  // below, requires system user-presence authentication before querying Keychain.
  item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlocked
  item[kSecValueData as String] = key.rawRepresentation
  let status = SecItemAdd(item as CFDictionary, nil)
  guard status == errSecSuccess else { fail(status) }
  out(["publicKey": publicKey])
}
guard args.count == 4, Data(base64Encoded: args[3])?.count == 32 else {
  out(["error": "Invalid account public key"], 2)
}
var item = query(args[2], args[3])
let context = LAContext()
item[kSecUseAuthenticationContext as String] = context
item[kSecMatchLimit as String] = kSecMatchLimitOne
switch args[1] {
case "has":
  context.interactionNotAllowed = true
  item[kSecReturnAttributes as String] = true
  let status = SecItemCopyMatching(item as CFDictionary, nil)
  if status == errSecItemNotFound { out(["present": false]) }
  guard status == errSecSuccess else { fail(status) }
  out(["present": true])
case "get":
  do {
    let present = try await context.evaluatePolicy(.deviceOwnerAuthentication,
                                                   localizedReason: "Open your Weft vaults on this Mac")
    guard present else { out(["declined": true]) }
  } catch let error as LAError {
    switch error.code {
    case .authenticationFailed, .userCancel, .userFallback, .systemCancel, .appCancel:
      out(["declined": true])
    default:
      out(["error": "User presence could not be verified"], 1)
    }
  } catch {
    out(["error": "User presence could not be verified"], 1)
  }
  item[kSecReturnData as String] = true
  var value: CFTypeRef?
  let status = SecItemCopyMatching(item as CFDictionary, &value)
  if status == errSecItemNotFound { out(["missing": true]) }
  if status == errSecUserCanceled || status == errSecAuthFailed { out(["declined": true]) }
  guard status == errSecSuccess else { fail(status) }
  guard let data = value as? Data, let key = try? Curve25519.KeyAgreement.PrivateKey(rawRepresentation: data),
        key.publicKey.rawRepresentation.base64EncodedString() == args[3] else {
    out(["error": "Account key mismatch"], 1)
  }
  out(["privateKey": data.base64EncodedString()])
default:
  out(["error": "Unknown operation"], 2)
}
