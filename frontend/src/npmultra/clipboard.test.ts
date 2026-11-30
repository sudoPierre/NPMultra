import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "./clipboard";

const setSecure = (secure: boolean) =>
	Object.defineProperty(window, "isSecureContext", { value: secure, configurable: true });

describe("copyText", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
		document.body.innerHTML = "";
	});

	it("uses the Clipboard API on a secure page", async () => {
		setSecure(true);
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
		expect(await copyText("abc")).toBe(true);
		expect(writeText).toHaveBeenCalledWith("abc");
	});

	it("falls back to execCommand over plain HTTP", async () => {
		setSecure(false);
		let copied = "";
		document.execCommand = vi.fn(() => {
			copied = (document.querySelector("textarea") as HTMLTextAreaElement).value;
			return true;
		});
		expect(await copyText("token-123")).toBe(true);
		expect(copied).toBe("token-123");
		expect(document.querySelector("textarea")).toBeNull();
	});

	it("falls back when the Clipboard API refuses", async () => {
		setSecure(true);
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
			configurable: true,
		});
		document.execCommand = vi.fn(() => true);
		expect(await copyText("x")).toBe(true);
		expect(document.execCommand).toHaveBeenCalledWith("copy");
	});

	it("reports a failure", async () => {
		setSecure(false);
		document.execCommand = vi.fn(() => false);
		expect(await copyText("x")).toBe(false);
	});
});
