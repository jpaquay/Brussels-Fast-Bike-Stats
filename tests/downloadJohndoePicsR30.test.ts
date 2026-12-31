import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { COUNTERS, downloadWebp } from '../scripts/downloadJohndoePics.js';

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
        this.emit('error', this.err);
      } else {
        this.emit('response', this.res);
      }
    });
  }
}

describe('scripts/downloadJohndoePics.js (R30 Offline Edge Tests)', () => {
  it('defines COUNTERS with 18 canonical stations', () => {
    assert.equal(Array.isArray(COUNTERS), true);
    assert.equal(COUNTERS.length, 18);
    assert.ok(COUNTERS.includes('CB1101'));
    assert.ok(COUNTERS.includes('CB1142'));
    assert.ok(COUNTERS.includes('CEK31'));
  });

  it('successfully downloads WebP file on HTTP 200', async () => {
    const mockHttps = {
      get: (url: string, options: any, cb: any) => {
        if (typeof options === 'function') {
          cb = options;
        }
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
          if (typeof cb === 'function') cb();
          return true;
        };
        emitter.end = (chunk: any, encoding: any, cb: any) => {
          if (typeof chunk === 'function') {
            cb = chunk;
          }
          if (typeof cb === 'function') cb();
          emitter.emit('finish');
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

    const tmpDir = '/tmp';
    await assert.doesNotReject(downloadWebp('CB1101', mockHttps as any, mockFs as any, tmpDir));
    assert.equal(closed, true);
  });

  it('follows HTTP 301/302 redirects successfully', async () => {
    let callCount = 0;
    const mockHttps = {
      get: (url: string, options: any, cb: any) => {
        if (typeof options === 'function') {
          cb = options;
        }
        callCount++;
        if (callCount === 1) {
          const res = new MockResponse(301, { location: 'https://johndoe.be/lab/bbc/images/CB1142.webp' });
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
          if (typeof cb === 'function') cb();
          emitter.emit('finish');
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

    const tmpDir = '/tmp';
    await assert.doesNotReject(downloadWebp('CB1142', mockHttps as any, mockFs as any, tmpDir));
    assert.equal(callCount, 2);
  });

  it('rejects and unlinks file on non-200 status code', async () => {
    const mockHttps = {
      get: (url: string, options: any, cb: any) => {
        if (typeof options === 'function') {
          cb = options;
        }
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

    const tmpDir = '/tmp';
    await assert.rejects(
      downloadWebp('CB1143', mockHttps as any, mockFs as any, tmpDir),
      /Failed with HTTP 404/
    );
  });

  it('rejects and unlinks on request network error', async () => {
    const networkError = new Error('Simulated network failure');
    const mockHttps = {
      get: (url: string, options: any, cb: any) => {
        if (typeof options === 'function') {
          cb = options;
        }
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

    const tmpDir = '/tmp';
    await assert.rejects(
      downloadWebp('CB2105', mockHttps as any, mockFs as any, tmpDir),
      /Simulated network failure/
    );
  });
});
