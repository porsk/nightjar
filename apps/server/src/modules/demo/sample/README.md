# Sample journal

Made-up entries that new demo guests get a copy of, and that the README screenshots (`pnpm readme:media`) use. Nothing
in here is private. The people and places in the entries are invented.

- `en.ts`, `hu.ts`: the journals and entries as plain data. Days are relative to the day the guest is made.
- `resolve-date.ts`: turns those days into dates in the guest's time zone, never after now.
- `media/`: four pictures (JPEG and thumbnail WebP, as the photo pipeline stores them), the two speech clips (WAV, stored
  as they are) and `manifest.json` with the picture sizes, clip lengths and word times.
- The voice entries use `e2e/fixtures/en-sample.wav` and `e2e/fixtures/hu-sample.wav` (FLEURS, CC-BY-4.0, see
  `e2e/fixtures/README.md`) with the sentence spoken in each as the transcript.

`media/` is made once by `node scripts/sample-media/build.ts` from the originals in `scripts/sample-media/photos/` and
the clips in `e2e/fixtures/`, then run through `pnpm format`. Run it again only when a picture or a clip changes.

## Photo sources

All four are marked CC0 (public domain dedication) on Wikimedia Commons.

| File     | Title on Commons                                                                                                                                                                                   | Author                          | License |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ------- |
| `bread`  | [Loaf of sourdough bread cooling.jpg](https://commons.wikimedia.org/wiki/File:Loaf_of_sourdough_bread_cooling.jpg)                                                                                 | Nutrition, Food Safety & Health | CC0     |
| `forest` | [Morning Light Along a Forest Trail.jpg](https://commons.wikimedia.org/wiki/File:Morning_Light_Along_a_Forest_Trail.jpg)                                                                           | Lieman Suleimanova              | CC0     |
| `coast`  | [Sunset over the Pacific Ocean framed by trees, Ecola State Park, Oregon.jpg](https://commons.wikimedia.org/wiki/File:Sunset_over_the_Pacific_Ocean_framed_by_trees,_Ecola_State_Park,_Oregon.jpg) | Z3lvs                           | CC0     |
| `rain`   | [Summer rain on window pane. - Flickr - Charos Pix.jpg](https://commons.wikimedia.org/wiki/File:Summer_rain_on_window_pane._-_Flickr_-_Charos_Pix.jpg)                                             | Charos Pix                      | CC0     |

## Speech clips

[FLEURS](https://huggingface.co/datasets/google/fleurs) by Google, CC-BY-4.0. Converted to 16-bit PCM and peak
normalized (see `e2e/fixtures/README.md`). Word times are spread over the speech the silence detector finds, not
aligned by a model.
