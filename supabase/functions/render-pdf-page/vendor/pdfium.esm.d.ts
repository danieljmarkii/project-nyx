// Narrow types for the vendored PDFium glue (vendor/pdfium.esm.js, from @hyzyla/pdfium
// 3.0.1). Only what pdfPages.ts calls is declared, so a call outside this list is a type
// error rather than an `any`. Every function is PDFium's C API exported straight from the
// WASM: pointers and handles are numbers into the module's linear memory.

export interface PdfiumModule {
  HEAPU8: Uint8Array;
  wasmExports: { malloc(size: number): number; free(ptr: number): void };

  _FPDF_InitLibrary(): void;
  _FPDF_LoadMemDocument(dataPtr: number, size: number, passwordPtr: number): number;
  _FPDF_GetLastError(): number;
  _FPDF_GetPageCount(doc: number): number;
  _FPDF_CloseDocument(doc: number): void;
  _FPDFDoc_GetAttachmentCount(doc: number): number;
  _FPDF_GetFormType(doc: number): number;

  _FPDF_LoadPage(doc: number, index: number): number;
  _FPDF_ClosePage(page: number): void;
  _FPDF_GetPageWidthF(page: number): number;
  _FPDF_GetPageHeightF(page: number): number;

  _FPDFBitmap_CreateEx(width: number, height: number, format: number, firstScan: number, stride: number): number;
  _FPDFBitmap_FillRect(bitmap: number, left: number, top: number, width: number, height: number, color: number): number;
  _FPDFBitmap_Destroy(bitmap: number): void;
  _FPDF_RenderPageBitmap(
    bitmap: number, page: number, startX: number, startY: number, sizeX: number, sizeY: number, rotate: number, flags: number,
  ): void;

  _FPDFDOC_InitFormFillEnvironment(doc: number, formInfo: number): number;
  _FPDFDOC_ExitFormFillEnvironment(form: number): void;
  _FORM_OnAfterLoadPage(page: number, form: number): void;
  _FORM_OnBeforeClosePage(page: number, form: number): void;
  _FPDF_FFLDraw(
    form: number, bitmap: number, page: number, startX: number, startY: number, sizeX: number, sizeY: number, rotate: number,
    flags: number,
  ): void;

  _FPDFText_LoadPage(page: number): number;
  _FPDFText_CountChars(textPage: number): number;
  _FPDFText_GetLooseCharBox(textPage: number, index: number, rectPtr: number): number;
  _FPDFText_ClosePage(textPage: number): void;

  _FPDFPage_GetAnnotCount(page: number): number;
  _FPDFPage_GetAnnot(page: number, index: number): number;
  _FPDFPage_CloseAnnot(annot: number): void;
  _FPDFAnnot_GetSubtype(annot: number): number;
  _FPDFAnnot_GetStringValue(annot: number, keyPtr: number, buffer: number, bufferLength: number): number;
  _FPDFAnnot_HasKey(annot: number, keyPtr: number): number;
  _FPDFAnnot_GetFormFieldType(form: number, annot: number): number;
  _FPDFAnnot_GetFormFieldValue(form: number, annot: number, buffer: number, bufferLength: number): number;
  _FPDFAnnot_GetLinkedAnnot(annot: number, keyPtr: number): number;
}

export interface PdfiumModuleOptions {
  wasmBinary: Uint8Array;
  locateFile: (path: string) => string;
}

export function PDFiumModule(options: PdfiumModuleOptions): Promise<PdfiumModule>;
