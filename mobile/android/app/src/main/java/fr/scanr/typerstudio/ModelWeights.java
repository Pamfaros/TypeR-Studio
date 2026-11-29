package fr.scanr.typerstudio;

import android.content.Context;
import android.os.Environment;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** Model payloads shared with a Termux runtime, all under TypeR's primary package media directory. */
final class ModelWeights {
    private static final class Weight {
        final String name, url, sha256;
        final long size;

        Weight(String name, long size, String path, String sha256) {
            this.name = name;
            this.size = size;
            this.url = "https://huggingface.co/" + path;
            this.sha256 = sha256;
        }
    }

    private static final Weight VAE = new Weight("flux2-vae.safetensors", 336213556L,
        "unsloth/FLUX.2-VAE/resolve/bda21a63a9d498e7e718221c75f0a7fed443369f/split_files/vae/flux2-vae.safetensors",
        "d64f3a68e1cc4f9f4e29b6e0da38a0204fe9a49f2d4053f0ec1fa1ca02f9c4b5");
    private static final Weight KLEIN2 = new Weight("flux-2-klein-4b-Q5_K_M.gguf", 3073368640L,
        "unsloth/FLUX.2-klein-4B-GGUF/resolve/a09d5bb51ac4000ccd9643d10e9db3ed14200508/flux-2-klein-4b-Q5_K_M.gguf",
        "58c01c75fee2272eadb127f53e26dd05a5a8e7f812e37c36fa44603301f91e54");
    private static final Weight QWEN3 = new Weight("Qwen3-4B-Q4_K_M.gguf", 2497281312L,
        "unsloth/Qwen3-4B-GGUF/resolve/22c9fc8a8c7700b76a1789366280a6a5a1ad1120/Qwen3-4B-Q4_K_M.gguf",
        "f6f851777709861056efcdad3af01da38b31223a3ba26e61a4f8bf3a2195813a");
    private static final Weight KLEIN3 = new Weight("flux3-image-klein-Q4_K.gguf", 3514023104L,
        "leejet/flux-3-image-klein-GGUF/resolve/1c2ad2f9b9247ccca6506a23bdb033fdb0873321/flux3-image-klein-Q4_K.gguf",
        "19ddbfbed61da4bb16ebf169aaf48e9e5db43aba557be1ee537e9f00f586092e");
    private static final Weight QWEN3VL = new Weight("Qwen3VL-4B-Instruct-Q4_K_M.gguf", 2497281664L,
        "Qwen/Qwen3-VL-4B-Instruct-GGUF/resolve/1cd86afb9a95c410a6038ab3b40d8b578c892266/Qwen3VL-4B-Instruct-Q4_K_M.gguf",
        "66358cb18bb6b3b1b6675aa412c7a88ef01d228f481184d13668e5201c730a0a");
    private static final Weight MAT = new Weight("Places_512_FullData.pkl", 661420475L,
        "Icar/mat_places512_full/resolve/476b8ea5b3f82f1784cde1fa0578c710e4a323cd/Places_512_FullData.pkl",
        "d960c4e6b3266b6b9fa74ee4458a9482160d54c06d7738696bc9a9e2b34c66dc");

    private static Weight[] weights(String model) {
        switch (model) {
            case "mat-512": return new Weight[]{MAT};
            case "flux2-klein-4b": return new Weight[]{KLEIN2, QWEN3, VAE};
            case "flux3-klein": return new Weight[]{KLEIN3, QWEN3VL, VAE};
            default: throw new IllegalArgumentException("Unknown local model.");
        }
    }

    @SuppressWarnings("deprecation")
    static File directory(Context context) throws IOException {
        File[] roots = context.getExternalMediaDirs();
        if (roots.length == 0 || roots[0] == null ||
                !Environment.MEDIA_MOUNTED.equals(Environment.getExternalStorageState(roots[0]))) {
            throw new IOException("Primary model storage is unavailable.");
        }
        File folder = new File(roots[0], "models");
        if (!folder.isDirectory() && !folder.mkdirs() && !folder.isDirectory()) {
            throw new IOException("Cannot open the TypeR model folder.");
        }
        return folder;
    }

    static long missingBytes(File folder, String model) {
        long total = 0;
        for (Weight weight : weights(model)) {
            File target = new File(folder, weight.name);
            if (!target.isFile() || target.length() != weight.size) total += weight.size;
        }
        return total;
    }

    private static MessageDigest digest() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException error) {
            throw new AssertionError(error);
        }
    }

    private static boolean matches(MessageDigest digest, String hex) {
        byte[] actual = digest.digest();
        for (int i = 0; i < actual.length; i++) {
            if ((actual[i] & 255) != Integer.parseInt(hex.substring(2 * i, 2 * i + 2), 16)) return false;
        }
        return true;
    }

    private static boolean copyAndVerify(InputStream input, FileOutputStream output, Weight weight) throws IOException {
        MessageDigest checksum = digest();
        byte[] buffer = new byte[256 * 1024];
        long size = 0;
        int count;
        while ((count = input.read(buffer)) != -1) {
            size += count;
            if (Thread.currentThread().isInterrupted()) throw new IOException("Download interrupted.");
            if (size > weight.size) throw new IOException("Unexpected size for " + weight.name);
            checksum.update(buffer, 0, count);
            if (output != null) output.write(buffer, 0, count);
        }
        return size == weight.size && matches(checksum, weight.sha256);
    }

    static synchronized void install(File folder, String model) throws IOException {
        for (Weight weight : weights(model)) {
            File target = new File(folder, weight.name);
            File partial = new File(folder, weight.name + ".part");
            if (partial.exists() && !partial.delete()) throw new IOException("Cannot clear the partial download.");
            if (target.isFile() && target.length() == weight.size) {
                try (InputStream input = new FileInputStream(target)) {
                    if (copyAndVerify(input, null, weight)) continue;
                }
            }
            if (folder.getUsableSpace() < weight.size) throw new IOException("Insufficient space for " + weight.name);
            HttpURLConnection connection = (HttpURLConnection) URI.create(weight.url).toURL().openConnection();
            connection.setUseCaches(false);
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(60000);
            try {
                if (connection.getResponseCode() != 200) throw new IOException("HTTP " + connection.getResponseCode());
                try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(partial)) {
                    if (!copyAndVerify(input, output, weight)) {
                        throw new IOException("Weight verification failed for " + weight.name);
                    }
                }
                if (!partial.renameTo(target)) throw new IOException("Cannot save " + weight.name);
            } finally {
                connection.disconnect();
                if (partial.exists()) partial.delete();
            }
        }
    }

    private ModelWeights() {}
}
