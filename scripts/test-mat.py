"""Exercise MAT colour reconstruction in the worker environment, without downloading weights."""
import io
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image, ImageDraw
import torch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "desktop" / "mat"))
from mat_worker import infer


def panel(kind):
    width, height = 434, 296
    y, x = np.mgrid[:height, :width]
    rgb = np.stack([133 + x * .12 + y * .08, 222 - x * .09, 244 - y * .25], axis=-1)
    clean = Image.fromarray(np.rint(rgb).astype(np.uint8))
    draw = ImageDraw.Draw(clean)
    if kind in ("dots", "border"):
        for j in range(0, height, 60):
            for i in range(0, width, 58):
                draw.ellipse([i, j, i + 23, j + 23], fill=(225, 195, 244))
    if kind == "inking":
        for i in range(-300, 400, 32):
            draw.line([(i, 0), (i + 242, height)], fill=(59, 65, 84), width=3)
    mask = Image.new("L", clean.size)
    draw = ImageDraw.Draw(mask)
    for i in range(3):
        left = (3 if kind == "border" else 111) + i * 32
        draw.ellipse([left, 117, left + 15, 137], outline=255, width=4)
        draw.line([(left + 20, 109), (left + 20, 142)], fill=255, width=4)
    source = clean.copy()
    source.paste((36, 16, 62), (0, 0, width, height), mask)
    return clean, source, mask


class Probe(torch.nn.Module):
    z_dim, c_dim = 4, 0

    def __init__(self):
        super().__init__()
        self.dummy = torch.nn.Parameter(torch.zeros(1))
        self.calls = 0

    def forward(self, x, keep, z, label, **kwargs):
        self.calls += 1
        self.assert_input(x, keep)
        return x * keep + torch.rand_like(x) * (1 - keep)

    @staticmethod
    def assert_input(x, keep):
        assert x.shape == (1, 3, 512, 512)
        assert keep.shape == (1, 1, 512, 512) and keep.min() == 0


def restore(source, mask, model):
    return np.asarray(Image.open(io.BytesIO(infer(source, mask, model, torch, np))))


class WorkerTest(unittest.TestCase):
    def test_gradient_reconstructed_without_network(self):
        clean, source, mask = panel("gradient")
        probe = Probe()
        result = restore(source, mask, probe)
        self.assertEqual(probe.calls, 0)
        self.assertLessEqual(np.abs(result.astype(float) - np.asarray(clean)).max(), 1)

    def test_detail_falls_back_and_seed_is_scoped(self):
        for kind in ("dots", "border", "inking"):
            with self.subTest(kind=kind):
                _, source, mask = panel(kind)
                probe = Probe()
                rng = torch.get_rng_state()
                result = restore(source, mask, probe)
                self.assertGreater(probe.calls, 0)
                self.assertTrue(torch.equal(rng, torch.get_rng_state()))
                self.assertTrue(np.array_equal(result, restore(source, mask, probe)))
                keep = np.asarray(mask) == 0
                self.assertTrue(np.array_equal(result[keep], np.asarray(source)[keep]))

    def test_empty_mask(self):
        clean, _, _ = panel("gradient")
        self.assertTrue(np.array_equal(restore(clean, Image.new("L", clean.size), None), np.asarray(clean)))

    def test_offset_multitile_mask_and_inverted_polarity(self):
        source = Image.new("RGB", (1400, 670), (16, 56, 79))
        mask = Image.new("L", source.size, 127)
        # This selection crosses a tile boundary. A distant glyph needs a separate core.
        draw = ImageDraw.Draw(mask)
        draw.rectangle((671, 440, 1130, 450), fill=128)
        draw.rectangle((1196, 590, 1201, 596), fill=128)
        holes = np.asarray(mask) >= 128
        source.paste((0, 0, 0), (0, 0, *source.size), Image.fromarray(holes))
        original = np.array(source)
        outputs = []
        for inverted in (False, True):
            submitted = Image.fromarray(255 - np.asarray(mask)) if inverted else mask
            progress = []
            with patch.dict(os.environ, TYPER_MAT_INVERT_MASK="1" if inverted else "0"):
                png = infer(source, submitted, Probe(), torch, np,
                            on_progress=lambda i, n: progress.append((i, n)))
            result = np.asarray(Image.open(io.BytesIO(png)))
            self.assertEqual(progress, [(1, 3), (2, 3), (3, 3)])
            self.assertTrue(np.array_equal(result[~holes], original[~holes]))
            self.assertTrue(np.all(result[holes].any(axis=1)))
            outputs.append(result)
        self.assertTrue(np.array_equal(outputs[0], outputs[1]))
        self.assertTrue(np.array_equal(original, np.asarray(source)))


if __name__ == "__main__":
    unittest.main()
