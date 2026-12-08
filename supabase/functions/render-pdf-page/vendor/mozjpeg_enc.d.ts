// Narrow types for the vendored mozjpeg encoder (vendor/mozjpeg_enc.js, from
// @jsquash/jpeg 1.6.0). Mirrors its own codec/enc/mozjpeg_enc.d.ts.

export interface MozJpegEncodeOptions {
  quality: number;
  baseline: boolean;
  arithmetic: boolean;
  progressive: boolean;
  optimize_coding: boolean;
  smoothing: number;
  /** 1 grayscale, 2 RGB, 3 YCbCr */
  color_space: number;
  quant_table: number;
  trellis_multipass: boolean;
  trellis_opt_zero: boolean;
  trellis_opt_table: boolean;
  trellis_loops: number;
  auto_subsample: boolean;
  chroma_subsample: number;
  separate_chroma_quality: boolean;
  chroma_quality: number;
}

export interface MozJpegModule {
  encode(data: Uint8Array, width: number, height: number, options: MozJpegEncodeOptions): Uint8Array;
}

export interface MozJpegModuleOptions {
  wasmBinary: Uint8Array;
  locateFile: (path: string) => string;
  noInitialRun: boolean;
}

declare function moduleFactory(options: MozJpegModuleOptions): Promise<MozJpegModule>;
export default moduleFactory;
