<div align="center">

<a href="https://merilaine.github.io/dotto/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.png">
    <img src="docs/logo-light.png" alt="Dotto" width="220">
  </picture>
</a>

### Drop a file. Get the format you need.

A free converter for photos, video, music and spreadsheets.<br>
It runs in your browser, and your files never leave your device.

[![Website](https://github.com/merilaine/dotto/actions/workflows/deploy.yml/badge.svg)](https://github.com/merilaine/dotto/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-ff8a70)](LICENSE)
![66 formats](https://img.shields.io/badge/formats-66-4f7bd9)
![No uploads](https://img.shields.io/badge/uploads-none-4f7bd9)

## [Open Dotto](https://merilaine.github.io/dotto/)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/home-dark.webp">
  <img src="docs/home-light.webp" alt="The Dotto home page, with a large area to drop files on" width="820">
</picture>

</div>

## What it does

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="public/images.webp" alt="" width="72"><br>
      <b>Opens photos from any phone or camera</b><br>
      HEIC from iPhones, RAW from Canon, Nikon, Sony and others, and 22 more picture formats.
    </td>
    <td width="50%" valign="top">
      <img src="public/video.webp" alt="" width="72"><br>
      <b>Makes phone videos play everywhere</b><br>
      Turns HEVC into ordinary MP4 and fixes the grey colours of HDR. Also makes GIFs from a part of a video.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="public/audio.webp" alt="" width="72"><br>
      <b>Converts music and saves the sound of a video</b><br>
      MP3, WAV, FLAC, M4A and 8 more. Song titles and covers stay where the format allows it.
    </td>
    <td valign="top">
      <img src="public/data.webp" alt="" width="72"><br>
      <b>Moves tables between programs</b><br>
      Excel, LibreOffice, CSV, JSON, XML and YAML, in any direction.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="public/cutout.webp" alt="" width="240"><br>
      <b>Removes the background</b><br>
      Finds the person or object in a photo and cuts it out.
    </td>
    <td valign="top">
      <img src="public/smaller.webp" alt="" width="240"><br>
      <b>Makes files smaller</b><br>
      Photos, GIFs, videos and music. You choose between smaller and smallest.
    </td>
  </tr>
</table>

## See it work

<div align="center">
  <img src="docs/demo.gif" alt="Three files are added, their formats are chosen, and all are converted at once" width="820">
</div>

## All formats

| | Opens | Saves |
|---|---|---|
| **Images** | JPG, PNG, WebP, HEIC, AVIF, GIF, SVG, BMP, TIFF, ICO, JXL, PSD, TGA, QOI, PPM, PGM, PBM, JP2, EXR, HDR, DDS, PCX, SGI | JPG, PNG, WebP, AVIF, GIF, BMP, TIFF, ICO, JXL, TGA, QOI, PPM, PDF |
| **Camera RAW** | DNG, CR2, CR3, NEF, ARW, ORF, RW2, RAF, PEF, SRW | the same as images |
| **Video** | HEVC (H.265), MP4, MOV, WebM, MKV, AVI, M4V, 3GP, WMV, FLV, MPG, TS, OGV | MP4, MOV, WebM, MKV, AVI, GIF, animated WebP, MP3, WAV, M4A |
| **Audio** | MP3, WAV, FLAC, M4A, OGG, AAC, OPUS, AIFF, WMA, AMR, AC3, CAF | MP3, WAV, FLAC, M4A, OGG, AAC, OPUS, AIFF |
| **Data** | CSV, XLSX, XLS, ODS, TSV, JSON, XML, YAML | all of the same |

Documents such as DOCX and EPUB are planned, and so is a Windows app for long videos.

## Is it really private?

Yes. There is no server that could receive your files. The page also tells the browser to block every connection to other sites, so you can check it yourself: open the developer tools, look at the Network tab and convert something.

## Good to know

<details>
<summary><b>Speed and size</b></summary>

- Video uses the graphics card when the browser allows it, and is then fast. If the browser cannot open HEVC, Dotto falls back to a slower way and says so. In that case 4K becomes 1080p.
- Video and sound need a one-time download of about 13 MB, and removing backgrounds about 50 MB.
- GIF files are heavy by nature. The same clip as animated WebP is about three times smaller, and as MP4 many times smaller.
- "Smallest" also limits photos to 2048 pixels and videos to 720p.

</details>

<details>
<summary><b>What changes in a file</b></summary>

- Photo details such as the camera model and location are not copied to the new file.
- PSD layers are merged. Animated GIFs keep moving only as GIF, WebP, MP4 or WebM.
- Spreadsheets keep values and formulas between XLSX, XLS and ODS, but not colours, fonts and charts.
- A spreadsheet with several sheets becomes one CSV file per sheet, packed in a ZIP.

</details>

## Run it on your computer

You need [Node.js](https://nodejs.org) 22.12 or newer.

**Windows:** download the project and double-click `start.bat`.

**Everywhere:**

```
npm install
npm run dev
```

`npm test` runs the tests, and `npm run build` makes the finished website in `dist`.

## Help out

Found a file that does not convert, or miss a format? [Open an issue](https://github.com/merilaine/dotto/issues) and say which format it is and which browser you use.

To add a format yourself:

1. Add it to the list in `src/formats.js`. The search, the cards and the format picker update themselves.
2. Teach Dotto to read or write it in `src/image`, `src/media` or `src/data`.
3. Add a test in `tests`.

## Thanks to

[FFmpeg](https://ffmpeg.org) and [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm), [Mediabunny](https://github.com/Vanilagy/mediabunny), [libheif](https://github.com/strukturag/libheif), [LibRaw](https://www.libraw.org), [jSquash](https://github.com/jamsinclair/jSquash), [SheetJS](https://sheetjs.com), [IS-Net](https://github.com/xuebinqin/DIS), [gifsicle](https://www.lcdf.org/gifsicle/) and many others.

## License

The code of Dotto is under the [MIT License](LICENSE). The packages it uses have their own licenses, and some, such as FFmpeg, are under the GPL. They are all listed in [third-party.txt](public/third-party.txt).
