# Harmony tarball releases

The `Zcating/nitro` fork publishes the HarmonyOS-capable `nitro-core` and `nitrogen` packages as tarballs attached to a GitHub Release
instead of npm. The npm package names are owned by the upstream maintainer and the fork cannot publish them, while the upstream release
workflow only runs on `margelo/nitro` and numbers its nightlies from the upstream sequence.

## Packing

Run the script on a clean checkout of `origin/main`:

```sh
bun scripts/releases/harmony-tarball.mjs
```

The script fetches `origin/main`, requires `HEAD` to match it, removes stale `js/lib` and `lib` build output, runs the package builds,
validates the tarball contents, and prints the tarball paths, sizes, and SHA256 hashes. `nitro-core` is packed through its `prepack`.
`nitrogen` is built first, staged in a temporary directory, and packed with `--ignore-scripts` after its `dependencies["nitro-core"]` is
rewritten to the matching `nitro-core-<version>.tgz` asset URL in the same GitHub Release. Pass `--out <directory>` to choose the output
directory; otherwise the tarballs are written to a fresh temporary directory.

The script validates that:

- `nitro-core` contains `native/cpp/**` (including `Compat.hpp`) and `js/lib/**` for all three build formats.
- `nitrogen` contains `bin/**`, `lib/**`, and the HarmonyOS generator output.
- Both tarballs keep the version from their manifests and neither defines a `postinstall` script.
- `nitrogen` depends on `https://github.com/Zcating/nitro/releases/download/harmony-v<version>/nitro-core-<version>.tgz`.
- `nitro-core` declares no `dependencies`.

## Publishing

Pass `--upload` to create or reuse the `harmony-v<version>` release on `Zcating/nitro`, verify that the tag points at the source commit,
upload both tarballs as release assets, and print the asset URLs:

```sh
bun scripts/releases/harmony-tarball.mjs --out /path/to/tarballs --upload
```

The script only targets `Zcating/nitro`; it never publishes to npm and never pushes to `main`.
