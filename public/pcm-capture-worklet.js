/**
 * AudioWorkletProcessor for low-latency 16kHz mono PCM16 microphone capture.
 * Buffers incoming 128-sample Web Audio render quanta into fixed-size Int16
 * little-endian frames and transfers the underlying ArrayBuffer to the main
 * thread with zero-copy semantics for WebSocket streaming to /live.
 */
const MAX_SAMPLES_PER_PROCESS = 65536;

function readOwnProperty(obj, key) {
  if (!obj || typeof obj !== 'object') return undefined;
  try {
    return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
  } catch {
    return undefined;
  }
}

class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const processorOptions = readOwnProperty(options, 'processorOptions');
    const rawOption = readOwnProperty(processorOptions, 'bufferSize');
    const rawSize =
      typeof rawOption === 'number'
        ? rawOption
        : typeof rawOption === 'string' && rawOption.trim() !== ''
          ? Number(rawOption)
          : NaN;
    const requestedSize = Number.isFinite(rawSize) && rawSize > 0 ? Math.floor(rawSize) : 2048;
    this.bufferSize = Math.max(256, Math.min(16384, requestedSize));
    this.buffer = new Int16Array(this.bufferSize);
    this.offset = 0;
    this.stopped = false;

    if (this.port) {
      this.port.onmessage = (event) => {
        const data = readOwnProperty(event, 'data');
        const type = readOwnProperty(data, 'type');
        if (type === 'flush') {
          this.flush();
        } else if (type === 'stop') {
          this.flush();
          this.stopped = true;
          this.buffer = null;
        }
      };
    }
  }

  flush() {
    if (!this.buffer || !this.buffer.buffer || this.buffer.buffer.byteLength === 0) {
      this.offset = 0;
      if (!this.stopped) {
        this.buffer = new Int16Array(this.bufferSize);
      }
      return;
    }
    const safeOffset = Number.isFinite(this.offset) ? Math.floor(this.offset) : 0;
    const end = Math.max(0, Math.min(safeOffset, this.buffer.length));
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
    if (!input || typeof input !== 'object' || !input[0] || typeof input[0] !== 'object') {
      return true;
    }

    const channelData = input[0];
    const rawLen = channelData.length;
    if (typeof rawLen !== 'number' || !Number.isFinite(rawLen) || rawLen <= 0) {
      return true;
    }
    const frameLength = Math.min(Math.floor(rawLen), MAX_SAMPLES_PER_PROCESS);

    if (!this.buffer || !this.buffer.buffer || this.buffer.buffer.byteLength === 0) {
      this.buffer = new Int16Array(this.bufferSize);
      this.offset = 0;
    } else if (!Number.isInteger(this.offset) || this.offset < 0 || this.offset >= this.buffer.length) {
      this.offset = 0;
    }

    for (let i = 0; i < frameLength; i++) {
      const raw = channelData[i];
      const sample = typeof raw === 'number' && Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0;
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
        if (this.stopped) {
          return false;
        }
      }
    }

    return true;
  }
}

registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
