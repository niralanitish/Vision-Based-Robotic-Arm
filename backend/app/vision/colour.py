def estimate(frame, box, config):
    import cv2
    import numpy as np

    x1, y1, x2, y2 = map(int, box)
    dx, dy = (x2-x1)//5, (y2-y1)//5
    region = frame[y1+dy:y2-dy, x1+dx:x2-dx]
    if region.size // 3 < config.min_colour_pixels:
        return "unknown"
    hsv = cv2.cvtColor(region, cv2.COLOR_BGR2HSV)
    hue, sat, value = np.moveaxis(hsv, -1, 0)
    black = value <= config.dark_max
    vivid = (sat >= config.saturation_min) & ~black
    masks = {
        "black": black,
        "white": (~vivid & ~black) & (value >= config.light_min),
        "red": vivid & ((hue < 8) | (hue >= 170)),
        "brown": vivid & (hue >= 8) & (hue < 24) & (value < 145),
        "orange": vivid & (hue >= 8) & (hue < 20) & (value >= 145),
        "yellow": vivid & (hue >= 20) & (hue < 36) & ((hue >= 24) | (value >= 145)),
        "green": vivid & (hue >= 36) & (hue < 86),
        "blue": vivid & (hue >= 86) & (hue < 135),
    }
    counts = {name: int(mask.sum()) for name, mask in masks.items()}
    winner = max(counts, key=counts.get)
    if counts[winner] < config.min_colour_pixels:
        return "unknown"
    return winner if counts[winner] / hue.size >= config.colour_share else "mixed"
