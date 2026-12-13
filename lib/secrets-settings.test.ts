// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OPEN_SETTINGS_EVENT, openSecretsSettings, takeSecretsFocus, useOpenVault } from "./secrets-settings";
import { rememberedPage } from "./settings-nav";
import { secretsSettingsNote } from "./secrets-settings-view";

describe("openSecretsSettings", () => {
  it("remembers the Secrets page, keeps the vault to show once, and asks the board to open Settings", () => {
    const heard = vi.fn();
    window.addEventListener(OPEN_SETTINGS_EVENT, heard);
    openSecretsSettings("github:o/web");
    expect(rememberedPage()).toBe("secrets");
    expect(heard).toHaveBeenCalled();
    expect(takeSecretsFocus()).toBe("github:o/web");
    expect(takeSecretsFocus()).toBeNull();
    openSecretsSettings();
    expect(takeSecretsFocus()).toBeNull();
    window.removeEventListener(OPEN_SETTINGS_EVENT, heard);
  });
});

describe("useOpenVault", () => {
  it("starts on the vault asked for, moves to each one asked for after, and stops listening once gone", () => {
    openSecretsSettings("github:o/a");
    const { result, unmount } = renderHook(() => useOpenVault());
    expect(result.current[0]).toBe("github:o/a");
    act(() => openSecretsSettings("github:o/b"));
    expect(result.current[0]).toBe("github:o/b");
    act(() => result.current[1](null));
    act(() => openSecretsSettings());
    expect(result.current[0]).toBeNull();
    unmount();
    openSecretsSettings("github:o/c");
    expect(takeSecretsFocus()).toBe("github:o/c");
  });
});

describe("secretsSettingsNote", () => {
  it("is null once there are vaults", () => {
    expect(secretsSettingsNote(true, { unlocked: false, vaults: [{ id: "a" } as never] }, null)).toBeNull();
  });
});
