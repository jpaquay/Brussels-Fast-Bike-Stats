/**
 * AudioWorkletProcessor for low-latency 16kHz mono PCM16 microphone capture.
 * Buffers incoming 128-sample Web Audio render quanta into fixed-size Int16
 * little-endian frames and transfers the underlying ArrayBuffer to the main
 * thread with zero-copy semantics for WebSocket streaming to /live.
 */
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const rawSize = Number(options?.processorOptions?.bufferSize);
    const requestedSize = Number.isFinite(rawSize) && rawSize > 0 ? Math.floor(rawSize) : 2048;
    this.bufferSize = Math.max(256, Math.min(16384, requestedSize));
    this.buffer = new Int16Array(this.bufferSize);
    this.offset = 0;
    this.stopped = false;

    if (this.port) {
      this.port.onmessage = (event) => {
        const type = event && event.data ? event.data.type : null;
        if (type === 'flush') {
          this.flush();
        } else if (type === 'stop') {
          this.flush();
          this.stopped = true;
        }
      };
    }
  }

  flush() {
    if (!this.buffer || this.buffer.buffer.byteLength === 0) {
      this.buffer = new Int16Array(this.bufferSize);
      this.offset = 0;
      return;
    }
    const end = Math.max(0, Math.min(this.offset, this.buffer.length));
    this.offset = 0;
    if (end === 0) {
      return;
    }
    const slice = this.buffer.slice(0, end);
    try {
      this.port?.postMessage(slice.buffer, [slice.buffer]);
    } catch {
      // Ignore postMessage failures during teardown
    }
  }

  process(inputs) {
    if (this.stopped) {
      return false;
    }

    const input = inputs && inputs[0];
    if (!input || !input[0]) {
      return true;
    }

    const channelData = input[0];
    if (typeof channelData.length !== 'number' || channelData.length === 0) {
      return true;
    }

    if (!this.buffer || this.buffer.buffer.byteLength === 0) {
      this.buffer = new Int16Array(this.bufferSize);
      this.offset = 0;
    }

    for (let i = 0; i < channelData.length; i++) {
      const raw = channelData[i];
      const sample = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0;
      this.buffer[this.offset++] = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);

      if (this.offset >= this.bufferSize) {
        const chunk = this.buffer;
        this.buffer = new Int16Array(this.bufferSize);
        this.offset = 0;
        try {
          this.port?.postMessage(chunk.buffer, [chunk.buffer]);
        } catch {
          // Keep buffer state consistent even if the port is closed or throws
        }
      }
    }

    return true;
  }
}

registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
