// Collects the signed NSIS bundle into release/<version>/ and writes the
// updater manifest. Run after `npm run tauri build` (see release.ps1).
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

const config = JSON.parse(readFileSync(path.join(root, "src-tauri", "tauri.conf.json"), "utf8"));
const version = option("--version") ?? config.version;
if (version !== config.version) {
  throw new Error(`版本不一致：--version ${version} 与 tauri.conf.json 的 ${config.version}`);
}

const tag = option("--tag") ?? version;
const baseUrl = option("--base-url");
const notesFile = option("--notes-file");
const notes = (
  (notesFile && existsSync(path.resolve(root, notesFile))
    ? readFileSync(path.resolve(root, notesFile), "utf8")
    : ""
  ).trim() || "本次发布包含问题修复与体验改进。"
);

const bundleDir = path.join(root, "src-tauri", "target", "release", "bundle", "nsis");
if (!existsSync(bundleDir)) {
  throw new Error(`找不到 NSIS 打包目录：${bundleDir}`);
}

const entries = readdirSync(bundleDir);
const installer = entries.find(
  (name) => name.endsWith(".exe") && name.includes(version) && /setup/i.test(name),
);
if (!installer) {
  throw new Error(`找不到 ${version} 的 NSIS 安装包，目录内容：${entries.join(", ")}`);
}
if (!existsSync(path.join(bundleDir, `${installer}.sig`))) {
  throw new Error(`找不到 ${installer}.sig；请确认已设置更新签名密钥并启用 createUpdaterArtifacts`);
}

const assetName = `dingdang_${version}_x64-setup.exe`;
const signature = readFileSync(path.join(bundleDir, `${installer}.sig`), "utf8").trim();
if (!signature) throw new Error("更新签名为空");

const outputDir = path.join(root, "release", version);
rmSync(outputDir, { recursive: true, force: true });
mkdirSync(outputDir, { recursive: true });

copyFileSync(path.join(bundleDir, installer), path.join(outputDir, assetName));
copyFileSync(path.join(bundleDir, `${installer}.sig`), path.join(outputDir, `${assetName}.sig`));
writeFileSync(path.join(outputDir, "release-notes.txt"), `${notes}\n`, "utf8");

const assetUrl = baseUrl
  ? `${baseUrl.replace(/\/+$/, "")}/${encodeURIComponent(assetName)}`
  : `https://github.com/305607610/toolbox/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(assetName)}`;
const manifest = {
  version,
  notes,
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64-nsis": { signature, url: assetUrl },
    "windows-x86_64": { signature, url: assetUrl },
  },
};
writeFileSync(path.join(outputDir, "latest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

console.log(`Release files: ${path.relative(root, outputDir)}`);
console.log(`  ${assetName}`);
console.log(`  ${assetName}.sig`);
console.log("  latest.json");
console.log("  release-notes.txt");
console.log(`Updater URL: ${assetUrl}`);
