# Third-party notices

## Solar Icons

The `add-circle`, `upload`, and `download` outline SVGs in `icons/` are from `@solar-icons/static` version 2.3.3. Icons are by [480 Design](https://www.figma.com/community/file/1166831539721848736) and are licensed under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/). The icon SVG files are used with their original paths and names; the application sets only their rendered size.

Attribution: Solar Icons by 480 Design, CC BY 4.0.

## Tesseract.js and English OCR model

Tesseract.js 7.0.0 and tesseract.js-core 7.0.0 are used for optional in-browser image OCR. Both are distributed under Apache-2.0; their license texts are included in `site/vendor/licenses/`. The self-hosted `eng.traineddata` model is from [tesseract-ocr/tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast), Apache-2.0, pinned to commit `87416418657359cb625c412a48b6e1d6d41c29bd`. SHA-256: `7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2`.

## PDF.js

PDF.js 6.5.438 (`pdfjs-dist`) provides optional browser-side PDF text extraction and page rendering under Apache-2.0. Its license text is included in `site/vendor/licenses/`. Only local application assets are used; no CDN or remote worker is configured.

## SheetJS Community Edition

SheetJS CE 0.20.3 is loaded only when an `.xlsx` workbook is selected. Its self-hosted browser build is distributed under Apache-2.0. The license text is included in `site/vendor/licenses/xlsx-LICENSE.txt`. The workbook is parsed in a temporary browser worker; workbook content is not sent to a service.

Attribution: SheetJS Community Edition — https://sheetjs.com/; Copyright © 2012-present SheetJS LLC.
