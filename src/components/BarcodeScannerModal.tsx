import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Flashlight,
  Loader2,
  RefreshCw,
  Search,
  SwitchCamera,
  X,
} from 'lucide-react';
import {
  prepareZXingModule,
  readBarcodes,
  type ReadInputBarcodeFormat,
  type ReaderOptions,
} from 'zxing-wasm/reader';
import zxingReaderWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import {
  extractBarcodeDigitsFromPhoto,
  isValidRetailBarcode,
} from '../services/nutrition';
import { useModalBackHandler } from '../utils/backStack';
import { playLogConfirmCue, triggerHaptic } from '../utils/feedback';

interface BarcodeScannerModalProps {
  open: boolean;
  geminiApiKey?: string;
  soundEnabled?: boolean;
  hapticsEnabled: boolean;
  onClose: () => void;
  onDetected: (barcode: string) => void;
}

interface NativeDetectedBarcode {
  rawValue?: string;
  format?: string;
}

interface NativeBarcodeDetectorInstance {
  detect(source: ImageBitmapSource): Promise<NativeDetectedBarcode[]>;
}

interface NativeBarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): NativeBarcodeDetectorInstance;
  getSupportedFormats?: () => Promise<string[]>;
}

interface ExtendedTrackCapabilities extends MediaTrackCapabilities {
  zoom?: { min: number; max: number; step?: number };
  torch?: boolean;
  focusMode?: string[];
  exposureMode?: string[];
  whiteBalanceMode?: string[];
}

const DESIRED_NATIVE_FORMATS = [
  'upc_a',
  'upc_e',
  'ean_13',
  'ean_8',
  'code_128',
  'code_39',
  'itf',
];

const ZXING_FOOD_FORMATS: ReadInputBarcodeFormat[] = [
  'UPCA',
  'UPCE',
  'EAN13',
  'EAN8',
  'Code128',
  'Code39',
  'ITF',
];

const ZOOM_PRESET_CANDIDATES = [1, 1.5, 2, 3] as const;

let zxingModuleConfigured = false;
function ensureZXingReady(): void {
  if (zxingModuleConfigured) return;
  zxingModuleConfigured = true;
  const p = prepareZXingModule({
    overrides: {
      locateFile: (path: string, prefix: string) =>
        path.endsWith('.wasm') ? zxingReaderWasmUrl : `${prefix}${path}`,
    },
    fireImmediately: true,
  });
  void p.catch(() => {
    zxingModuleConfigured = false;
  });
}

async function createNativeBarcodeDetector(): Promise<NativeBarcodeDetectorInstance | null> {
  if (typeof window === 'undefined') return null;
  const Ctor = (
    window as unknown as { BarcodeDetector?: NativeBarcodeDetectorConstructor }
  ).BarcodeDetector;
  if (!Ctor) return null;

  try {
    if (typeof Ctor.getSupportedFormats === 'function') {
      const supported = await Ctor.getSupportedFormats();
      const filtered = DESIRED_NATIVE_FORMATS.filter((f) => supported.includes(f));
      if (filtered.length === 0) return null;
      return new Ctor({ formats: filtered });
    }
    return new Ctor({ formats: DESIRED_NATIVE_FORMATS });
  } catch {
    return null;
  }
}

