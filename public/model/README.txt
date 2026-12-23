cutout-1.bin and cutout-2.bin are one ONNX file cut in two, because GitHub
does not accept files over 25 MB in the browser.

Model: IS-Net (isnet-general-use) by Xuebin Qin and others, from
"Highly Accurate Dichotomous Image Segmentation", ECCV 2022.
Source: https://github.com/xuebinqin/DIS
ONNX version: https://github.com/danielgatis/rembg
License: Apache License 2.0, https://www.apache.org/licenses/LICENSE-2.0

Changed for Dotto: only the main output is kept, and the weights are stored
as 8-bit numbers to make the download four times smaller.
