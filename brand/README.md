# AMD brand

The logo of **Advanced Manifest Declaration (AMD)**, إعلان المانفيست المُسبق: the flat version of the approved artwork (a shaded picture on black; no longer in the repo, it's in git history from commit `c1e9c20` as `brand/amd/WhatsApp Image 2026-12-06 at 5.45.53 PM.jpeg`), traced into vectors. It replaced the Masarat logo, which is archived in `masarat/`. The flat version keeps the shapes and gives each part one colour. Its Figma components come from the plugin in `figma-plugin/`, which draws the same vectors as the SVG files.

## Files

| File                                  | What it is                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------- |
| `svg/amd-mark.svg`                    | The mark: A M D with the road through the A. Transparent. 1514 × 464                  |
| `svg/amd-mark-a.svg`                  | The A with the road on its own (the favicon's glyph). 659 × 464                       |
| `svg/amd-logo-horizontal.svg`         | The full logo: the mark, a divider and إعلان المانفيست المُسبق on one line. 3571 × 464 |
| `svg/amd-app-icon.svg`                | The mark on a light blue rounded square. 512 × 512                                    |
| `svg/amd-favicon.svg`                 | The A with the road on the same tile. 512 × 512                                       |
| `png/amd-mark-{512,1024}.png`         | The mark, 512 and 1024 px wide, transparent                                           |
| `png/amd-logo-horizontal.png`, `@2x`  | 1786 and 3572 px wide, transparent                                                    |
| `png/amd-app-icon-{192,512,1024}.png` | App icon, transparent corners                                                         |
| `png/apple-touch-icon.png`            | 180 × 180, the full mark, opaque and full-bleed (iOS rounds it itself)                |
| `png/favicon-{16,32}.png`             | Browser tab icons: the A with the road                                                |

The name is outlines (IBM Plex Sans Arabic SemiBold), not live text, so it looks the same everywhere and needs no font.

## Colours

Each letter is one flat blue, the median of that letter in the original artwork:

| Part             | Colour    |
| ---------------- | --------- |
| A                | `#013068` |
| M                | `#02397C` |
| D                | `#025FA4` |
| Road edge        | `#01449A` |
| Road             | `#505C68` |
| Road dashes      | `#FFFFFF` |
| Name and divider | `#013068` |
| Icon tile        | `#EDF4F9` |

The A and M blues are close, so where the A overlaps the M (and the M overlaps the D) a thin transparent **seam**, 8 units wide at the mark's 464-unit height, keeps the letters apart.

## Figma

`figma-plugin/` is a development plugin. In Figma desktop: _Plugins → Development → Import plugin from manifest…_, pick `brand/figma-plugin/manifest.json`, then run _AMD flat logo_. It draws the board _AMD — Flat logo (vector)_ with five components:

- `AMD/Mark`: layers `D`, `M`, `A`, `Road edge`, `Road`, `Dashes`
- `AMD/Mark — A`: the A with the road
- `AMD/Logo — Horizontal`: an instance of the mark, the divider and the name
- `AMD/App icon` and `AMD/Favicon`: the tile with an instance of the mark or the A

The lockup and the app icon use instances of `AMD/Mark`, so editing it updates them; the favicon holds an instance of `AMD/Mark — A`, a component of its own, so a change to the A there is made in `AMD/Mark — A` too. Each run draws a new board, beside the earlier one when the view's centre would put it on top. The plugin needs no network access.

## Use

- **In the apps** (`packages/ui/src/components/BrandMark.tsx`): `BrandMark` (the mark alone, named `app.name`) in the site and portal headers, `BrandLockup` (the full logo) in the landing hero. The favicons and the `apple-touch-icon` are in `packages/ui/public`, every web app's `publicDir`.
- **Official documents** (the payment receipt, the manifests, the government report) carry the Sudan emblem only. Don't put the AMD logo on them.
- Don't recolour, stretch or rearrange the logo. The navy A and M fade on dark backgrounds; a version for dark backgrounds is still to be made.
