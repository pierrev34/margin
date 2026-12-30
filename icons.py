import struct, sys, zlib
def png(path, n, tile):
    S = 4
    def inside(x, y, l, t, r, b, rad):
        if not (l <= x <= r and t <= y <= b): return False
        cx = min(max(x, l + rad), r - rad); cy = min(max(y, t + rad), b - rad)
        return (x - cx) ** 2 + (y - cy) ** 2 <= rad * rad or (l + rad <= x <= r - rad) or (t + rad <= y <= b - rad)
    def at(x, y):
        lines = [(.2, .24, .8, .33), (.2, .455, .8, .545), (.2, .67, .56, .76)]
        if tile:
            if inside(x, y, .14, .41, .86, .59, .05): c = (255, 201, 60, 255)
            elif inside(x, y, .04, .04, .96, .96, .2): c = (255, 255, 255, 255)
            else: return (0, 0, 0, 0)
            return (40, 40, 40, 255) if any(inside(x, y, *l, .04) for l in lines) else c
        if inside(x, y, .06, .39, .94, .61, .06): return (0, 0, 0, 0) if inside(x, y, .2, .465, .8, .535, .03) else (0, 0, 0, 255)
        return (0, 0, 0, 255) if any(inside(x, y, *l, .04) for l in (lines[0], lines[2])) else (0, 0, 0, 0)
    rows = b""
    for j in range(n):
        rows += b"\0"
        for i in range(n):
            px = [at((i + (a + .5) / S) / n, (j + (b + .5) / S) / n) for a in range(S) for b in range(S)]
            al = sum(p[3] for p in px)
            rows += bytes([*(sum(p[k] * p[3] for p in px) // al if al else 0 for k in range(3)), al // len(px)])
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    open(path, "wb").write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))
out = sys.argv[1]
for n, tile in ((32, False), (48, True), (128, True), (512, True)): png(f"{out}/icon-{n}.png", n, tile)
