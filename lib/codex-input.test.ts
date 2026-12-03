import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";
import { codexInput } from "./codex-input";

// codexInput only reads `type` and `message.content`; the cast keeps each fixture to exactly the
// two fields under test instead of a full SDKMessage per shape.
const user = (content: unknown) => ({ type: "user", message: { content } }) as unknown as SDKMessage;
const other = (type: string) => ({ type, message: { content: "ignored" } }) as unknown as SDKMessage;

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

describe("codexInput", () => {
  it("returns nothing for a message that isn't a user message", () => {
    expect(codexInput(other("assistant"))).toEqual({ text: "", images: [] });
    expect(codexInput(other("system"))).toEqual({ text: "", images: [] });
    expect(codexInput(other("result"))).toEqual({ text: "", images: [] });
  });

  it("passes string content straight through as the text", () => {
    expect(codexInput(user("hello there"))).toEqual({ text: "hello there", images: [] });
    expect(codexInput(user(""))).toEqual({ text: "", images: [] });
  });

  it("returns nothing for content that is neither a string nor an array", () => {
    expect(codexInput(user(undefined))).toEqual({ text: "", images: [] });
    expect(codexInput(user(null))).toEqual({ text: "", images: [] });
    expect(codexInput(user(42))).toEqual({ text: "", images: [] });
    expect(codexInput(user({ text: "nope" }))).toEqual({ text: "", images: [] });
  });

  it("joins the array's text parts with newlines and collects base64 images", () => {
    const message = user([
      { type: "text", text: "first" },
      { type: "image", source: { type: "base64", media_type: "image/png", data: b64("png-bytes") } },
      { type: "text", text: "second" },
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: b64("jpeg-bytes") } },
    ]);
    expect(codexInput(message)).toEqual({
      text: "first\nsecond",
      images: [
        { mediaType: "image/png", data: b64("png-bytes") },
        { mediaType: "image/jpeg", data: b64("jpeg-bytes") },
      ],
    });
  });

  it("returns empty strings and lists for an empty content array", () => {
    expect(codexInput(user([]))).toEqual({ text: "", images: [] });
  });

  it("keeps a single text part as the whole text", () => {
    expect(codexInput(user([{ type: "text", text: "only" }]))).toEqual({ text: "only", images: [] });
  });

  it("skips a text part whose text isn't a string, and an empty one", () => {
    expect(codexInput(user([{ type: "text", text: "" }, { type: "text", text: "kept" }]))).toEqual({
      text: "kept",
      images: [],
    });
    expect(codexInput(user([{ type: "text" }, { type: "text", text: 7 }, { type: "text", text: "kept" }]))).toEqual({
      text: "kept",
      images: [],
    });
  });

  it("skips parts with no source at all", () => {
    expect(codexInput(user([{ type: "text", text: "hi" }, { type: "tool_result", content: "x" }]))).toEqual({
      text: "hi",
      images: [],
    });
  });

  it("skips an image whose source is missing or isn't an object", () => {
    expect(codexInput(user([{ type: "image" }, { type: "image", source: null }, { type: "image", source: "raw" }]))).toEqual({
      text: "",
      images: [],
    });
  });

  it("skips a source that isn't base64, or is missing a field or has a non-string one", () => {
    expect(codexInput(user([{ type: "image", source: { type: "url", url: "https://example.com/a.png" } }]))).toEqual({
      text: "",
      images: [],
    });
    // type: "base64" but no media_type.
    expect(codexInput(user([{ type: "image", source: { type: "base64", data: b64("x") } }]))).toEqual({ text: "", images: [] });
    // media_type present but not a string.
    expect(codexInput(user([{ type: "image", source: { type: "base64", media_type: 5, data: b64("x") } }]))).toEqual({
      text: "",
      images: [],
    });
    // no data at all.
    expect(codexInput(user([{ type: "image", source: { type: "base64", media_type: "image/png" } }]))).toEqual({
      text: "",
      images: [],
    });
    // data present but not a string.
    expect(codexInput(user([{ type: "image", source: { type: "base64", media_type: "image/png", data: 1 } }]))).toEqual({
      text: "",
      images: [],
    });
  });

  it("accepts an unknown media type as an image", () => {
    expect(codexInput(user([{ type: "image", source: { type: "base64", media_type: "image/avif", data: b64("x") } }]))).toEqual({
      text: "",
      images: [{ mediaType: "image/avif", data: b64("x") }],
    });
  });

  it("keeps the images in the order the parts arrived", () => {
    const message = user([
      { type: "image", source: { type: "base64", media_type: "image/gif", data: b64("gif") } },
      { type: "image", source: { type: "base64", media_type: "image/png", data: b64("png") } },
      { type: "image", source: { type: "base64", media_type: "image/gif", data: b64("gif2") } },
    ]);
    expect(codexInput(message).images.map((i) => i.data)).toEqual([b64("gif"), b64("png"), b64("gif2")]);
  });
});
