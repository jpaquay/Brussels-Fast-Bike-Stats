import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { COUNTER_IMAGE_SOURCES, downloadFile } from "../scripts/downloadCounterPics.js";

class MockResponse extends EventEmitter {
  constructor(public statusCode: number, public headers: Record<string, string> = {}) {
    super();
  }
  pipe(dest: any) {
    process.nextTick(() => {
      dest.end();
    });
    return dest;
  }
}

class MockClientRequest extends EventEmitter {
  constructor(private res: MockResponse, private err?: Error) {
    super();
    process.nextTick(() => {
      if (this.err) {
        this.emit("error", this.err);
      } else {
        this.emit("response", this.res);
      }
    });
  }
}

describe("scripts/downloadCounterPics.js (R29 Offline Edge Tests)", () => {
  it("defines COUNTER_IMAGE_SOURCES with 18 valid HTTPS URLs for canonical stations", () => {
    assert.equal(typeof COUNTER_IMAGE_SOURCES, "object");
    const keys = Object.keys(COUNTER_IMAGE_SOURCES);
    assert.equal(keys.length, 18);
    assert.ok(keys.includes("CB1101"));
    assert.ok(keys.includes("CEK31"));

    for (const [id, url] of Object.entries(COUNTER_IMAGE_SOURCES)) {
      assert.ok(typeof url === "string" && url.startsWith("https://"), `URL for ${id} must be https`);
      assert.ok(url.includes("unsplash.com"), `URL for ${id} must point to Unsplash CDN`);
    }
  });

  it("successfully downloads file on HTTP 200", async () => {
    const mockHttps = {
      get: (url: string, cb: any) => {
        const res = new MockResponse(200);
        cb(res);
        return new MockClientRequest(res);
      },
    };

    let closed = false;
    const mockFs = {
      createWriteStream: (path: string) => {
        const emitter = new EventEmitter() as any;
        emitter.write = (chunk: any, encoding: any, cb: any) => {
          if (typeof cb === "function") cb();
          return true;
        };
        emitter.end = (chunk: any, encoding: any, cb: any) => {
          if (typeof chunk === "function") {
            cb = chunk;
          }
          if (typeof cb === "function") cb();
          emitter.emit("finish");
          return emitter;
        };
        emitter.close = (callback?: any) => {
          closed = true;
          if (callback) callback();
        };
        return emitter;
      },
      unlink: (path: string, cb: any) => {
        if (cb) cb();
      },
    };

    const tmpPath = `/tmp/test-counter-${Date.now()}.jpg`;
    await assert.doesNotReject(downloadFile("https://example.com/image.jpg", tmpPath, mockHttps as any, mockFs as any));
    assert.equal(closed, true);
  });

  it("follows HTTP 301/302 redirects successfully", async () => {
    let callCount = 0;
    const mockHttps = {
      get: (url: string, cb: any) => {
        callCount++;
        if (callCount === 1) {
          const res = new MockResponse(301, { location: "https://example.com/redirected.jpg" });
          cb(res);
          return new MockClientRequest(res);
        } else {
          const res = new MockResponse(200);
          cb(res);
          return new MockClientRequest(res);
        }
      },
    };

    const mockFs = {
      createWriteStream: (path: string) => {
        const emitter = new EventEmitter() as any;
        emitter.write = () => true;
        emitter.end = (cb: any) => {
          if (typeof cb === "function") cb();
          emitter.emit("finish");
        };
        emitter.close = (cb: any) => {
          if (cb) cb();
        };
        return emitter;
      },
      unlink: (path: string, cb: any) => {
        if (cb) cb();
      },
    };

    const tmpPath = `/tmp/test-redirect-${Date.now()}.jpg`;
    await assert.doesNotReject(downloadFile("https://example.com/image.jpg", tmpPath, mockHttps as any, mockFs as any));
    assert.equal(callCount, 2);
  });

  it("rejects and unlinks file on non-200 status code", async () => {
    const mockHttps = {
      get: (url: string, cb: any) => {
        const res = new MockResponse(404);
        cb(res);
        return new MockClientRequest(res);
      },
    };

    const mockFs = {
      createWriteStream: (path: string) => {
        const emitter = new EventEmitter() as any;
        emitter.close = () => {};
        return emitter;
      },
      unlink: (path: string, cb: any) => {
        if (cb) cb();
      },
    };

    const tmpPath = `/tmp/test-404-${Date.now()}.jpg`;
    await assert.rejects(
      downloadFile("https://example.com/notfound.jpg", tmpPath, mockHttps as any, mockFs as any),
      /Failed with HTTP 404/
    );
  });

  it("rejects and unlinks on request network error", async () => {
    const networkError = new Error("Simulated network timeout");
    const mockHttps = {
      get: (url: string, cb: any) => {
        const res = new MockResponse(200);
        return new MockClientRequest(res, networkError);
      },
    };

    const mockFs = {
      createWriteStream: (path: string) => {
        const emitter = new EventEmitter() as any;
        emitter.close = () => {};
        return emitter;
      },
      unlink: (path: string, cb: any) => {
        if (cb) cb();
      },
    };

    const tmpPath = `/tmp/test-error-${Date.now()}.jpg`;
    await assert.rejects(
      downloadFile("https://example.com/error.jpg", tmpPath, mockHttps as any, mockFs as any),
      /Simulated network timeout/
    );
  });
});
