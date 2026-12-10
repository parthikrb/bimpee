# Bimpee City 3D assets

All models and atlas textures in this folder are derived from the following packs by
**Kay Lousberg** ([KayKit](https://kaylousberg.com), [itch.io](https://kaylousberg.itch.io)),
released under **Creative Commons Zero (CC0 1.0 Universal)**: free for personal and commercial use, no attribution required.
We credit them gladly anyway.

- KayKit City Builder Bits 1.0 (CC0 1.0)
- KayKit Space Base Bits 1.0 (CC0 1.0)
- KayKit Medieval Hexagon Pack 1.0 (CC0 1.0)

Processing: selected models were converted to .glb with glTF-Transform (dedup, prune, weld,
quantization, EXT_meshopt_compression). Textures were stripped from each model; every pack's
single atlas is shipped once as `<pack>/atlas.png` and applied by the renderer.
Rotors and wheels were split into separate `*_fan` / `*_wheel` files so they can animate.

Built by `scripts/assets/build-city-assets.mjs`.
