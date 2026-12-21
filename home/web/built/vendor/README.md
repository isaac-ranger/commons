# three.js 0.180.0

Vendored from the official npm package, MIT license in LICENSE. No runtime CDN.

Archive: https://registry.npmjs.org/three/-/three-0.180.0.tgz
Integrity: sha512-o+qycAMZrh+TsE01GqWUxUIKR1AL0S8pq7zDkYOQw8GqfX8b8VoCKYUoHbhiX5j+7hr8XsuHDVU6+gkQJQKg9w==

three.module.min.js sha256 e2b5ee6bccd38fd6d8a2428546b83c5f2426d84b152ef82be8055556e3b40eb6
three.core.min.js sha256 61ba0df005b05991361d040d8ff670e1aadfd0ce7aeebd1fdb0725957a8957de
LICENSE sha256 bfe119ea4fd413f5f7ca3fcd63adb0c4a073ed39daa2fe7d3e6b769e21272601

The baked-room loader uses the unmodified addons from that same integrity-checked archive:

- loaders/GLTFLoader.js sha256 67ac5551fdafa6e349bd80c8f8e5e39c136d6b2fb1ad647db9abb21dc86f9e4a
- utils/BufferGeometryUtils.js sha256 fda7e946b8e0b5ab39b779206589e7a1079a22eb24efb89d7223e03fdfb1f751

The page's import map resolves their `three` imports to the same vendored module as the existing drawing. No runtime CDN.
