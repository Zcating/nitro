# Harmony tarball releases

The `Zcating/nitro` fork publishes the HarmonyOS-capable `nitro-core` and `nitrogen` packages as tarballs attached to a GitHub Release
instead of npm. The npm package names are owned by the upstream maintainer and the fork cannot publish them, while the upstream release
workflow only runs on `margelo/nitro` and numbers its nightlies from the upstream sequence.

## Packing

Run the script on a clean checkout of `origin/main`:

```sh
bun scripts/releases/harmony-tarball.mjs
```

The script fetches `origin/main`, requires `HEAD` to match it, removes stale `js/lib` and `lib` build output, runs each package's `prepack`
through `npm pack`, validates the tarball contents, and prints the tarball paths, sizes, and SHA256 hashes. Pass `--out <directory>` to
choose the output directory; otherwise the tarballs are written to a fresh temporary directory.

The script validates that:

- `nitro-core` contains `native/cpp/**` (including `Compat.hpp`) and `js/lib/**` for all three build formats.
- `nitrogen` contains `bin/**`, `lib/**`, and the HarmonyOS generator output.
- Both tarballs keep the `1.0.0-alpha.0` version and neither defines a `postinstall` script.

## Publishing

Pass `--upload` to create or reuse the `harmony-v<version>` release on `Zcating/nitro`, verify that the tag points at the source commit,
upload both tarballs as release assets, and print the asset URLs:

```sh
bun scripts/releases/harmony-tarball.mjs --out /path/to/tarballs --upload
```

The script only targets `Zcating/nitro`; it never publishes to npm and never pushes to `main`.
