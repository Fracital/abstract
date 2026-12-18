import subprocess
import concurrent.futures
import random
import time

# --- Config ---
PREFIX = "2001:678:ed0:1225"
TEXT = "DISCORD.GG/WASM"

WIDTH = 1920
HEIGHT = 1080
SCALE = 30             # 1770px wide x 150px tall centered on 1920x1080

BG_COLOR = "000000"    # Black background
TEXT_COLOR = "5865f2"  # Discord Blurple
WORKERS = 40           # Concurrent ping6 processes
TARGET_PPS = 95        # Stay just under the ~100 px/s per /64 limit

FONT = {
    "D": ["110", "101", "101", "101", "110"],
    "I": ["111", "010", "010", "010", "111"],
    "S": ["111", "100", "111", "001", "111"],
    "C": ["111", "100", "100", "100", "111"],
    "O": ["111", "101", "101", "101", "111"],
    "R": ["110", "101", "110", "101", "101"],
    "G": ["111", "100", "101", "101", "111"],
    "W": ["101", "101", "101", "111", "101"],
    "A": ["010", "101", "111", "101", "101"],
    "M": ["101", "111", "101", "101", "101"],
    ".": ["000", "000", "000", "000", "010"],
    "/": ["001", "001", "010", "100", "100"],
}

def ping_pixel(args):
    x, y, color = args
    rg = color[:4]
    b0 = color[4:6] + "00"
    addr = f"{PREFIX}:{x}:{y}:{rg}:{b0}"
    subprocess.run(
        ["ping6", "-c", "1", "-W", "50", addr],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

def get_text_pixels():
    char_w = 4  # 3px glyph + 1px gap
    text_w = (len(TEXT) * char_w - 1) * SCALE
    text_h = 5 * SCALE
    start_x = (WIDTH - text_w) // 2
    start_y = (HEIGHT - text_h) // 2

    text_set = set()
    cursor_x = start_x
    for char in TEXT:
        glyph = FONT.get(char, ["000"] * 5)
        for r_idx, row in enumerate(glyph):
            for c_idx, bit in enumerate(row):
                if bit == "1":
                    for sy in range(SCALE):
                        for sx in range(SCALE):
                            px = cursor_x + c_idx * SCALE + sx
                            py = start_y + r_idx * SCALE + sy
                            if 0 <= px < WIDTH and 0 <= py < HEIGHT:
                                text_set.add((px, py))
        cursor_x += char_w * SCALE
    return text_set

def send_batch(executor, pixels, label):
    total = len(pixels)
    print(f"[{label}] Sending {total:,} pixels (~{total / TARGET_PPS / 60:.1f} min at {TARGET_PPS} px/s)...")
    interval = 1.0 / TARGET_PPS
    next_send = time.monotonic()
    sent = 0

    for px in pixels:
        now = time.monotonic()
        if next_send > now:
            time.sleep(next_send - now)
        executor.submit(ping_pixel, px)
        next_send += interval
        sent += 1
        if sent % 1000 == 0:
            print(f"  {sent:,}/{total:,} sent...")

if __name__ == "__main__":
    text_set = get_text_pixels()
    text_pixels = [(x, y, TEXT_COLOR) for (x, y) in text_set]
    random.shuffle(text_pixels)

    print("Preparing background pixel list (1920x1080)...")
    bg_pixels = [
        (x, y, BG_COLOR)
        for y in range(HEIGHT)
        for x in range(WIDTH)
        if (x, y) not in text_set
    ]
    random.shuffle(bg_pixels)

    with concurrent.futures.ThreadPoolExecutor(max_workers=WORKERS) as executor:
        try:
            send_batch(executor, text_pixels, "TEXT")
            send_batch(executor, bg_pixels, "BACKGROUND")
        except KeyboardInterrupt:
            print("\nStopped early.")
            executor.shutdown(wait=False, cancel_futures=True)
