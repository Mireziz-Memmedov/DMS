import { copyFile, mkdir, readdir, stat } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const platform = process.argv[2];
const destinations = {
    android: resolve(root, "android/app/src/main/assets/public"),
    ios: resolve(root, "ios/App/App/public")
};
const destination = destinations[platform];
if (!destination) {
    throw new Error("Usage: node scripts/sync-native-assets.mjs android|ios");
}

async function copyTree(source, target) {
    const metadata = await stat(source);
    if (metadata.isDirectory()) {
        await mkdir(target, { recursive: true });
        for (const child of await readdir(source)) {
            await copyTree(resolve(source, child), resolve(target, child));
        }
    } else {
        await copyFile(source, target);
    }
}

await mkdir(destination, { recursive: true });
for (const child of await readdir(resolve(root, "www"))) {
    await copyTree(resolve(root, "www", child), resolve(destination, child));
}
console.log(`Synced web assets to ${platform}: ${destination}`);
