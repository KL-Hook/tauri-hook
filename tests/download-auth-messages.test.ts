import { expect, test } from "bun:test";
import { getAuthMessages, getErrorMessage } from "../src/features/downloads/authMessages";

test("known command errors map to user-facing messages", () => {
  expect(getErrorMessage("download_auth_browser_required", "saveError")).toBe("browserRequired");
  expect(getErrorMessage("download_auth_invalid_profile", "saveError")).toBe("invalidProfile");
  expect(getErrorMessage("download_auth_file_required", "saveError")).toBe("fileRequired");
  expect(getErrorMessage("download_auth_invalid_file", "saveError")).toBe("invalidFile");
  expect(getErrorMessage("download_directory_unavailable", "saveError")).toBe("directoryError");
});

test("unknown or malformed errors fall back to the caller default", () => {
  expect(getErrorMessage("download_failed", "pickerError")).toBe("pickerError");
  expect(getErrorMessage(new Error("boom"), "loadError")).toBe("loadError");
  expect(getErrorMessage(undefined, "saveError")).toBe("saveError");
  expect(getErrorMessage("toString", "saveError")).toBe("saveError");
});

test("every language exposes the same message keys", () => {
  const english = getAuthMessages("en");
  const expected = Object.keys(english).sort();
  expect(Object.keys(getAuthMessages("zh-Hans")).sort()).toEqual(expected);
  expect(Object.keys(getAuthMessages("zh-Hant")).sort()).toEqual(expected);
});

test("language selection resolves the expected copy", () => {
  expect(getAuthMessages("zh-Hans").save).toBe("保存");
  expect(getAuthMessages("zh-Hant").save).toBe("儲存");
  expect(getAuthMessages("ja").save).toBe("Save");
});
