import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { Camera, Check, Layers, Loader2, Minus, Plus, Search, Trash2, X } from 'lucide-react';
import { isValidRetailBarcode, lookupBarcode } from '../services/nutrition';
import type { BarcodeProduct } from '../types';
import { useModalBackHandler } from '../utils/backStack';
import { playLogConfirmCue, triggerHaptic } from '../utils/feedback';

export interface ScannedBarcodeItem {
  barcode: string;
  count: number;
  product: BarcodeProduct | null;
  status: 'loading' | 'found' | 'missing';
}

interface BarcodeScannerModalProps {
  open: boolean;
  soundEnabled?: boolean;
  hapticsEnabled: boolean;
  existingBatchCount?: number;
  onClose: () => void;
  onDetected: (barcode: string) => void;
  onBatchComplete?: (items: ScannedBarcodeItem[]) => void;
}

const FOOD_BARCODE_FORMATS = [
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
];

const SAME_BARCODE_COOLDOWN_MS = 2500;

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  open,
  soundEnabled = true,
  hapticsEnabled,
  existingBatchCount = 0,
  onClose,
  onDetected,
  onBatchComplete,
}) => {
  const reactId = useId();
  const scannerElemId = `liftlog-barcode-${reactId.replace(/:/g, '')}`;
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState('');
  const [continuousMode, setContinuousMode] = useState<boolean>(true);
  const [scannedItems, setScannedItems] = useState<ScannedBarcodeItem[]>([]);
  const [scanFlashText, setScanFlashText] = useState<string | null>(null);

  const detectedSingleRef = useRef(false);
  const continuousModeRef = useRef(continuousMode);
  const candidateRef = useRef<{ digits: string; count: number }>({ digits: '', count: 0 });
  const cooldownMapRef = useRef<Record<string, number>>({});
  const flashTimerRef = useRef<number | null>(null);

  useEffect(() => {
    continuousModeRef.current = continuousMode;
  }, [continuousMode]);

  useModalBackHandler(open, onClose);

  const showScanFlash = useCallback((label: string) => {
    if (flashTimerRef.current) {
      window.clearTimeout(flashTimerRef.current);
    }
    setScanFlashText(label);
    flashTimerRef.current = window.setTimeout(() => {
      setScanFlashText(null);
      flashTimerRef.current = null;
    }, 1300);
  }, []);

  const addBarcodeToBatch = useCallback(
    (digits: string) => {
      playLogConfirmCue(soundEnabled, hapticsEnabled);

      let isNewBarcode = false;
      setScannedItems((prev) => {
        const existingIdx = prev.findIndex((item) => item.barcode === digits);
        if (existingIdx >= 0) {
          const updated = [...prev];
          const nextCount = updated[existingIdx].count + 1;
          updated[existingIdx] = { ...updated[existingIdx], count: nextCount };
          const displayName = updated[existingIdx].product?.name || `Barcode ${digits}`;
          showScanFlash(`${displayName} (${nextCount}×)`);
          return updated;
        }

        isNewBarcode = true;
        showScanFlash(`Scanned ${digits} — ready for next item`);
        return [
          ...prev,
          {
            barcode: digits,
            count: 1,
            product: null,
            status: 'loading',
          },
        ];
      });

      if (!isNewBarcode) return;

      void lookupBarcode(digits)
        .then((found) => {
          setScannedItems((prev) =>
            prev.map((item) => {
              if (item.barcode !== digits) return item;
              if (!found || found.missingNutrition) {
                return {
                  ...item,
                  product: found,
                  status: 'missing',
                };
              }
              return {
                ...item,
                product: found,
                status: 'found',
              };
            })
          );
          if (found && !found.missingNutrition) {
            showScanFlash(`✓ ${found.brand ? `${found.brand} ` : ''}${found.name}`);
          }
        })
        .catch(() => {
          setScannedItems((prev) =>
            prev.map((item) =>
              item.barcode === digits ? { ...item, product: null, status: 'missing' } : item
            )
          );
        });
    },
    [hapticsEnabled, showScanFlash, soundEnabled]
  );

  useEffect(() => {
    if (!open) return;

    detectedSingleRef.current = false;
    candidateRef.current = { digits: '', count: 0 };
    cooldownMapRef.current = {};
    setScannedItems([]);
    setScanFlashText(null);
    setContinuousMode(true);
    setCameraError(null);
    let cancelled = false;
    let qrInstance: Html5Qrcode | null = null;

    const start = async () => {
      try {
        qrInstance = new Html5Qrcode(scannerElemId, {
          formatsToSupport: FOOD_BARCODE_FORMATS,
          verbose: false,
        });

        await qrInstance.start(
          { facingMode: 'environment' },
          {
            fps: 12,
            qrbox: { width: 260, height: 120 },
            aspectRatio: 1.333,
          },
          (decodedText) => {
            if (cancelled) return;
            const digits = decodedText.replace(/\D/g, '');
            if (digits.length < 6 || !isValidRetailBarcode(digits)) return;

            // Require 2 consecutive matching frames to reject 1D motion-blur misreads
            if (candidateRef.current.digits === digits) {
              candidateRef.current.count += 1;
            } else {
              candidateRef.current = { digits, count: 1 };
            }
            if (candidateRef.current.count < 2) return;

            if (!continuousModeRef.current || !onBatchComplete) {
              if (detectedSingleRef.current) return;
              detectedSingleRef.current = true;
              triggerHaptic(30, hapticsEnabled);
              onDetected(digits);
              return;
            }

            // Continuous Multi-Scan mode: prevent accidental rapid duplicate reads of same package
            const now = Date.now();
            const lastAt = cooldownMapRef.current[digits] ?? 0;
            if (now - lastAt < SAME_BARCODE_COOLDOWN_MS) {
              return;
            }
            cooldownMapRef.current[digits] = now;
            candidateRef.current = { digits: '', count: 0 };
            addBarcodeToBatch(digits);
          },
          () => {
            // Ignore per-frame decode misses
          }
        );

        if (cancelled && qrInstance) {
          const inst = qrInstance;
          qrInstance = null;
          try {
            if (inst.isScanning) {
              await inst.stop();
            }
            inst.clear();
          } catch {
            // Ignore cleanup errors
          }
        }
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

    void start();

    return () => {
      cancelled = true;
      if (flashTimerRef.current) {
        window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
      if (qrInstance) {
        const inst = qrInstance;
        qrInstance = null;
        try {
          if (inst.isScanning) {
            void inst
              .stop()
              .then(() => inst.clear())
              .catch(() => {});
          } else {
            inst.clear();
          }
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, [open, scannerElemId, hapticsEnabled, onDetected, onBatchComplete, addBarcodeToBatch]);

  if (!open) return null;

  const isLoadingAny = scannedItems.some((i) => i.status === 'loading');

  const totalBatchCalories = scannedItems.reduce((sum, item) => {
    const base = item.product?.perServing ?? item.product?.per100g;
    return sum + (base ? Math.round(base.calories * item.count) : 0);
  }, 0);

  const totalBatchProtein = scannedItems.reduce((sum, item) => {
    const base = item.product?.perServing ?? item.product?.per100g;
    return sum + (base ? Math.round(base.protein * item.count * 10) / 10 : 0);
  }, 0);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const digits = manualCode.replace(/\D/g, '');
    if (digits.length < 6) return;
    setManualCode('');
    if (continuousMode && onBatchComplete) {
      cooldownMapRef.current[digits] = Date.now();
      addBarcodeToBatch(digits);
    } else {
      triggerHaptic(20, hapticsEnabled);
      onDetected(digits);
    }
  };

  const handleAdjustCount = (barcode: string, delta: number) => {
    triggerHaptic(8, hapticsEnabled);
    setScannedItems((prev) =>
      prev
        .map((item) =>
          item.barcode === barcode
            ? { ...item, count: Math.round((item.count + delta) * 100) / 100 }
            : item
        )
        .filter((item) => item.count > 0)
    );
  };

  const handleRemoveScanned = (barcode: string) => {
    triggerHaptic(10, hapticsEnabled);
    delete cooldownMapRef.current[barcode];
    setScannedItems((prev) => prev.filter((item) => item.barcode !== barcode));
  };

  const handleFinishBatch = () => {
    if (scannedItems.length === 0 || isLoadingAny) return;
    triggerHaptic(20, hapticsEnabled);
    if (onBatchComplete) {
      onBatchComplete(scannedItems);
    } else {
      onDetected(scannedItems[0].barcode);
    }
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
        className="animate-sheet-up pb-safe flex max-h-[94dvh] w-full max-w-lg flex-col rounded-t-3xl border border-zinc-800 bg-zinc-900 shadow-2xl sm:rounded-3xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-800 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
              <Camera className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-base font-extrabold text-white">
                {continuousMode ? 'Continuous Barcode Scan' : 'Scan Food Barcode'}
              </h2>
              <p className="truncate text-xs text-zinc-400">
                {continuousMode
                  ? existingBatchCount > 0
                    ? `Adding to ${existingBatchCount} item${existingBatchCount === 1 ? '' : 's'} — scan one after another`
                    : 'Scan bread, eggs, bacon, cheese one after another'
                  : 'Point rear camera at UPC / EAN barcode'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {onBatchComplete && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8, hapticsEnabled);
                  setContinuousMode((prev) => !prev);
                }}
                className={`flex h-9 items-center gap-1 rounded-xl border px-2.5 text-[11px] font-extrabold transition active:scale-95 ${
                  continuousMode
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : 'border-zinc-700 bg-zinc-800 text-zinc-400'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                <span>{continuousMode ? 'Multi' : 'Single'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Barcode Scanner"
              className="flex h-[40px] w-[40px] items-center justify-center rounded-xl bg-zinc-800 text-zinc-300 transition active:scale-95"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="app-scroll space-y-3.5 p-4">
          {/* Camera Viewfinder */}
          <div
            className={`relative overflow-hidden rounded-2xl border bg-black transition-colors ${
              scanFlashText ? 'border-emerald-400 shadow-lg shadow-emerald-500/20' : 'border-zinc-800'
            }`}
          >
            <div id={scannerElemId} className="min-h-[220px] w-full" />
            {scanFlashText && (
              <div className="pointer-events-none absolute inset-x-3 top-3 flex items-center justify-center">
                <div className="flex items-center gap-1.5 rounded-full border border-emerald-400/60 bg-zinc-950/90 px-3 py-1.5 text-xs font-extrabold text-emerald-300 shadow-lg backdrop-blur-xs">
                  <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={3} />
                  <span className="truncate">{scanFlashText}</span>
                </div>
              </div>
            )}
            {cameraError && (
              <div className="p-4 text-center text-xs text-amber-300">
                <p className="font-bold">Camera unavailable</p>
                <p className="mt-1 text-amber-200/80">{cameraError}</p>
                <p className="mt-2 text-zinc-400">You can type barcode digits below to add items.</p>
              </div>
            )}
          </div>

          {/* Live Scanned Tray in Continuous Mode */}
          {continuousMode && scannedItems.length > 0 && (
            <div className="space-y-2 rounded-2xl border border-emerald-500/30 bg-zinc-950/90 p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-extrabold uppercase tracking-wider text-emerald-300">
                  Scanned ({scannedItems.length})
                </span>
                <span className="font-bold tabular-nums text-zinc-300">
                  {totalBatchCalories} kcal ·{' '}
                  <span className="text-emerald-300">
                    {Math.round(totalBatchProtein * 10) / 10}g P
                  </span>
                </span>
              </div>

              <div className="max-h-40 space-y-1.5 overflow-y-auto pr-0.5">
                {scannedItems.map((item) => {
                  const base = item.product?.perServing ?? item.product?.per100g;
                  const itemCal = base ? Math.round(base.calories * item.count) : 0;
                  const itemPro = base ? Math.round(base.protein * item.count * 10) / 10 : 0;
                  const label = item.product
                    ? `${item.product.brand ? `${item.product.brand} ` : ''}${item.product.name}`
                    : `Barcode ${item.barcode}`;

                  return (
                    <div
                      key={item.barcode}
                      className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900/90 px-2.5 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-bold text-white">{label}</p>
                        {item.status === 'loading' ? (
                          <p className="flex items-center gap-1 text-[11px] text-zinc-400">
                            <Loader2 className="h-3 w-3 animate-spin text-emerald-400" />
                            <span>Looking up USDA nutrition...</span>
                          </p>
                        ) : item.status === 'missing' ? (
                          <p className="text-[11px] text-amber-300">
                            Not in database — enter macros on next step
                          </p>
                        ) : (
                          <p className="text-[11px] font-semibold tabular-nums text-zinc-400">
                            {itemCal} kcal · <span className="text-emerald-300">{itemPro}g P</span>{' '}
                            · {item.product?.servingSizeLabel}
                          </p>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleAdjustCount(item.barcode, -1)}
                          aria-label="Decrease servings"
                          className="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-200 active:scale-95"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="min-w-[28px] text-center text-xs font-extrabold tabular-nums text-white">
                          {item.count}×
                        </span>
                        <button
                          type="button"
                          onClick={() => handleAdjustCount(item.barcode, 1)}
                          aria-label="Increase servings"
                          className="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-200 active:scale-95"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveScanned(item.barcode)}
                          aria-label="Remove scanned item"
                          className="ml-0.5 flex h-7 w-7 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-800 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Manual Barcode Fallback */}
          <form onSubmit={handleManualSubmit} className="flex gap-2">
            <input
              type="text"
              inputMode="numeric"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder={
                continuousMode
                  ? 'Or type UPC digits to add item...'
                  : 'Or type barcode digits (e.g. 856312002696)'
              }
              className="min-h-[46px] min-w-0 flex-1 rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 text-sm font-semibold tabular-nums text-white placeholder:font-normal placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={manualCode.replace(/\D/g, '').length < 6}
              className="flex min-h-[46px] shrink-0 items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-3.5 text-xs font-extrabold text-zinc-100 transition active:scale-95 disabled:opacity-45"
            >
              {continuousMode ? <Plus className="h-4 w-4 text-emerald-400" /> : <Search className="h-4 w-4" />}
              <span>{continuousMode ? 'Add' : 'Look Up'}</span>
            </button>
          </form>

          {/* Finish Continuous Batch Button */}
          {continuousMode && scannedItems.length > 0 && (
            <button
              type="button"
              disabled={isLoadingAny}
              onClick={handleFinishBatch}
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-sm font-extrabold text-zinc-950 shadow-md shadow-emerald-500/20 transition hover:bg-emerald-400 active:scale-[0.98] disabled:bg-zinc-800 disabled:text-zinc-400"
            >
              {isLoadingAny ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Finishing lookup...</span>
                </>
              ) : (
                <>
                  <Check className="h-5 w-5" strokeWidth={3} />
                  <span>
                    Done Scanning · Review {scannedItems.length}{' '}
                    {scannedItems.length === 1 ? 'Item' : 'Items'}
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
