# TypeR Studio

A workspace for typesetting and cleaning manga and comics. It works like Photoshop and has TypeR
built in, so you don't need Photoshop at all.

- Use it in your browser at [typer.hayasaku.fr](https://typer.hayasaku.fr), nothing to install.
- Or get the [desktop app](https://github.com/ScanR/TypeR-Studio/releases/latest) for Mac and Windows.

<img width="1785" height="939" alt="image" src="https://github.com/user-attachments/assets/a77485dc-ec33-4ed8-9ade-f055cf7e31d7" />


## Why not Photoshop?

Photoshop does a bit of everything. It's heavy, it's paid, and typesetting is only one of the many
things it's used for. TypeR Studio is built around typesetting, to make it as easy and as fast as
possible, with lots of quality-of-life touches along the way. It's made by a typesetter, for
typesetters.

It opens and saves PSD files that Photoshop reads back without trouble, and it keeps the shortcuts
and habits you already have (layers, selections, transforms). Everything a typesetter or cleaner
doesn't need is left out.

TypeR feels at home here. Pasting text into the bubbles and applying a style are about
**10x faster** than with TypeR in Photoshop.

## What it adds

All the tools typesetters and cleaners have always dreamed of, in one place.

**Cleaning**

- Use the **Pen Tool** (Alt+P) to trace artwork. Tap to add a corner, drag to create a curve,
  and tap a segment to insert a point. Select a point to edit its handles or choose its type.
  Tap the first point after placing at least three to close the path. Use **Make Selection**
  for a clean-up or inpainting mask, **Vector Mask** to clip a layer, or **Stroke Path**
  for an open line. TypeR keeps the editable work path when you save and reopen a PSD.
- Detect Text finds all the text on the page, and Remove Text clears it in one click.
- Generative Fill works with Hugging Face ZeroGPU, fal.ai and Google, and with on-device models
  (Nemesis Manhwa, plus MAT and FLUX on desktop and [Android](#android-inpainting)).
- Bubble Cleaner, Spot Healing Brush, Magic Eraser, Content-Aware Fill, Color Range, Levels and
  Auto-Align Layers.

**Typesetting**

- The full TypeR panel, with the script, styles, Line Breaks and hyphenation.
- The SFX tool lays a sound effect along a path, and Gradient colours the letters of a text that
  stays editable.
- FontScanR and Font FindeR, missing fonts installed in one click, and favourite fonts.

**Chapters and files**

- A whole chapter in tabs, page by page.
- PSD files that open in Photoshop, InDesign documents (.idml, .indd), WebP export and Batch Save.
- Send your pages and script to TypeR for Photoshop, and bring them back.
- Works on tablets, and offline with the desktop app.

## Hugging Face ZeroGPU

In **Settings → Generative Fill**, select **Hugging Face ZeroGPU**. Use **Get a token** to create
a [personal Hugging Face token](https://huggingface.co/settings/tokens), enter it in TypeR Studio,
and select **Connect with a token**. Save the settings. Each teammate uses their own account's quota.
TypeR keeps the token in memory for the current app session.
Hugging Face applies a run-count limit to free accounts alongside the GPU-time quota shown in
Billing. TypeR sends nearby text masks in one request when they fit in the same crop.

For browser sign-in, register a public OAuth app (without a client secret) in
[Hugging Face OAuth settings](https://huggingface.co/settings/applications/new).
Allow the `openid`, `profile`, and `inference-api` scopes. Enter the public client ID under
**Sign in through Hugging Face**, get a code, and approve it in the browser. The public client ID
can be saved in the editor settings.

Choose **SDXL Inpainting 0.1** to restore a selection. Describe the art that should fill the hole,
or leave the prompt blank to continue the surrounding colors and lines. The editor sends the crop
and mask to the [Diffusers SDXL Space](https://huggingface.co/spaces/diffusers/stable-diffusion-xl-inpainting).
**FLUX.1 Fill [dev]** uses the [Black Forest Labs Space](https://huggingface.co/spaces/black-forest-labs/FLUX.1-Fill-dev).
See the [FLUX model license](https://bfl.ai/legal/non-commercial-license-terms) for permitted uses.

## Android inpainting

In **Settings → Generative Fill → On this device**, Nemesis Manhwa runs offline out of the box.
MAT and the FLUX Klein models use separately installed Termux runtimes on the same Android
device. After setup, they can work offline. TypeR sends only the crop and mask to
`127.0.0.1`. Hugging Face ZeroGPU still offers SDXL Inpainting 0.1 and FLUX.1 Fill [dev].

| Model | Runtime | Port | Weight files |
| --- | --- | --- | --- |
| MAT | PyTorch CPU in Termux PRoot | 7870 | About 660 MB |
| FLUX.2 Klein 4B | `sd-server` in Termux | 7868 | About 5.9 GB |
| FLUX 3 Klein | `sd-server` in Termux | 7869 | About 6.3 GB |

These are experimental setups for ARM64 devices. The weight sizes describe disk use.
Allow additional free RAM for generation and start one model runtime at a time.

### Android storage and uninstall

Choose a local model in **Settings → Generative Fill → On this device** and tap **Download weights**.
TypeR verifies each download against its pinned SHA-256 digest. The settings show the model folder
on the primary storage volume, usually `/storage/emulated/0/Android/media/fr.scanr.typerstudio/models`.
Both FLUX models share one VAE. Interrupted downloads also stay inside this package directory.

A normal Android uninstall removes TypeR's model folder, bundled Nemesis, private cache, settings
and WebView sessions. Android backup and device transfer are disabled for app data. Files you save
through the system picker, such as PSDs and exported images, belong to the location you chose.
Termux, its Debian environment and separately installed tools have their own storage lifecycle.

**Existing installations.** Stop the runtime and open the model settings to create the new folder.
Move the matching GGUF and VAE files from `stable-diffusion.cpp/models/` into the displayed folder.
For MAT, move `Places_512_FullData.pkl` from the Debian environment into that same folder using
the bind mount below. Tap **Verify weights**. Check Downloads and any old TypeR checkout for
independent copies. Android can remove only the copies inside the TypeR package directories.

### FLUX Klein in Termux

Install [Termux](https://github.com/termux/termux-app#installation). Then build the
[Android-compatible stable-diffusion.cpp server](https://github.com/leejet/stable-diffusion.cpp/blob/master/docs/build.md)
in Termux. The commands below build its CPU backend. For hardware acceleration, see the
upstream Vulkan and Android OpenCL instructions.

```sh
pkg install git cmake clang ninja
git clone --branch master-1060-0b3b98d --recursive https://github.com/leejet/stable-diffusion.cpp.git
cd stable-diffusion.cpp
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release -DGGML_OPENMP=OFF -DGGML_NATIVE=OFF
cmake --build build --target sd-server -j 2
termux-setup-storage
```

Grant the Termux storage permission, download the weights in TypeR, and use the path shown in
the model settings. Start the corresponding server and leave the session running.

```sh
MODELS=/sdcard/Android/media/fr.scanr.typerstudio/models

# FLUX.2 Klein 4B
./build/bin/sd-server --listen-ip 127.0.0.1 --listen-port 7868 \
  --diffusion-model "$MODELS/flux-2-klein-4b-Q5_K_M.gguf" \
  --llm "$MODELS/Qwen3-4B-Q4_K_M.gguf" --vae "$MODELS/flux2-vae.safetensors"

# FLUX 3 Klein
./build/bin/sd-server --listen-ip 127.0.0.1 --listen-port 7869 \
  --diffusion-model "$MODELS/flux3-image-klein-Q4_K.gguf" \
  --llm "$MODELS/Qwen3VL-4B-Instruct-Q4_K_M.gguf" --vae "$MODELS/flux2-vae.safetensors"
```

### MAT in Termux

Open a Debian ARM64 environment with [Termux PRoot-Distro](https://github.com/termux/proot-distro).

```sh
termux-setup-storage
pkg install proot-distro
proot-distro install debian:trixie --name typer-mat
# Repeat the following when opening a MAT session after a TypeR update.
MODELS=/sdcard/Android/media/fr.scanr.typerstudio/models
TYPER_APK="$(/system/bin/pm path fr.scanr.typerstudio | sed -n 's/^package://p' | head -n 1)"
test -r "$TYPER_APK" && proot-distro login --bind "$TYPER_APK:/tmp/typer.apk" --bind "$MODELS:/typer-models" typer-mat
```

The command mounts the installed APK and its weights into Debian. If your Termux installation
cannot query the package path, set `TYPER_APK` to the readable APK used to install this version.
Inside Debian, install the MAT runtime dependencies once.

```sh
apt update
apt install -y python3 python3-venv python3-torch python3-torchvision python3-opencv git curl build-essential python3-dev libpng-dev
git clone https://github.com/fenglinglwb/MAT.git
python3 -m venv --system-site-packages mat-env
mat-env/bin/pip install easydict future matplotlib scikit-image scipy click requests tqdm pyspng ninja imageio-ffmpeg timm psutil scikit-learn
```

Run the TypeR worker directly from the mounted APK. The checkpoint is read from the TypeR model folder.

```sh
mat-env/bin/python -c 'import runpy, sys; sys.path.insert(0, "/tmp/typer.apk/assets/typer-mat"); runpy.run_module("mat_server", run_name="__main__")' --repo MAT --weights /typer-models/Places_512_FullData.pkl
```

The server verifies the checkpoint before loading it. Once Termux reports that the model is
ready, choose MAT in TypeR. MAT uses the mask and surrounding artwork as input.

## Contributing

Contributions are welcome. Open a pull request, or an issue if you want to report a problem or
suggest an idea. You can also reach me on Discord: **sakushi**.

The web app's code is in [`web/`](web) and the desktop app's in [`desktop/`](desktop), which has
its own [README](desktop/README.md).
