// Native Messaging framing used by Chromium browsers (Chrome, Brave, Edge):
// every message is a 4-byte little-endian length followed by that many bytes of UTF-8 JSON.

export const MAX_INCOMING_BYTES = 8 * 1024 * 1024;

/**
 * Returns a function to feed stdin chunks into. It calls onMessage(obj) for every
 * complete message (or onMessage({ __invalid: reason }) for a bad one).
 */
export function createMessageReader(onMessage) {
  let buffer = Buffer.alloc(0);
  return function feed(chunk) {
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : Buffer.from(chunk);
    while (buffer.length >= 4) {
      const length = buffer.readUInt32LE(0);
      if (length > MAX_INCOMING_BYTES) {
        buffer = Buffer.alloc(0);
        onMessage({ __invalid: 'message_too_large' });
        return;
      }
      if (buffer.length < 4 + length) return;
      const body = buffer.subarray(4, 4 + length).toString('utf8');
      buffer = buffer.subarray(4 + length);
      let message;
      try {
        message = JSON.parse(body);
      } catch {
        message = { __invalid: 'bad_json' };
      }
      onMessage(message);
    }
  };
}

export function encodeMessage(obj) {
  const json = Buffer.from(JSON.stringify(obj), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(json.length, 0);
  return Buffer.concat([header, json]);
}
