"""Standalone official MAT 512x512 inference worker for TypeR Studio.

JSON-lines on stdin/stdout; white mask pixels are removed, black pixels stay.
Uses only the original MAT repo plus PyTorch/Pillow/numpy, NOT IOPaint.
Only load trusted .pkl model files (Python pickle can run arbitrary code).
"""
import argparse
import base64
from contextlib import nullcontext
import io
import json
import os
import sys
import traceback


def emit(value):
    sys.stdout.write(json.dumps(value, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def read_image(payload, mode):
    from PIL import Image
    return Image.open(io.BytesIO(base64.b64decode(payload))).convert(mode)


def model_loader(repo, weights):
    import numpy as np
    import torch
    # Avoid JIT compilation of CUDA extensions on end-user machines without
    # nvcc / Visual Studio Build Tools. Both ops have a pure PyTorch fallback.
    if os.environ.get("TYPER_MAT_FAST_OPS") != "1":
        import importlib
        for name in ("torch_utils.ops.bias_act", "torch_utils.ops.upfirdn2d"):
            op = importlib.import_module(name)
            op._init = lambda: False
    import dnnlib
    import legacy
    from networks.mat import Generator

    requested = os.environ.get("TYPER_MAT_DEVICE", "auto").strip().lower()
    if requested not in ("auto", "cpu", "cuda"):
        raise ValueError(f"Unknown MAT device mode: {requested}")
    if requested == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("CUDA selected, but no supported NVIDIA GPU/driver was detected")
    device = torch.device("cuda" if requested != "cpu" and torch.cuda.is_available() else "cpu")
    print(f"MAT inference device: {device}", file=sys.stderr)
    with (nullcontext(weights) if hasattr(weights, "read") else dnnlib.util.open_url(weights)) as file:
        # Copy directly from the checkpoint to the runtime model. Moving both
        # generators to CUDA briefly costs an extra full set of weights.
        saved = legacy.load_network_pkl(file)["G_ema"].eval().requires_grad_(False)
    model = Generator(z_dim=512, c_dim=0, w_dim=512, img_resolution=512, img_channels=3).to(device).eval().requires_grad_(False)
    def named_params_and_buffers(module):
        return list(module.named_parameters()) + list(module.named_buffers())
    tensors = {name: tensor for name, tensor in named_params_and_buffers(saved)}
    with torch.no_grad():
        for name, tensor in named_params_and_buffers(model):
            if name not in tensors:
                raise RuntimeError(f"Checkpoint does not contain expected MAT parameter: {name}")
            tensor.copy_(tensors[name].detach()).requires_grad_(tensor.requires_grad)
    del saved
    return model, torch, np


GROUP_RADIUS = 30


def tiles_for_mask(remove, np):
    """Group neighboring glyphs, then split oversized selections into bounded cores.

    Each generator call sees local artwork at its native 512-pixel input size.
    The input includes a GROUP_RADIUS margin, clipped only at page edges.
    """
    import cv2

    # Dilation groups letters into words/sound-effects without merging distant panels.
    diameter = 2 * GROUP_RADIUS + 1
    dilated = cv2.dilate(remove.view(np.uint8),
                         cv2.getStructuringElement(cv2.MORPH_RECT, (diameter, diameter)))
    count, labels, stats, _ = cv2.connectedComponentsWithStats(dilated, 8)
    cores = []
    core_size = 384
    for component in range(1, count):
        x, y, w, h, area = (int(v) for v in stats[component])
        # Split components with large bounding boxes. All cores are disjoint,
        # so the original image dimensions and panel placements remain intact.
        for cy in range(y, y + h, core_size):
            for cx in range(x, x + w, core_size):
                x0, y0 = cx, cy
                x1, y1 = min(x + w, cx + core_size), min(y + h, cy + core_size)
                scoped = remove[y0:y1, x0:x1] & (labels[y0:y1, x0:x1] == component)
                if scoped.any():
                    cores.append((x0, y0, x1, y1, component))
    if len(cores) > 512:
        raise ValueError('Too many masked regions (more than 512 local MAT tiles). Split the selection into smaller batches.')
    return cores, labels


def planar_fill(image, hole, np):
    """Fit small cel fills and linear RGB gradients to their visible background."""
    from PIL import Image
    height, width = hole.shape
    # Require visible context on all four sides. Splits of a larger hole,
    # selections at the page edge and ambiguous surroundings go through MAT.
    if max(width, height) > 256 or min(width, height) < 9:
        return None
    if any(edge.any() for edge in (hole[:4], hole[-4:], hole[:, :4], hole[:, -4:])):
        return None
    y, x = np.nonzero(~hole)
    if len(x) < hole.size // 2:
        return None
    pixels = np.asarray(image)
    visible = pixels[y, x]
    if np.all(visible == visible[0]):
        return Image.new("RGB", image.size, tuple(map(int, visible[0])))
    # Fit on a bounded sample, then check *every* known pixel so a thin ink
    # line, a dot pattern or two different cel colours rejects the shortcut.
    stride = max(1, len(x) // 2048)
    sample = np.column_stack((x[::stride], y[::stride], np.ones_like(x[::stride])))
    plane, _, rank, _ = np.linalg.lstsq(sample, visible[::stride], rcond=None)
    if rank < 3 or np.max(np.abs(sample @ plane - visible[::stride])) > 1.5:
        return None
    for channel in range(3):
        predicted = x * plane[0, channel] + y * plane[1, channel] + plane[2, channel]
        if np.max(np.abs(predicted - visible[:, channel])) > 1.5:
            return None
    out = pixels.copy()
    y, x = np.nonzero(hole)
    out[y, x] = np.clip(np.rint(x[:, None] * plane[0] + y[:, None] * plane[1] + plane[2]), 0, 255)
    return Image.fromarray(out)


def context_start(start, end, page_size, side):
    if page_size < side:
        return (page_size - side) // 2
    return min(max(0, (start + end - side) // 2), page_size - side)


def infer(image, mask, model, torch, np, on_progress=None):
    import cv2
    from PIL import Image

    if image.mode != "RGB":
        image = image.convert("RGB")
    if mask.mode != "L":
        mask = mask.convert("L")
    if mask.size != image.size:
        raise ValueError(f"Mask size {mask.size} != image size {image.size}")
    lookup = [0] * 128 + [255] * 128
    if os.environ.get("TYPER_MAT_INVERT_MASK") == "1":
        lookup.reverse()
    remaining = mask.point(lookup, "1")
    bounds = remaining.getbbox()
    if bounds is None:
        buf = io.BytesIO()
        image.save(buf, format="PNG")
        return buf.getvalue()

    width, height = image.size
    # Connected-component labels cost four bytes per pixel. Keep them local
    # while retaining the original component extents and tile boundaries.
    ox, oy = max(0, bounds[0] - GROUP_RADIUS), max(0, bounds[1] - GROUP_RADIUS)
    right = min(width, bounds[2] + GROUP_RADIUS)
    bottom = min(height, bounds[3] + GROUP_RADIUS)
    remove = np.asarray(remaining.crop((ox, oy, right, bottom)), dtype=bool)
    cores, labels = tiles_for_mask(remove, np)
    resample = getattr(Image, 'Resampling', Image)
    out = image.copy()
    for index, (cx, cy, end_x, end_y, component) in enumerate(cores, 1):
        x0, y0, x1, y1 = cx + ox, cy + oy, end_x + ox, end_y + oy
        region = (x0, y0, x1, y1)
        region_holes = remove[cy:end_y, cx:end_x]
        core = region_holes & (labels[cy:end_y, cx:end_x] == component)
        core_mask = Image.fromarray(core.astype(np.uint8) * 255)
        fill = planar_fill(image.crop(region), region_holes, np)
        if fill is not None:
            out.paste(fill, region, core_mask)
            remaining.paste(0, region, core_mask)
            if on_progress:
                on_progress(index, len(cores))
            continue

        # Give small lettering more of the 512px model input. Shift the
        # window onto real artwork first and replicate edges on narrow pages.
        core_span = max(x1 - x0, y1 - y0)
        side = max(256, int(round(core_span * 1.7)))
        left = context_start(x0, x1, width, side)
        top = context_start(y0, y1, height, side)
        ix0, iy0 = max(0, left), max(0, top)
        ix1, iy1 = min(width, left + side), min(height, top + side)
        context = out.crop((ix0, iy0, ix1, iy1))
        source_mask = remaining.crop((ix0, iy0, ix1, iy1)).convert("L")
        if context.size != (side, side):
            pad = ((iy0 - top, top + side - iy1), (ix0 - left, left + side - ix1))
            context = Image.fromarray(np.pad(np.asarray(context), (*pad, (0, 0)), mode="edge"))
            source_mask = Image.fromarray(np.pad(np.asarray(source_mask), pad, mode="edge"))
        small_image = context.resize((512, 512), resample.BILINEAR)
        # Preserve even a one-pixel ink stroke when downsampling. One extra
        # model pixel shields the boundary from interpolation with the ink.
        small_mask = source_mask.resize((512, 512), resample.BOX if side > 512 else resample.NEAREST)
        # OpenCV's default dilation kernel is the same 3x3 square as a max filter.
        grown = cv2.dilate(np.asarray(small_mask), None)
        device = next(model.parameters()).device
        rgb = torch.from_numpy(np.array(small_image)).to(device)
        x = rgb.permute(2, 0, 1).contiguous().float().div_(127.5).sub_(1)[None]
        keep = torch.from_numpy(grown).to(device).eq(0).float()[None, None]
        label = torch.zeros((1, model.c_dim), device=device)
        # MAT also uses dropout internally at evaluation time. Seed that as
        # well as the style vector, without changing the caller's RNG state.
        cuda = device.type == "cuda"
        with torch.inference_mode(), torch.random.fork_rng(devices=[device] if cuda else []):
            torch.default_generator.manual_seed(240)
            if cuda:
                torch.cuda.default_generators[device.index].manual_seed(240)
            z = torch.randn((1, model.z_dim), device=device)
            generated = model(x, keep, z, label, truncation_psi=0.5, noise_mode='const')
            generated = ((generated[0].permute(1,2,0)*127.5+127.5).round().clamp(0,255)
                         .to(torch.uint8).cpu().numpy())
        patch = Image.fromarray(generated, 'RGB').resize((side,side), resample.LANCZOS)
        # Paste only masked pixels inside this tile's non-overlapping core. This
        # guarantees untouched image pixels are identical to the input.
        sx0, sy0, sx1, sy1 = x0-left, y0-top, x1-left, y1-top
        out.paste(patch.crop((sx0,sy0,sx1,sy1)), (x0,y0), core_mask)
        remaining.paste(0, region, core_mask)
        del generated, x, keep, z, label
        if on_progress:
            on_progress(index, len(cores))
    result = io.BytesIO()
    out.save(result, format='PNG')
    return result.getvalue()

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo", required=True)
    parser.add_argument("--weights", required=True)
    args = parser.parse_args()
    sys.path.insert(0, os.path.abspath(args.repo))
    try:
        model, torch, np = model_loader(args.repo, args.weights)
    except Exception as exc:
        print(traceback.format_exc(), file=sys.stderr)
        emit({"type": "fatal", "error": str(exc)})
        sys.exit(1)
    emit({"type": "ready", "device": str(next(model.parameters()).device)})
    for line in sys.stdin:
        job = None
        try:
            job = json.loads(line)
            image = read_image(job["image"], "RGB")
            mask = read_image(job["mask"], "L")
            output = infer(image, mask, model, torch, np,
                           on_progress=lambda done, total: emit({"id": job["id"],
                               "progress": {"phase": "tile", "step": done, "total": total}}))
            emit({"id": job["id"], "png": base64.b64encode(output).decode("ascii")})
        except Exception as exc:
            print(traceback.format_exc(), file=sys.stderr)
            oom = ("out of memory" in str(exc).lower() or
                   "cuda error" in str(exc).lower())
            if oom:
                import gc
                gc.collect()
                try:
                    torch.cuda.empty_cache()
                except Exception:
                    pass
            emit({"id": job.get("id") if isinstance(job, dict) else None,
                  "error": str(exc), "code": "gpu" if oom else "inference"})


if __name__ == "__main__":
    main()
