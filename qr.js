// QRコード生成（JIS X 0510 / ISO 18004 準拠の最小実装）
// バイトモード・誤り訂正レベル L・型番 1〜15（UTF-8 で最大 520 バイト程度）
window.QR = (() => {
  // 型番ごとの [1ブロックの誤り訂正語数, [各ブロックのデータ語数...]]（レベル L）
  const BLOCKS_L = [null,
    [7, [19]], [10, [34]], [15, [55]], [20, [80]], [26, [108]],
    [18, [68, 68]], [20, [78, 78]], [24, [97, 97]], [30, [116, 116]], [18, [68, 68, 69, 69]],
    [20, [81, 81, 81, 81]], [24, [92, 92, 93, 93]], [26, [107, 107, 107, 107]], [30, [115, 115, 115, 116]], [22, [87, 87, 87, 87, 87, 88]]];
  const MAX_VER = BLOCKS_L.length - 1;

  // ---- GF(256) と Reed-Solomon
  function gfMul(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; }
    return z & 0xff;
  }
  function rsDivisor(degree) {
    const r = new Array(degree).fill(0); r[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < r.length; j++) { r[j] = gfMul(r[j], root); if (j + 1 < r.length) r[j] ^= r[j + 1]; }
      root = gfMul(root, 0x02);
    }
    return r;
  }
  function rsRemainder(data, divisor) {
    const r = divisor.map(() => 0);
    for (const b of data) {
      const f = b ^ r.shift(); r.push(0);
      divisor.forEach((c, i) => (r[i] ^= gfMul(c, f)));
    }
    return r;
  }

  const rawModules = (v) => {
    let r = (16 * v + 128) * v + 64;
    if (v >= 2) { const n = Math.floor(v / 7) + 2; r -= (25 * n - 10) * n - 55; if (v >= 7) r -= 36; }
    return r;
  };
  const alignPos = (v) => {
    if (v === 1) return [];
    const n = Math.floor(v / 7) + 2, size = v * 4 + 17;
    const step = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2;
    const res = [6];
    for (let p = size - 7; res.length < n; p -= step) res.splice(1, 0, p);
    return res;
  };
  const dataCap = (v) => BLOCKS_L[v][1].reduce((a, b) => a + b, 0);

  // ---- 符号化
  function encode(text) {
    const bytes = [...new TextEncoder().encode(text)];
    let ver = 1;
    for (; ver <= MAX_VER; ver++) {
      const ccBits = ver < 10 ? 8 : 16;
      if (4 + ccBits + bytes.length * 8 <= dataCap(ver) * 8) break;
    }
    if (ver > MAX_VER) throw new Error("QRコードに入りきりません");
    const [ecLen, blocks] = BLOCKS_L[ver];
    if (dataCap(ver) + ecLen * blocks.length !== Math.floor(rawModules(ver) / 8)) throw new Error("表の不整合");

    // ビット列
    const bits = [];
    const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    put(0b0100, 4); put(bytes.length, ver < 10 ? 8 : 16);
    bytes.forEach((b) => put(b, 8));
    const capBits = dataCap(ver) * 8;
    put(0, Math.min(4, capBits - bits.length));
    put(0, (8 - (bits.length % 8)) % 8);
    for (let pad = 0xec; bits.length < capBits; pad ^= 0xec ^ 0x11) put(pad, 8);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));

    // ブロック分割・誤り訂正・インターリーブ
    const div = rsDivisor(ecLen), dBlocks = [], eBlocks = [];
    let k = 0;
    for (const n of blocks) { const d = data.slice(k, k + n); k += n; dBlocks.push(d); eBlocks.push(rsRemainder(d, div)); }
    const cw = [];
    for (let i = 0; i < Math.max(...blocks); i++) dBlocks.forEach((d) => i < d.length && cw.push(d[i]));
    for (let i = 0; i < ecLen; i++) eBlocks.forEach((e) => cw.push(e[i]));

    // 機能パターン
    const size = ver * 4 + 17;
    const mod = Array.from({ length: size }, () => new Array(size).fill(false));
    const fn = Array.from({ length: size }, () => new Array(size).fill(false));
    const set = (x, y, dark) => { mod[y][x] = dark; fn[y][x] = true; };
    for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    const finder = (cx, cy) => {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        set(x, y, d !== 2 && d !== 4);
      }
    };
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    const ap = alignPos(ver);
    ap.forEach((ay, i) => ap.forEach((ax, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === ap.length - 1) || (i === ap.length - 1 && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
    const drawFormat = (mask) => {
      const d = (1 << 3) | mask; // レベル L = 01
      let r = d; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
      const b = ((d << 10) | r) ^ 0x5412, bit = (i) => ((b >>> i) & 1) === 1;
      for (let i = 0; i <= 5; i++) set(8, i, bit(i));
      set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
      for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
      for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
      for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
      set(8, size - 8, true);
      return b;
    };
    drawFormat(0);
    if (ver >= 7) {
      let r = ver; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
      const b = (ver << 12) | r;
      for (let i = 0; i < 18; i++) { const dk = ((b >>> i) & 1) === 1, a = size - 11 + (i % 3), c = Math.floor(i / 3); set(a, c, dk); set(c, a, dk); }
    }

    // データ配置（右下から2列ずつジグザグ）
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) {
        const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - v : v;
        if (!fn[y][x] && i < cw.length * 8) { mod[y][x] = ((cw[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++; }
      }
    }

    // マスク：8種類を試して減点の一番少ないものを使う
    const MASKS = [
      (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
      (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0];
    const applyMask = (m) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[m](x, y)) mod[y][x] = !mod[y][x]; };
    let best = 0, bestScore = Infinity;
    for (let m = 0; m < 8; m++) {
      applyMask(m); drawFormat(m);
      const s = penalty(mod, size);
      if (s < bestScore) { bestScore = s; best = m; }
      applyMask(m);
    }
    applyMask(best);
    const formatBits = drawFormat(best);
    return { version: ver, size, modules: mod, mask: best, formatBits, codewords: cw, fn, masks: MASKS, blocks: { dBlocks, eBlocks, ecLen } };
  }

  function penalty(m, n) {
    let s = 0;
    const line = (get) => {
      for (let a = 0; a < n; a++) {
        let run = 1;
        const row = [];
        for (let b = 0; b < n; b++) row.push(get(a, b));
        for (let b = 1; b <= n; b++) {
          if (b < n && row[b] === row[b - 1]) run++;
          else { if (run >= 5) s += 3 + run - 5; run = 1; }
        }
        const str = row.map((x) => (x ? "1" : "0")).join("");
        for (const pat of ["10111010000", "00001011101"]) { let p = -1; while ((p = str.indexOf(pat, p + 1)) !== -1) s += 40; }
      }
    };
    line((a, b) => m[a][b]); line((a, b) => m[b][a]);
    let dark = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (m[y][x]) dark++;
      if (x < n - 1 && y < n - 1 && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) s += 3;
    }
    s += Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
    return s;
  }

  function draw(canvas, text) {
    const q = encode(text);
    const quiet = 4, cells = q.size + quiet * 2;
    const scale = Math.max(4, Math.ceil(480 / cells));
    canvas.width = canvas.height = cells * scale;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#000";
    for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.modules[y][x]) ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
    return q;
  }

  return { encode, draw, _test: { gfMul, rsDivisor, rsRemainder, rawModules, alignPos } };
})();
