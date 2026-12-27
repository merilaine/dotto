<div align="center">

<a href="https://merilaine.github.io/dotto/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.png">
    <img src="docs/logo-light.png" alt="Dotto" width="220">
  </picture>
</a>

### Drop a file. Get the format you need.

Convert files, remove backgrounds, make files smaller and put PDFs together.<br>
Free, in your browser, and your files never leave your device.

[![Website](https://github.com/merilaine/dotto/actions/workflows/deploy.yml/badge.svg)](https://github.com/merilaine/dotto/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-ff8a70)](LICENSE)
![67 formats](https://img.shields.io/badge/formats-67-4f7bd9)
![No uploads](https://img.shields.io/badge/uploads-none-4f7bd9)

## [Open Dotto](https://merilaine.github.io/dotto/)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/home-dark.webp">
  <img src="docs/home-light.webp" alt="The Dotto home page, with a large area to drop files on" width="820">
</picture>

</div>

## Four tools, one job each

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="https://merilaine.github.io/dotto/#convert"><img src="docs/tool-convert.webp" alt="" width="100%"></a><br><br>
      <b><a href="https://merilaine.github.io/dotto/#convert">Convert</a></b><br>
      Drop files or a whole folder. Dotto recognises them and suggests the best format, and you can choose another.
    </td>
    <td width="50%" valign="top">
      <a href="https://merilaine.github.io/dotto/#background"><img src="public/cutout.webp" alt="" width="100%"></a><br><br>
      <b><a href="https://merilaine.github.io/dotto/#background">Remove background</a></b><br>
      Drop a photo and the person or object is cut out right away. For a logo, choose "Logo or text" and only the drawing stays.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://merilaine.github.io/dotto/#smaller"><img src="public/smaller.webp" alt="" width="100%"></a><br><br>
      <b><a href="https://merilaine.github.io/dotto/#smaller">Make smaller</a></b><br>
      Drop photos, PDFs, GIFs, videos or music and see how much space you save. Too big still? Choose "Smallest".
    </td>
    <td width="50%" valign="top">
      <a href="https://merilaine.github.io/dotto/#pdf"><img src="public/pdf.webp" alt="" width="100%"></a><br><br>
      <b><a href="https://merilaine.github.io/dotto/#pdf">PDF</a></b><br>
      Drop two, three or more PDFs and get one. Drag pages to move them, turn or delete them, and add photos as pages.
    </td>
  </tr>
</table>

## See it work

<div align="center">
  <img src="docs/demo.gif" alt="Files are converted, a background is removed and photos are made smaller" width="820">
</div>

## What it is good for

- **Phone videos that will not open.** Phones record HEVC (H.265). Dotto turns it into ordinary MP4 and fixes the grey colours of HDR.
- **HEIC photos from an iPhone**, and RAW photos from Canon, Nikon, Sony and other cameras, as JPG.
- **A GIF from a part of a video.** Choose where it starts and how long it is.
- **The sound of a video as MP3.** Song titles and covers stay where the format allows it.
- **Hundreds of photos at once.** Drop a folder, choose one format for all of them and get a ZIP with the same folders inside.
- **PDF to Word**, to plain text, or to one picture for each page.
- **A PDF that is too heavy** for an email or a form. Text stays text, and only the pictures get lighter.
- **Tables** between Excel, LibreOffice, CSV, JSON, XML and YAML, in any direction.

## Yours to adjust

Everything works without touching a setting. If you want more control, press **Settings** in a tool. Dotto remembers your choices on your device.

| | What you can set |
|---|---|
| **Convert** | Photo quality and size, video quality and size, sound quality, video without sound, commas or semicolons in CSV |
| **Remove background** | See-through, white, black or your own colour, softer or sharper edges, cutting off the empty space |
| **Make smaller** | A limit in MB that the file has to fit under, photo format and size, video quality and size, video without sound |
| **PDF** | Shape of the pages and quality of the photos you add |

Did the cutout miss something? **Touch up** lets you click a colour to remove it, erase what is left over and bring back what is missing.

## All formats

| | Opens | Saves |
|---|---|---|
| **Images** | JPG, PNG, WebP, HEIC, AVIF, GIF, SVG, BMP, TIFF, ICO, JXL, PSD, TGA, QOI, PPM, PGM, PBM, JP2, EXR, HDR, DDS, PCX, SGI | JPG, PNG, WebP, AVIF, GIF, BMP, TIFF, ICO, JXL, TGA, QOI, PPM, PDF |
| **Camera RAW** | DNG, CR2, CR3, NEF, ARW, ORF, RW2, RAF, PEF, SRW | the same as images |
| **Video** | HEVC (H.265), MP4, MOV, WebM, MKV, AVI, M4V, 3GP, WMV, FLV, MPG, TS, OGV | MP4, MOV, WebM, MKV, AVI, GIF, animated WebP, MP3, WAV, M4A |
| **Audio** | MP3, WAV, FLAC, M4A, OGG, AAC, OPUS, AIFF, WMA, AMR, AC3, CAF | MP3, WAV, FLAC, M4A, OGG, AAC, OPUS, AIFF |
| **Documents** | PDF | DOCX, TXT, JPG, PNG |
| **Data** | CSV, XLSX, XLS, ODS, TSV, JSON, XML, YAML | all of the same |

Opening DOCX, EPUB and other documents is planned, and so is a Windows app for long videos.

## Is it really private?

Yes. There is no server that could receive your files. They stay in your own browser tab, so nobody else can see them and they cannot be mixed up with someone else's. The page also tells the browser to block every connection to other sites, in the background workers too, so you can check it yourself: open the developer tools, look at the Network tab and convert something.

## Good to know

<details>
<summary><b>Speed and size</b></summary>

- Video uses the graphics card when the browser allows it, and is then fast. If the browser cannot open HEVC, Dotto falls back to a slower way and says so. In that case 4K becomes 1080p.
- Video and sound need a one-time download of about 13 MB, removing backgrounds about 50 MB, and PDFs about 3 MB.
- Several photos are converted at the same time when the computer has enough processor cores.
- GIF files are heavy by nature. The same clip as animated WebP is about three times smaller, and as MP4 many times smaller.
- "Smallest" also limits photos to 2048 pixels and videos to 720p. In PDFs, pictures keep 150 dots for every inch of paper, or 100 with "Smallest".
- If a file cannot get smaller, Dotto says so and leaves it as it was.
- Changing only the container, such as MP4 to MOV, copies the video without losing quality.

</details>

<details>
<summary><b>What changes in a file</b></summary>

- Photo details such as the camera model and location are not copied to the new file.
- PDF to Word keeps text, headings, lists, pictures and simple tables. Columns become one, a complicated layout may shift, and a scan stays a picture because it contains no text.
- Making a PDF smaller only changes its pictures. Those for a printing house (CMYK), fax pages and pictures with a fixed set of colours stay as they are.
- Pages keep their links and bookmarks when PDFs are put together. The text on a page cannot be changed. A digital signature is no longer valid afterwards.
- PSD layers are merged. Animated GIFs keep moving only as GIF, WebP, MP4 or WebM.
- Spreadsheets keep values and formulas between XLSX, XLS and ODS, but not colours, fonts and charts.
- A spreadsheet with several sheets becomes one CSV file per sheet, packed in a ZIP.

</details>

## Run it on your computer

You need [Node.js](https://nodejs.org) 22.18 or newer.

**Windows:** download the project and double-click `start.bat`.

**Everywhere:**

```
npm install
npm run dev
```

Dotto is written in TypeScript, without a framework. `npm run check` looks for mistakes in the types, `npm test` runs the tests, and `npm run build` makes the finished website in `dist`.

## Help out

Found a file that does not convert, or miss a format? [Open an issue](https://github.com/merilaine/dotto/issues) and say which format it is and which browser you use.

To add a format yourself:

1. Add it to the list in `src/formats.ts`. The search, the cards and the format picker update themselves.
2. Teach Dotto to read or write it in `src/image`, `src/media`, `src/data` or `src/pdf`.
3. Add a test in `tests`, then run `npm run check` and `npm test`.

Pages such as [HEIC to JPG](https://merilaine.github.io/dotto/heic-to-jpg/) are listed in `pages/list.ts`. Each one opens Dotto with its own start and its own text, and everything else is made while building.


## Thanks to

[FFmpeg](https://ffmpeg.org) and [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm), [Mediabunny](https://github.com/Vanilagy/mediabunny), [PDF.js](https://mozilla.github.io/pdf.js/), [qpdf](https://qpdf.org), [libheif](https://github.com/strukturag/libheif), [LibRaw](https://www.libraw.org), [jSquash](https://github.com/jamsinclair/jSquash), [SheetJS](https://sheetjs.com), [IS-Net](https://github.com/xuebinqin/DIS), [gifsicle](https://www.lcdf.org/gifsicle/) and many others.

## License

The code of Dotto is under the [MIT License](LICENSE). The packages it uses have their own licenses, and some, such as FFmpeg, are under the GPL. They are all listed in [third-party.txt](public/third-party.txt).
