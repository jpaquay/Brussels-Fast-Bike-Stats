/**
 * AudioWorkletProcessor for low-latency 16kHz mono PCM16 microphone capture.
 * Buffers incoming 128-sample Web Audio render quanta into fixed-size Int16
 * little-endian frames and transfers the underlying ArrayBuffer to the main
 * thread with zero-copy semantics for WebSocket streaming to /live.
 */
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const requestedSize = Number(options?.processorOptions?.bufferSize) || 2048;
    this.bufferSize = Math.max(256, Math.min(16384, Math.floor(requestedSize)));
    this.buffer = new Int16Array(this.bufferSize);
    this.offset = 0;

    this.port.onmessage = (event) => {
      if (event.data && event.data.type === 'flush' && this.offset > 0) {
        const slice = this.buffer.slice(0, this.offset);
        this.port.postMessage(slice.buffer, [slice.buffer]);
        this.offset = 0;
      }
    };
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) {
      return true;
    }

    const channelData = input[0];
    for (let i = 0; i < channelData.length; i++) {
      const sample = Math.max(-1, Math.min(1, channelData[i]));
      this.buffer[this.offset++] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;

      if (this.offset >= this.bufferSize) {
        const chunk = this.buffer;
        this.port.postMessage(chunk.buffer, [chunk.buffer]);
        this.buffer = new Int16Array(this.bufferSize);
        this.offset = 0;
      }
    }

    return true;
  }
}

registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
