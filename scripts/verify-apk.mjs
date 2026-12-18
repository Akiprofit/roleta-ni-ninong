import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const apk = join(root, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
const sdk =
  process.env.ANDROID_HOME ||
  process.env.ANDROID_SDK_ROOT ||
  join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk');
const buildTools = join(sdk, 'build-tools', '36.0.0');
const aapt2 = join(buildTools, 'aapt2.exe');
const failures = [];
const ok = (cond, message) => {
  if (!cond) failures.push(message);
};

ok(existsSync(apk), `APK missing at ${apk}`);
if (existsSync(apk)) {
  const size = statSync(apk).size;
  ok(size > 1_500_000, `APK suspiciously small: ${size} bytes`);
  const sha = createHash('sha256').update(readFileSync(apk)).digest('hex');
  if (existsSync(aapt2)) {
    const badging = execFileSync(aapt2, ['dump', 'badging', apk], { encoding: 'utf8' });
    ok(/package: name='com\.rolletaninoning\.app'/.test(badging), 'package name mismatch');
    ok(/application-label:'Roleta ni Ninong'/.test(badging), 'application label mismatch');
    ok(
      /launchable-activity: name='com\.rolletaninoning\.app\.MainActivity'/.test(badging),
      'launchable activity missing',
    );
    ok(/uses-permission: name='android\.permission\.VIBRATE'/.test(badging), 'VIBRATE permission missing');
    // Build-tools 36 aapt2 prints `minSdkVersion:` (older aapt printed `sdkVersion:`).
    ok(/(?:minSdkVersion|sdkVersion):'\d+'.*targetSdkVersion:'\d+'/s.test(badging), 'sdk info missing');
    console.log(
      badging
        .split('\n')
        .filter((l) =>
          /^(package:|application-label:|launchable-activity:|uses-permission:|minSdkVersion:|sdkVersion:|targetSdkVersion:|native-code:)/.test(
            l,
          ),
        )
        .join('\n'),
    );
  } else {
    console.warn(`aapt2 not found at ${aapt2}; skipped badging checks`);
  }
  console.log(
    `APK: ${apk}\nSize: ${size} bytes (${(size / 1048576).toFixed(2)} MB)\nSHA-256: ${sha}`,
  );
}
if (failures.length) {
  console.error('APK verification FAILED:\n - ' + failures.join('\n - '));
  process.exit(1);
}
console.log('APK verification passed.');
