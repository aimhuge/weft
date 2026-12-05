#!/usr/bin/env node
// Builds native/keychain/build/WeftKeychain.app: the account key's iCloud Keychain helper (native/keychain/main.swift,
// docs/architecture/teams-vault.md, "Your own Macs"). A bundle, not a bare binary, because keychain-access-groups is a
// restricted entitlement on macOS and only a bundle can carry the provisioning profile that allows it.
//
//   WEFT_KEYCHAIN_IDENTITY  codesign identity (default: ad-hoc, which builds but can't reach the keychain group)
//   WEFT_KEYCHAIN_PROFILE   path to a Developer ID provisioning profile for app.weft.desktop.keychain with the group
//
// Without both, the helper still builds and `probe` answers -34018 (no entitlement): Weft then keeps the account key
// off and uses the email path (electron/account-key.cjs).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "native/keychain");
function build(output, identity, profile) {
  const app = path.join(output, "WeftKeychain.app");
  const contents = path.join(app, "Contents");
  fs.rmSync(app, { recursive: true, force: true });
  fs.mkdirSync(path.join(contents, "MacOS"), { recursive: true });
  execFileSync("xcrun", ["swiftc", "-O", path.join(src, "main.swift"), "-o", path.join(contents, "MacOS/weft-keychain")], { stdio: "inherit" });
  fs.writeFileSync(
    path.join(contents, "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
    <key>CFBundleIdentifier</key><string>app.weft.desktop.keychain</string>
    <key>CFBundleExecutable</key><string>weft-keychain</string>
    <key>CFBundleName</key><string>WeftKeychain</string>
    <key>CFBundlePackageType</key><string>APPL</string>
    <key>LSUIElement</key><true/>
</dict></plist>
`,
  );
  if (profile) fs.copyFileSync(profile, path.join(contents, "embedded.provisionprofile"));
  const sign = identity
    ? ["--force", "--options", "runtime", "--timestamp", "--entitlements", path.join(src, "keychain.entitlements"), "-s", identity, app]
    : ["--force", "-s", "-", app];
  execFileSync("codesign", sign, { stdio: "inherit" });
  console.log(`built ${path.relative(root, app)} (${identity ? "signed" : "ad-hoc: the keychain group stays out of reach"}${profile ? ", with profile" : ""})`);
}
// electron-builder's beforePack hook runs on the signing host for both local and remote builds.
export default async function beforePack({ electronPlatformName }) {
  if (electronPlatformName !== "darwin") return;
  const output = path.join(src, "build/packaged");
  fs.rmSync(output, { recursive: true, force: true });
  fs.mkdirSync(output, { recursive: true });
  const profile = process.env.WEFT_KEYCHAIN_PROFILE;
  if (!profile) return;
  const identity = process.env.WEFT_KEYCHAIN_IDENTITY ?? process.env.CSC_NAME;
  if (!identity) throw new Error("Set WEFT_KEYCHAIN_IDENTITY to sign the provisioned keychain helper.");
  build(output, identity, profile);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  build(path.join(src, "build"), process.env.WEFT_KEYCHAIN_IDENTITY, process.env.WEFT_KEYCHAIN_PROFILE);
}
