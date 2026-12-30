import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";

// Load the same TypeScript modules the desktop app uses, without starting a web server.
test("converter serializes overlapping drops and keeps export preferences", async (t) => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: "custom",
  });
  t.after(() => server.close());
  const { api } = await server.ssrLoadModule("/src/lib/api.ts");
  const { useConverter, clearFiles, addFiles } = await server.ssrLoadModule("/src/store/converter.ts");

  const probes = [];
  let active = 0;
  let peak = 0;
  api.inspectMedia = async (path) => {
    probes.push(path);
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    if (path === "broken.wav") throw new Error("Unreadable");
    return { path, duration: 150, size: 4096, audio: "AAC", video: path.endsWith(".mp4") ? "H264" : null };
  };
  await Promise.all([
    addFiles(["test.wav", "a.mp4"]),
    addFiles(["a.mp4", "broken.wav", "b.mp4"]),
  ]);
  await addFiles(["test.wav"]);
  const state = useConverter.getState();
  assert.equal(peak, 1);
  assert.equal(state.mode, "audio");
  assert.deepEqual(probes, ["test.wav", "a.mp4", "broken.wav", "b.mp4"]);
  assert.deepEqual(state.files.map((file) => file.path), ["test.wav", "a.mp4", "b.mp4"]);
  assert.equal(state.inspecting, 0);

  useConverter.setState({ start: "0:30", end: "1:00", bitrate: 256 });
  clearFiles();
  const cleared = useConverter.getState();
  assert.deepEqual(cleared.files, []);
  assert.equal(cleared.start, "");
  assert.equal(cleared.end, "");
  assert.equal(cleared.bitrate, 256);
});
