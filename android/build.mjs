import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const android = path.dirname(fileURLToPath(import.meta.url))
const root = path.dirname(android)
const source = path.join(android, 'app/src/main')
const work = path.join(android, 'build')
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(root, '.cache/android175/sdk')
const tools = path.join(sdk, 'build-tools/36.0.0')
const platform = path.join(sdk, 'platforms/android-36/android.jar')
const version = readFileSync(path.join(root, 'version.txt'), 'utf8').trim().replace(/^v/, '')
const [major, minor, patch] = version.split('.').map(Number)
const code = String(major * 10000 + minor * 100 + patch)
const apk = path.join(root, 'server/release', 'TRPG模组笔记-' + version + '-android-arm64.apk')
const java = tool => process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', tool) : tool
const run = (command, args, opts = {}) => execFileSync(command, args, { cwd: work, stdio: 'inherit', ...opts })
const tool = name => path.join(tools, name + (process.platform === 'win32' ? '.exe' : ''))
const jar = (name, ...args) => run(java('java'), ['-jar', path.join(tools, 'lib', name + '.jar'), ...args])

if (!existsSync(platform) || !existsSync(tool('aapt2'))) throw new Error('请安装 SDK Platform 36 和 Android Build Tools 36.0.0，并设置 ANDROID_HOME。')
process.chdir(path.join(root, 'ui'))
for (const dir of ['classes', 'dex', 'lib/arm64-v8a']) mkdirSync(path.join(work, dir), { recursive: true })
mkdirSync(path.dirname(apk), { recursive: true })

// Keep the Android bundle separate from the web assets embedded by desktop builds.
const web = path.join(work, 'web')
process.env.VITE_ANDROID_OFFLINE = 'true'
await build({
  logLevel: 'warn',
  build: { outDir: web, emptyOutDir: true },
  plugins: [{
    name: 'offline-system-fonts',
    enforce: 'pre',
    transform(css, id) {
      if (id.endsWith('/src/index.css')) return css.replace(/^@import url\('https:\/\/fonts\.googleapis\.com\/[^']+'\);/m, '')
    },
  }],
})
copyFileSync(path.join(root, 'version.txt'), path.join(web, 'version.txt'))
const uiDist = path.join(root, 'ui', 'dist')
mkdirSync(uiDist, { recursive: true })
const overlay = {}
for (const file of readdirSync(uiDist, {recursive:true, withFileTypes:true})) {
  if (!file.isFile()) continue
  const rel = path.relative(uiDist, path.join(file.parentPath, file.name)).split(path.sep).join('/')
  overlay['ui/dist/' + rel] = path.join(uiDist, rel)
}
for (const file of readdirSync(web, {recursive:true, withFileTypes:true})) {
  if (!file.isFile()) continue
  const actual = path.join(file.parentPath, file.name)
  const rel = path.relative(web, actual).split(path.sep).join('/')
  overlay[path.join('ui', 'dist', rel)] = actual
}
const overlayFile = path.join(work, 'overlay.json')
writeFileSync(overlayFile, JSON.stringify({Replace: overlay}))
run('go', ['build', '-overlay', overlayFile, '-tags', 'headless,androidoffline', '-trimpath',
  '-ldflags', '-s -w -X main.buildAppVersion=v' + version, '-o', path.join(work, 'lib/arm64-v8a/libtrpgnote.so'), '.'],
  { cwd: root, env: {...process.env, GOOS:'android', GOARCH:'arm64', CGO_ENABLED:'0'} })

run(tool('aapt2'), ['compile', '--dir', path.join(source, 'res'), '-o', 'res.zip'])
run(tool('aapt2'), ['link', '-I', platform, '--manifest', path.join(source, 'AndroidManifest.xml'),
  '--min-sdk-version', '26', '--target-sdk-version', '35', '--version-code', code, '--version-name', version,
  '-o', 'base.apk', 'res.zip'])
const packageDir = path.join(source, 'java/com/trpgnote/app')
run(java('javac'), ['-encoding', 'UTF-8', '--release', '11', '-classpath', platform, '-d', 'classes',
  ...readdirSync(packageDir).filter(f => f.endsWith('.java')).map(f => path.join(packageDir, f))])
run(java('jar'), ['--create', '--file', 'classes.jar', '-C', 'classes', '.'])
run(java('java'), ['-cp', path.join(tools, 'lib/d8.jar'), 'com.android.tools.r8.D8',
  '--min-api', '26', '--lib', platform, '--output', 'dex', 'classes.jar'])
run(java('jar'), ['--update', '--file', 'base.apk', '-C', 'dex', 'classes.dex', 'lib/arm64-v8a/libtrpgnote.so'])
run(tool('zipalign'), ['-P', '16', '-f', '4', 'base.apk', 'aligned.apk'])

// Local builds keep a stable signing identity across upgrades. Never put it into build artifacts.
const signing = path.join(android, 'signing')
const keystore = path.join(signing, 'trpgnote.p12')
const passwordFile = path.join(signing, 'password.txt')
const secret = 'TRPG_ANDROID_PASSWORD'
mkdirSync(signing, { recursive: true, mode: 0o700 })
if (process.env.TRPG_ANDROID_KEYSTORE) {
  if (!process.env[secret]) throw new Error('缺少 TRPG_ANDROID_PASSWORD')
  writeFileSync(keystore, Buffer.from(process.env.TRPG_ANDROID_KEYSTORE, 'base64'), {flag:'wx',mode:0o600})
} else if (process.env.GITHUB_ACTIONS === 'true') {
  throw new Error('请先配置 Android 签名密钥。')
} else if (!existsSync(keystore)) {
  process.env[secret] = randomBytes(32).toString('hex')
  writeFileSync(passwordFile, process.env[secret], {flag:'wx', mode:0o600})
  run(java('keytool'), ['-genkeypair', '-storetype', 'PKCS12', '-keystore', keystore, '-alias', 'trpgnote',
    '-storepass:env', secret, '-keyalg', 'RSA', '-keysize', '3072', '-validity', '10000', '-dname', 'CN=TRPG Note Android'])
} else {
  process.env[secret] = readFileSync(passwordFile, 'utf8').trim()
}
jar('apksigner', 'sign', '--ks', keystore, '--ks-pass', 'env:' + secret, '--ks-key-alias', 'trpgnote',
  '--v4-signing-enabled', 'false', '--out', 'signed.apk', 'aligned.apk')
jar('apksigner', 'verify', '--verbose', 'signed.apk')
run(tool('zipalign'), ['-c', '-P', '16', '4', 'signed.apk'])
copyFileSync(path.join(work, 'signed.apk'), apk)
console.log('APK  ' + apk)
