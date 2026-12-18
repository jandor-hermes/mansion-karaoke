# Signalsmith Stretch vendored Web Audio processor

- Package: `signalsmith-stretch@1.3.2`, MIT.
- Source archive: https://registry.npmjs.org/signalsmith-stretch/-/signalsmith-stretch-1.3.2.tgz
- Official source: https://github.com/Signalsmith-Audio/signalsmith-stretch
- Archive SHA256: `345e774c8d5f680bc0156d788ff0f3f08d47bd307a8a262a7c0d5d887b230909`.
- `signalsmith-stretch-1.3.2.mjs` is verbatim `package/SignalsmithStretch.mjs` extracted from that archive.
- Processor SHA256: `97530b11d5bc01015af4cde40d6aa55ff10c40aa1294ca4c8c5762027d517a46`.

The processor contains its WASM binary. The build verifies the processor hash and copies it to `dist/signalsmith-processor.js`, with a full MIT license and provenance notice. No network or scratch directory is required at build/runtime after checkout and ordinary development dependencies are installed. This processor's internal main-thread factory uses a Blob URL; the extension does not call that factory, and loads the static processor file directly in AudioWorklet scope instead.

Upstream 1.3.2 has a channel-change issue; the adapter requests explicit stereo input/output. Re-test channel behavior, CSP, worklet protocol, pitch, discontinuities, and Firefox render deadlines before upgrading.

Modulate was consulted for architecture and Firefox pitfalls only. None of its GPL implementation or tests are included.
