// 打包成 Mac 应用：npm run pack:mac -- arm64（苹果芯片）或 x64（Intel）
// 在 Mac 上用系统自带的 codesign 签名；在别的系统上用环境变量 RCODESIGN 指定 rcodesign。
// 这是本地签名，不是苹果开发者签名，所以第一次打开要在系统设置里放行。
import { packager } from '@electron/packager';
import { execFileSync as run } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const here = import.meta.dirname, arch = process.argv[2] || 'arm64', out = path.join(here, 'dist');
if (!['arm64', 'x64'].includes(arch)) throw new Error('只支持 arm64 或 x64');
const src = fs.mkdtempSync(path.join(os.tmpdir(), 'moss-')), pkg = JSON.parse(fs.readFileSync(path.join(here, 'package.json')));
for (const f of ['main.js', 'preload.js', 'usage.js']) fs.copyFileSync(path.join(here, f), path.join(src, f));
fs.copyFileSync(path.join(here, '..', 'pixel.html'), path.join(src, 'pixel.html'));
const { name, productName, version, main } = pkg;
fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name, productName, version, main }));
const [dir] = await packager({
  dir: src, out, overwrite: true, platform: 'darwin', arch, name: 'MossLand', prune: false,
  electronVersion: JSON.parse(fs.readFileSync(path.join(here, 'node_modules/electron/package.json'))).version,
  appBundleId: 'local.mossland.app', appVersion: version, icon: path.join(here, 'icon.icns'),
  extendInfo: { LSUIElement: true, CFBundleDisplayName: productName }, // 不占程序坞的位置
});
fs.rmSync(src, { recursive: true });
const app = path.join(dir, productName + '.app'); fs.renameSync(path.join(dir, 'MossLand.app'), app);
// 只留中英文的界面语言文件
for (const r of [app + '/Contents/Resources', app + '/Contents/Frameworks/Electron Framework.framework/Versions/A/Resources'])
  for (const f of fs.readdirSync(r)) if (f.endsWith('.lproj') && !/^(en|zh_CN)\.lproj$/.test(f)) fs.rmSync(path.join(r, f), { recursive: true });
if (process.platform === 'darwin') run('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
else if (process.env.RCODESIGN) run(process.env.RCODESIGN, ['sign', app], { stdio: ['ignore', 'ignore', 'inherit'] });
else throw new Error('没有签名工具：苹果芯片打不开没签名的应用');
const zip = path.join(out, `MossLand-mac-${arch}.zip`); fs.rmSync(zip, { force: true });
run('zip', ['-qry', zip, productName + '.app'], { cwd: dir });
console.log(zip, (fs.statSync(zip).size / 1e6).toFixed(0) + ' MB');
