// ---------------------------------------------------------------------------
// ULID (monotonic, no external deps)
//
// 10 chars of millisecond time, then 16 of randomness. Within one millisecond the
// order comes from a counter in the TOP two bytes of the random part: it used to
// sit in the last byte, under nine random ones, so ids made
// in the same millisecond sorted randomly and an "after the id I last saw" read
// could step over a line. A clock stepped back keeps the order; past 65,536 ids in one
// millisecond the counter carries into the next.
// ---------------------------------------------------------------------------

const CHARS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function makeUlid(
  clock: () => number = Date.now,
  fill: (bytes: Uint8Array) => void = (b) => { crypto.getRandomValues(b); },
): () => string {
  let lastMs = 0;
  let seq = 0;
  return () => {
    // Never below the last millisecond used (a clock stepped back keeps the order), and a counter
    // that fills its 16 bits rolls into the next millisecond rather than wrapping.
    const now = Math.max(clock(), lastMs);
    if (now === lastMs) {
      seq++;
      if (seq > 0xffff) { lastMs += 1; seq = 0; }
    } else {
      lastMs = now;
      seq = 0;
    }

    let t = lastMs;
    let ts = "";
    for (let i = 9; i >= 0; i--) {
      ts = (CHARS[t % 32] ?? "0") + ts;
      t = Math.floor(t / 32);
    }

    const rand = new Uint8Array(10);
    fill(rand);
    rand[0] = (seq >> 8) & 0xff;
    rand[1] = seq & 0xff;
    let rs = "";
    let r = 0n;
    for (const b of rand) r = (r << 8n) | BigInt(b);
    for (let i = 15; i >= 0; i--) {
      rs = (CHARS[Number(r % 32n)] ?? "0") + rs;
      r /= 32n;
    }
    return ts + rs;
  };
}

export const ulid = makeUlid();
