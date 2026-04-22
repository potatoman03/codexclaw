import test from "node:test";
import assert from "node:assert/strict";
import { ArtifactRelay, collectArtifactReferences } from "../src/artifact-relay.js";
import { buildTurnInput } from "../src/codex-app-server-client.js";

test("builds multimodal turn input with local images", () => {
  assert.deepEqual(
    buildTurnInput("describe this", [{ type: "localImage", path: "/tmp/upload.jpg" }]),
    [
      { type: "text", text: "describe this", text_elements: [] },
      { type: "localImage", path: "/tmp/upload.jpg" }
    ]
  );
});

test("collects artifact references from completed image items", () => {
  const refs = collectArtifactReferences({
    item: {
      type: "dynamicToolCall",
      contentItems: [
        { type: "inputImage", imageUrl: "data:image/png;base64,AAAA" },
        { type: "inputText", text: "saved at /var/folders/example/screenshot.png" }
      ]
    }
  });

  assert.deepEqual(refs, ["data:image/png;base64,AAAA", "/var/folders/example/screenshot.png"]);
});

test("collects image view and generated image paths", () => {
  const refs = collectArtifactReferences({
    a: { type: "imageView", path: "/Users/example/Desktop/capture.png" },
    b: { type: "imageGeneration", savedPath: "/Volumes/Workspace/out/result.webp", result: "" }
  });

  assert.deepEqual(refs, ["/Users/example/Desktop/capture.png", "/Volumes/Workspace/out/result.webp"]);
});

test("collects MCP image content blocks", () => {
  const refs = collectArtifactReferences({
    item: {
      type: "mcpToolCall",
      result: {
        content: [
          { type: "image", data: "AAAA", mimeType: "image/png" },
          { type: "resource", resource: { blob: "BBBB", mime_type: "image/jpeg" } }
        ]
      }
    }
  });

  assert.deepEqual(refs, ["data:image/png;base64,AAAA", "data:image/jpeg;base64,BBBB"]);
});

test("artifact relay sends the final reference by default", async () => {
  const telegram = {
    photos: [] as string[],
    async sendPhotoUrl(_chatId: number, url: string): Promise<void> {
      this.photos.push(url);
    }
  };
  const relay = new ArtifactRelay(telegram as any, "/tmp");

  const sent = await relay.relayReferences(1, ["https://example.test/first.png", "https://example.test/final.png"]);

  assert.equal(sent, 1);
  assert.deepEqual(telegram.photos, ["https://example.test/final.png"]);
});
