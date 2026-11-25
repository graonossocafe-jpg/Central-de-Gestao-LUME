/**
 * Opt-in storage smoke check against the running local proxy. Creates ONLY an
 * isolated demo and a tiny test image; never sends a real mentor notification.
 * Run: pnpm --filter @workspace/api-server exec tsx src/scripts/check-participant-uploads.ts
 */
import assert from "node:assert/strict";

const base = "http://localhost:80/api/lume";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ioAAAAASUVORK5CYII=", "base64");

async function main() {
  const first = await fetch(`${base}/me`, { headers: { "x-lume-demo": "true" } });
  assert.equal(first.status, 200);
  const cookie = first.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie, "A new demo cookie is required");
  const headers = { "x-lume-demo": "true", cookie, "content-type": "application/json" };
  const call = async (path: string, method = "GET", data?: unknown) => {
    const response = await fetch(`${base}${path}`, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) });
    const body = await response.json() as any;
    assert.ok(response.ok, `${method} ${path} returned ${response.status}`);
    return body;
  };
  const people = await call("/participants") as { id: string }[];
  const participantId = people[0]!.id;
  for (const channel of ["shared", "mentors", "mindset"]) {
    const request = await call(`/participants/${participantId}/uploads`, "POST", {
      channel, name: "qa-storage.png", contentType: "image/png", size: png.length,
      ...(channel === "mindset" ? { testName: "QA · imagem técnica, não um teste oficial" } : {}),
    });
    const put = await fetch(request.uploadUrl, { method: "PUT", headers: { "content-type": "image/png" }, body: png });
    assert.equal(put.status, 200);
    const file = await call(`/uploads/${request.id}/complete`, "POST");
    assert.equal(file.channel, channel);
    assert.equal((await call(`/uploads/${request.id}/complete`, "POST")).id, file.id, "Completion is idempotent");
    if (channel !== "mindset") {
      const message = await call(`/participants/${participantId}/messages`, "POST", {
        channel, body: "QA · anexo de verificação técnica", attachmentIds: [file.id], requestId: crypto.randomUUID(),
      });
      assert.equal(message.files[0].id, file.id);
    } else {
      const gallery = await call(`/participants/${participantId}/mindset`) as { id: string }[];
      assert.ok(gallery.some(f => f.id === file.id));
    }
    const download = await fetch(`${base}/files/${file.id}`, { headers });
    assert.equal(download.status, 200);
    assert.equal(download.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), png);
    // The PUT URL is still valid, but cannot change the sealed, published file.
    const altered = Buffer.from(png); altered[altered.length - 1] = 0;
    assert.equal((await fetch(request.uploadUrl, { method: "PUT", headers: { "content-type": "image/png" }, body: altered })).status, 200);
    const sealed = await fetch(`${base}/files/${file.id}`, { headers });
    assert.deepEqual(Buffer.from(await sealed.arrayBuffer()), png);
    const otherDemo = await fetch(`${base}/files/${file.id}`, { headers: { "x-lume-demo": "true" } });
    assert.equal(otherDemo.status, 404, "A different sandbox cannot download the file");
    process.stdout.write(`${channel}: direct upload, validation, publication, private read and immutable copy passed\n`);
  }
}
main().catch(error => { process.stderr.write(`${error instanceof Error ? error.message : "Storage check failed"}\n`); process.exitCode = 1; });
