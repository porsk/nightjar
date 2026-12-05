# Audio fixtures

Short speech clips for the fake microphone in the e2e tests (16 kHz, mono, 16-bit WAV).

| File            | Language  | Text                                                                                                | FLEURS clip                               |
| --------------- | --------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `hu-sample.wav` | Hungarian | Chandra Shekhar Solanki rendőrfelügyelő szerint a vádlottak fedett arccal jelentek meg a bíróságon. | `9129760615066324066`, `hu_hu` test split |
| `en-sample.wav` | English   | Swirl the two dry powders together and then, with clean wet hands, squeeze them into a ball.        | `1944915261206096046`, `en_us` test split |

Photo fixtures: `photo-sample.jpg` and `photo-sample.thumb.webp` are a generated gradient picture for seeding photos. `photo-gps.jpg` is a generated 400 x 300 JPEG that carries EXIF (camera make and model, GPS, date), XMP and orientation 6, with a red corner at the stored bottom left, used to prove the upload drops all metadata. No real photos.

Source: [FLEURS](https://huggingface.co/datasets/google/fleurs) by Google, licensed
[CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/). The only changes are the conversion from 32-bit float to
16-bit PCM and a peak normalization to 0.5. The e2e tests rely on that level. Never put private recordings in this folder.
