import { copyFile, mkdir, readdir, stat } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const output = resolve(root, "www");
const files = [
    "index.html", "chats.html", "chat.html", "style.css", "interface.css", "reset.css",
    "api.js", "translation.js", "dark-mode.js", "login.js", "chats.js",
    "chat.js", "call-socket.js", "call.js", "notifications.js", "sw.js",
    "manifest.webmanifest", "Assets", "vendor"
];

await mkdir(output, { recursive: true });
async function copyTree(source, destination) {
    const metadata = await stat(source);
    if (metadata.isDirectory()) {
        await mkdir(destination, { recursive: true });
        for (const child of await readdir(source)) {
            await copyTree(resolve(source, child), resolve(destination, child));
        }
        return;
    }
    await copyFile(source, destination);
}

for (const file of files) {
    await copyTree(resolve(root, file), resolve(output, file));
}
console.log(`DMS web assets copied to ${output}`);