async function loadImageElement(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not decode captured image.'));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

function extractImageDataAtScale(
  img: HTMLImageElement,
  maxDimension: number,
  centerCrop = false
): ImageData | null {
  const srcX = centerCrop ? Math.round(img.naturalWidth * 0.1) : 0;
  const srcY = centerCrop ? Math.round(img.naturalHeight * 0.18) : 0;
  const srcW = centerCrop ? Math.round(img.naturalWidth * 0.8) : img.naturalWidth;
  const srcH = centerCrop ? Math.round(img.naturalHeight * 0.64) : img.naturalHeight;
  if (srcW <= 0 || srcH <= 0) return null;

  let dstW = srcW;
  let dstH = srcH;
  if (dstW > maxDimension || dstH > maxDimension) {
    if (dstW >= dstH) {
      dstH = Math.max(1, Math.round((dstH * maxDimension) / dstW));
      dstW = maxDimension;
    } else {
      dstW = Math.max(1, Math.round((dstW * maxDimension) / dstH));
      dstH = maxDimension;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = dstW;
  canvas.height = dstH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, dstW, dstH);
  return ctx.getImageData(0, 0, dstW, dstH);
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  open,
  geminiApiKey = '',
  soundEnabled = true,
  hapticsEnabled,
  onClose,
  onDetected,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const snapInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState('');
  const [isAnalyzingPhoto, setIsAnalyzingPhoto] = useState(false);
  const [photoFeedback, setPhotoFeedback] = useState<string | null>(null);

  // Camera hardware controls (Zoom, Torch, Multi-Lens Switcher, Tap-to-Focus)
  const [zoomPresets, setZoomPresets] = useState<number[]>([]);
  const [activeZoom, setActiveZoom] = useState<number>(1);
  const [supportsTorch, setSupportsTorch] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [rearCameras, setRearCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [focusRipple, setFocusRipple] = useState<{ x: number; y: number; id: number } | null>(
    null
  );

  const detectedRef = useRef(false);
  const candidateRef = useRef<{ digits: string; count: number }>({ digits: '', count: 0 });
  const onDetectedRef = useRef(onDetected);
  const soundEnabledRef = useRef(soundEnabled);
  const hapticsEnabledRef = useRef(hapticsEnabled);

  useEffect(() => {
    onDetectedRef.current = onDetected;
    soundEnabledRef.current = soundEnabled;
    hapticsEnabledRef.current = hapticsEnabled;
  }, [onDetected, soundEnabled, hapticsEnabled]);

  useModalBackHandler(open, onClose);

  const stopActiveStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      streamRef.current = null;
    }
    trackRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const acceptCandidate = useCallback((rawText: string, singleShotPhoto = false): boolean => {
    if (detectedRef.current) return true;
    const digits = rawText.replace(/\D/g, '');
    if (digits.length < 6 || digits.length > 14) return false;

    const isStandardGtinLen = [8, 12, 13, 14].includes(digits.length);
    const passesRetailCheck = isValidRetailBarcode(digits);

    if (singleShotPhoto) {
      if (isStandardGtinLen && !passesRetailCheck) return false;
    } else if (isStandardGtinLen && passesRetailCheck) {
      // Hardware Modulo-10 / UPC-E check digit verified -> accept immediately!
    } else {
      // Non-GTIN store code or proprietary barcode without standard check digit -> confirm across consecutive frames
      const requiredFrames = isStandardGtinLen ? 3 : 2;
      if (candidateRef.current.digits === digits) {
        candidateRef.current.count += 1;
      } else {
        candidateRef.current = { digits, count: 1 };
      }
      if (candidateRef.current.count < requiredFrames) {
        return false;
      }
    }

    detectedRef.current = true;
    playLogConfirmCue(soundEnabledRef.current, hapticsEnabledRef.current);
    onDetectedRef.current(digits);
    return true;
  }, []);

  const applyTrackZoom = useCallback(async (zoomValue: number) => {
    const track = trackRef.current;
    if (!track) return;
    try {
      await track.applyConstraints({
        advanced: [{ zoom: zoomValue } as MediaTrackConstraintSet],
      });
      setActiveZoom(zoomValue);
    } catch {
      // Ignore unsupported zoom constraint
    }
  }, []);

  const handleToggleTorch = async () => {
    const track = trackRef.current;
    if (!track || !supportsTorch) return;
    const next = !torchOn;
    triggerHaptic(10, hapticsEnabled);
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      // Ignore torch failures on unsupported lenses
    }
  };

  const handleSwitchLens = () => {
    if (rearCameras.length < 2) return;
    triggerHaptic(12, hapticsEnabled);
    const currentIdx = rearCameras.findIndex((d) => d.deviceId === selectedDeviceId);
    const nextCam = rearCameras[(currentIdx + 1) % rearCameras.length];
    if (nextCam) {
      setSelectedDeviceId(nextCam.deviceId);
    }
  };

  const handleTapVideoRefocus = async (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setFocusRipple({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      id: Date.now(),
    });

    const track = trackRef.current;
    if (!track) return;
    const caps = (track.getCapabilities?.() ?? {}) as ExtendedTrackCapabilities;
    if (!Array.isArray(caps.focusMode)) return;

    try {
      if (caps.focusMode.includes('single-shot') && caps.focusMode.includes('continuous')) {
        await track.applyConstraints({
          advanced: [{ focusMode: 'single-shot' } as MediaTrackConstraintSet],
        });
        window.setTimeout(() => {
          if (trackRef.current === track) {
            void track
              .applyConstraints({
                advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
              })
              .catch(() => {});
          }
        }, 220);
      } else if (caps.focusMode.includes('continuous')) {
        await track.applyConstraints({
          advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
        });
      }
    } catch {
      // Ignore focus nudge errors
    }
  };

  // Start high-res 1080p stream + parallel Native ML Kit BarcodeDetector + C++ ZXing WASM scanners
  useEffect(() => {
    if (!open) {
      stopActiveStream();
      return;
    }

    ensureZXingReady();
    detectedRef.current = false;
    candidateRef.current = { digits: '', count: 0 };
    setCameraReady(false);
    setCameraError(null);
    setPhotoFeedback(null);
    setTorchOn(false);

    let cancelled = false;
    let nativeTimer: number | null = null;
    let wasmTimer: number | null = null;

    const acquireHighResStream = async (deviceId: string): Promise<MediaStream> => {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Camera access is not supported in this browser.');
      }

      const targetConstraint: MediaTrackConstraints = deviceId
        ? { deviceId: { exact: deviceId } }
        : { facingMode: { ideal: 'environment' } };

      const attempts: MediaStreamConstraints[] = [
        {
          video: {
            ...targetConstraint,
            width: { ideal: 1920, min: 1280 },
            height: { ideal: 1080, min: 720 },
          },
          audio: false,
        },
        {
          video: {
            ...targetConstraint,
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        },
        {
          video: deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'environment' },
          audio: false,
        },
      ];

      let lastErr: unknown = null;
      for (const constraints of attempts) {
        try {
          return await navigator.mediaDevices.getUserMedia(constraints);
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr instanceof Error
        ? lastErr
        : new Error('Camera permission denied or rear camera unavailable.');
    };

    const bootScanner = async () => {
      try {
        stopActiveStream();
        const stream = await acquireHighResStream(selectedDeviceId);
        if (cancelled) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }

        streamRef.current = stream;
        const track = stream.getVideoTracks()[0] ?? null;
        trackRef.current = track;

        const videoEl = videoRef.current;
        if (!videoEl) return;
        videoEl.srcObject = stream;
        await videoEl.play().catch(() => {});
        if (cancelled) return;

        setCameraReady(true);

        // Enumerate rear cameras (allows switching to Ultra-Wide Macro lens on multi-lens phones)
        if (navigator.mediaDevices?.enumerateDevices) {
          try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            if (!cancelled) {
              const videoInputs = devices.filter((d) => d.kind === 'videoinput');
              const backCams = videoInputs.filter(
                (d) => !/front|user|selfie|facetime/i.test(d.label)
              );
              const usableCams = backCams.length > 0 ? backCams : videoInputs;
              setRearCameras(usableCams);
              const activeTrackId = track?.getSettings?.().deviceId;
              if (activeTrackId && !selectedDeviceId) {
                setSelectedDeviceId(activeTrackId);
              }
            }
          } catch {
            // Ignore device enumeration failures
          }
        }

        // Configure continuous autofocus, torch availability, and smart 1.5x flagship focus zoom
        if (track) {
          const caps = (track.getCapabilities?.() ?? {}) as ExtendedTrackCapabilities;

          if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
            void track
              .applyConstraints({
                advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
              })
              .catch(() => {});
          }
          if (Array.isArray(caps.exposureMode) && caps.exposureMode.includes('continuous')) {
            void track
              .applyConstraints({
                advanced: [{ exposureMode: 'continuous' } as MediaTrackConstraintSet],
              })
              .catch(() => {});
          }

          setSupportsTorch(Boolean(caps.torch));

          if (caps.zoom && typeof caps.zoom.max === 'number' && caps.zoom.max > caps.zoom.min) {
            const minZ = caps.zoom.min;
            const maxZ = caps.zoom.max;
            const presets = ZOOM_PRESET_CANDIDATES.filter(
              (z) => z >= minZ - 0.01 && z <= maxZ + 0.01
            );
            setZoomPresets(presets);

            // On large-sensor 1x phone cameras (like S23 Ultra), 1.5x zoom lets the user hold
            // packages 10-14 inches away inside the lens's razor-sharp focus range!
            const isUltraWideOrMacro = /ultra|macro|0\.5|0\.6/i.test(track.label || '');
            const currentZ =
              (track.getSettings?.() as MediaTrackSettings & { zoom?: number })?.zoom ?? 1;
            if (!isUltraWideOrMacro && minZ <= 1.5 && maxZ >= 1.5) {
              void applyTrackZoom(1.5);
            } else {
              setActiveZoom(Math.round(currentZ * 10) / 10);
            }
          } else {
            setZoomPresets([]);
            setActiveZoom(1);
          }
        }

        // Engine 1: Native Hardware / Google Play Services ML Kit BarcodeDetector (when available)
        const nativeDetector = await createNativeBarcodeDetector();
        if (nativeDetector && !cancelled) {
          const runNativeTick = async () => {
            if (cancelled || detectedRef.current) return;
            const v = videoRef.current;
            if (v && v.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && v.videoWidth > 0) {
              try {
                const hits = await nativeDetector.detect(v);
                for (const hit of hits) {
                  if (hit.rawValue && acceptCandidate(hit.rawValue)) {
                    return;
                  }
                }
              } catch {
                // Ignore transient frame errors
              }
            }
            if (!cancelled && !detectedRef.current) {
              nativeTimer = window.setTimeout(() => void runNativeTick(), 65);
            }
          };
          void runNativeTick();
        }

        // Engine 2: Compiled C++ ZXing-WASM (runs full-res center crop + glare-resistant + full-frame rotated passes)
        const offscreen = document.createElement('canvas');
        const ctx = offscreen.getContext('2d', { willReadFrequently: true });
        let passIndex = 0;

        const runWasmTick = async () => {
          if (cancelled || detectedRef.current) return;
          const v = videoRef.current;
          if (ctx && v && v.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && v.videoWidth > 0) {
            const vw = v.videoWidth;
            const vh = v.videoHeight;
            const mode = passIndex % 3;
            passIndex += 1;

            // Passes 0 & 1 keep 1:1 native 1080p pixels across the center barcode zone;
            // Pass 2 scans the entire wide frame so off-center or vertical barcodes still catch.
            const sx = mode === 2 ? 0 : Math.round(vw * 0.07);
            const sy = mode === 2 ? 0 : Math.round(vh * 0.2);
            const sw = mode === 2 ? vw : Math.round(vw * 0.86);
            const sh = mode === 2 ? vh : Math.round(vh * 0.6);

            const maxW = mode === 2 ? 1152 : 1440;
            const scale = sw > maxW ? maxW / sw : 1;
            const dw = Math.max(64, Math.round(sw * scale));
            const dh = Math.max(64, Math.round(sh * scale));

            if (offscreen.width !== dw) offscreen.width = dw;
            if (offscreen.height !== dh) offscreen.height = dh;

            try {
              ctx.drawImage(v, sx, sy, sw, sh, 0, 0, dw, dh);
              const imageData = ctx.getImageData(0, 0, dw, dh);
              const opts: ReaderOptions = {
                formats: ZXING_FOOD_FORMATS,
                tryHarder: true,
                tryRotate: true,
                tryInvert: true,
                tryDownscale: true,
                binarizer: mode === 1 ? 'GlobalHistogram' : 'LocalAverage',
                minLineCount: 2,
                maxNumberOfSymbols: 3,
              };
              const results = await readBarcodes(imageData, opts);
              for (const r of results) {
                if (r.isValid && r.text && acceptCandidate(r.text)) {
                  return;
                }
              }
            } catch {
              // Ignore transient WASM/canvas frame errors
            }
          }

          if (!cancelled && !detectedRef.current) {
            wasmTimer = window.setTimeout(() => void runWasmTick(), 95);
          }
        };

        void runWasmTick();
      } catch (err) {
        if (!cancelled) {
          const msg =
            err instanceof Error
              ? err.message
              : 'Camera permission denied or no rear camera available.';
          setCameraError(msg);
        }
      }
    };

    void bootScanner();

    return () => {
      cancelled = true;
      if (nativeTimer !== null) window.clearTimeout(nativeTimer);
      if (wasmTimer !== null) window.clearTimeout(wasmTimer);
      stopActiveStream();
    };
  }, [open, selectedDeviceId, acceptCandidate, applyTrackZoom, stopActiveStream]);

  if (!open) return null;

  // Native Phone Camera Still-Photo Decode (uses full hardware autofocus / macro lens)
  const handleSnapBarcodePhoto = async (file: File | undefined) => {
    if (!file || detectedRef.current) return;
    setIsAnalyzingPhoto(true);
    setPhotoFeedback(null);

    try {
      ensureZXingReady();

      // 1. Direct C++ ZXing file decode
      const baseOpts: ReaderOptions = {
        formats: ZXING_FOOD_FORMATS,
        tryHarder: true,
        tryRotate: true,
        tryInvert: true,
        tryDownscale: true,
        minLineCount: 2,
        maxNumberOfSymbols: 4,
      };

      try {
        const directHits = await readBarcodes(file, baseOpts);
        for (const h of directHits) {
          if (h.isValid && h.text && acceptCandidate(h.text, true)) return;
        }
      } catch {
        // Continue to multi-scale image passes
      }

      // 2. Multi-scale + Native BarcodeDetector + GlobalHistogram passes
      const img = await loadImageElement(file);
      const nativeDetector = await createNativeBarcodeDetector();
      if (nativeDetector) {
        try {
          const nativeHits = await nativeDetector.detect(img);
          for (const h of nativeHits) {
            if (h.rawValue && acceptCandidate(h.rawValue, true)) return;
          }
        } catch {
          // Continue to canvas passes
        }
      }

      const passes: Array<{ size: number; crop: boolean; binarizer: 'LocalAverage' | 'GlobalHistogram' }> = [
        { size: 2000, crop: false, binarizer: 'LocalAverage' },
        { size: 1600, crop: true, binarizer: 'LocalAverage' },
        { size: 1600, crop: false, binarizer: 'GlobalHistogram' },
        { size: 1100, crop: false, binarizer: 'LocalAverage' },
      ];

      for (const pass of passes) {
        const imgData = extractImageDataAtScale(img, pass.size, pass.crop);
        if (!imgData) continue;
        const hits = await readBarcodes(imgData, {
          ...baseOpts,
          binarizer: pass.binarizer,
        });
        for (const h of hits) {
          if (h.isValid && h.text && acceptCandidate(h.text, true)) return;
        }
      }

      // 3. Optional AI printed-digits fallback if Gemini key is configured
      if (geminiApiKey.trim()) {
        const aiDigits = await extractBarcodeDigitsFromPhoto(geminiApiKey, file);
        if (aiDigits && acceptCandidate(aiDigits, true)) {
          return;
        }
      }

      setPhotoFeedback(
        'Could not spot clear barcode bars in that photo — try holding 10–12 inches back in bright light, or type the digits below.'
      );
    } catch {
      setPhotoFeedback('Could not read that photo — please retry or type the barcode digits below.');
    } finally {
      setIsAnalyzingPhoto(false);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const digits = manualCode.replace(/\D/g, '');
    if (digits.length < 6) return;
    triggerHaptic(20, hapticsEnabled);
    onDetected(digits);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/85 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Scan Food Barcode"
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up pb-safe flex w-full max-w-lg flex-col rounded-t-3xl border border-zinc-800 bg-zinc-900 shadow-2xl sm:rounded-3xl"
      >
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
              <Camera className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-white">Scan Food Barcode</h2>
              <p className="text-xs text-zinc-400">
                Hold 8–12 in away · tap screen to focus or use 2× zoom
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Barcode Scanner"
            className="flex h-[44px] w-[44px] items-center justify-center rounded-xl bg-zinc-800 text-zinc-300 transition active:scale-95"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-3.5 p-4">
          {/* High-Res 1080p Camera Viewfinder */}
          <div
            onClick={(e) => void handleTapVideoRefocus(e)}
            className="relative aspect-[4/3] max-h-[300px] w-full cursor-pointer overflow-hidden rounded-2xl border border-zinc-800 bg-black"
          >
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="h-full w-full object-cover"
            />

            {/* Loading state before stream starts */}
            {!cameraReady && !cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-zinc-950/90 text-xs text-zinc-300">
                <RefreshCw className="h-5 w-5 animate-spin text-emerald-400" />
                <span>Starting HD barcode camera...</span>
              </div>
            )}

            {/* Target Reticle Overlay */}
            {cameraReady && !cameraError && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="relative h-[56%] w-[82%] rounded-2xl border-2 border-emerald-400/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.38)]">
                  <div className="absolute inset-x-3 top-1/2 h-0.5 -translate-y-1/2 bg-emerald-400/65 shadow-[0_0_8px_rgba(16,185,129,0.9)]" />
                </div>
              </div>
            )}

            {/* Tap-to-Focus Pulse Ring */}
            {focusRipple && (
              <span
                key={focusRipple.id}
                style={{ left: focusRipple.x - 22, top: focusRipple.y - 22 }}
                className="pointer-events-none absolute h-11 w-11 animate-ping rounded-full border-2 border-emerald-400/90"
              />
            )}

            {/* Top-Right Hardware Controls: Torch & Multi-Lens Switcher */}
            {cameraReady && !cameraError && (supportsTorch || rearCameras.length > 1) && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-2.5 top-2.5 flex items-center gap-1.5"
              >
                {rearCameras.length > 1 && (
                  <button
                    type="button"
                    onClick={handleSwitchLens}
                    title="Switch rear camera lens (e.g. Ultra-Wide Macro vs Main)"
                    className="flex h-9 items-center gap-1 rounded-full border border-zinc-700/90 bg-zinc-950/85 px-2.5 text-[11px] font-extrabold text-zinc-100 backdrop-blur-xs transition active:scale-95"
                  >
                    <SwitchCamera className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Lens</span>
                  </button>
                )}
                {supportsTorch && (
                  <button
                    type="button"
                    onClick={() => void handleToggleTorch()}
                    aria-label={torchOn ? 'Turn flashlight off' : 'Turn flashlight on'}
                    className={`flex h-9 w-9 items-center justify-center rounded-full border backdrop-blur-xs transition active:scale-95 ${
                      torchOn
                        ? 'border-amber-400 bg-amber-400 text-zinc-950'
                        : 'border-zinc-700/90 bg-zinc-950/85 text-zinc-200'
                    }`}
                  >
                    <Flashlight className="h-4 w-4" />
                  </button>
                )}
              </div>
            )}

            {/* Bottom Hardware Zoom Presets (1x / 1.5x / 2x / 3x) */}
            {cameraReady && !cameraError && zoomPresets.length > 1 && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute bottom-2.5 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-zinc-700/80 bg-zinc-950/85 p-1 backdrop-blur-xs"
              >
                {zoomPresets.map((z) => {
                  const isSelected = Math.abs(activeZoom - z) < 0.2;
                  return (
                    <button
                      key={z}
                      type="button"
                      onClick={() => {
                        triggerHaptic(8, hapticsEnabled);
                        void applyTrackZoom(z);
                      }}
                      className={`min-w-[38px] rounded-full px-2 py-1 text-[11px] font-extrabold tabular-nums transition active:scale-95 ${
                        isSelected
                          ? 'bg-emerald-500 text-zinc-950'
                          : 'text-zinc-300 hover:text-white'
                      }`}
                    >
                      {z}×
                    </button>
                  );
                })}
              </div>
            )}

            {cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-zinc-950/95 p-4 text-center text-xs text-amber-300">
                <p className="font-bold">Live camera unavailable</p>
                <p className="mt-1 text-amber-200/80">{cameraError}</p>
                <p className="mt-2 text-zinc-400">
                  Use Snap Barcode Photo or type the barcode digits below.
                </p>
              </div>
            )}
          </div>

          {/* Native Camera Still-Photo Fallback (uses phone's full laser/macro autofocus) */}
          <input
            ref={snapInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              void handleSnapBarcodePhoto(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={isAnalyzingPhoto}
            onClick={() => snapInputRef.current?.click()}
            className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800/85 px-3 text-xs font-extrabold text-zinc-100 transition hover:bg-zinc-800 active:scale-[0.99] disabled:opacity-55"
          >
            {isAnalyzingPhoto ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                <span>Reading barcode from photo...</span>
              </>
            ) : (
              <>
                <Camera className="h-4 w-4 text-emerald-400" />
                <span>Tiny or glossy label? Snap Barcode Photo</span>
              </>
            )}
          </button>

          {photoFeedback && (
            <p className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              {photoFeedback}
            </p>
          )}

          {/* Manual Barcode Fallback */}
          <form onSubmit={handleManualSubmit} className="flex gap-2">
            <input
              type="text"
              inputMode="numeric"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Or type barcode digits (e.g. 856312002696)"
              className="min-h-[48px] min-w-0 flex-1 rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 text-sm font-semibold tabular-nums text-white placeholder:font-normal placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={manualCode.replace(/\D/g, '').length < 6}
              className="flex min-h-[48px] shrink-0 items-center gap-1.5 rounded-xl bg-emerald-500 px-4 text-sm font-extrabold text-zinc-950 transition active:scale-95 disabled:bg-zinc-800 disabled:text-zinc-500"
            >
              <Search className="h-4 w-4" />
              <span>Look Up</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
