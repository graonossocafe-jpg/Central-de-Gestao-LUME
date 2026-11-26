import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const storageRequire = createRequire(require.resolve("@google-cloud/storage"));

type UuidApi = {
  v4(): string;
  validate(value: string): boolean;
  v3(value: string, namespace: string, buffer: Uint8Array, offset: number): Uint8Array;
  v5(value: string, namespace: string, buffer: Uint8Array, offset: number): Uint8Array;
  v6(options: object, buffer: Uint8Array, offset: number): Uint8Array;
};

// Resolve through the consumers, not a new direct uuid dependency: this checks
// the actual versions used by the existing Google clients at runtime.
for (const consumer of ["gaxios", "teeny-request"]) {
  const consumerRequire = createRequire(storageRequire.resolve(consumer));
  const uuid = consumerRequire("uuid") as UuidApi;

  test(`${consumer} loads the patched uuid through CommonJS and still generates v4 IDs`, () => {
    assert.equal(consumerRequire("uuid/package.json").version, "11.1.1");
    const first = uuid.v4();
    assert.equal(uuid.validate(first), true);
    assert.equal(first[14], "4");
    assert.notEqual(uuid.v4(), first);
  });

  test(`${consumer} uuid rejects out-of-bounds v3/v5/v6 buffers without partial writes`, () => {
    const namespace = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";
    for (const write of [
      (buffer: Uint8Array, offset: number) => uuid.v3("test", namespace, buffer, offset),
      (buffer: Uint8Array, offset: number) => uuid.v5("test", namespace, buffer, offset),
      (buffer: Uint8Array, offset: number) => uuid.v6({}, buffer, offset),
    ]) {
      for (const [size, offset] of [[8, 4], [16, -1], [16, 1]]) {
        const buffer = new Uint8Array(size).fill(0xaa);
        const before = buffer.slice();
        assert.throws(() => write(buffer, offset), RangeError);
        assert.deepEqual(buffer, before);
      }
      const valid = new Uint8Array(16);
      assert.equal(write(valid, 0), valid);
      assert.ok(valid.some((byte) => byte !== 0));
    }
  });
}
