import React, { useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { Camera, Search, X } from 'lucide-react';
import { useModalBackHandler } from '../utils/backStack';
import { triggerHaptic } from '../utils/feedback';

interface BarcodeScannerModalProps {
  open: boolean;
  hapticsEnabled: boolean;
  onClose: () => void;
  onDetected: (barcode: string) => void;
}

const FOOD_BARCODE_FORMATS = [
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
];

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  open,
  hapticsEnabled,
  onClose,
  onDetected,
}) => {
  const reactId = useId();
  const scannerElemId = `liftlog-barcode-${reactId.replace(/:/g, '')}`;
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState('');
  const detectedRef = useRef(false);

  useModalBackHandler(open, onClose);

  useEffect(() => {
    if (!open) return;

    detectedRef.current = false;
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
            if (detectedRef.current || cancelled) return;
            const digits = decodedText.replace(/\D/g, '');
            if (digits.length < 6) return;
            detectedRef.current = true;
            triggerHaptic(30, hapticsEnabled);
            onDetected(digits);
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
  }, [open, scannerElemId, hapticsEnabled, onDetected]);

  if (!open) return null;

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
              <p className="text-xs text-zinc-400">Point rear camera at UPC / EAN barcode</p>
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

        <div className="space-y-4 p-4">
          {/* Camera Viewfinder */}
          <div className="relative overflow-hidden rounded-2xl border border-zinc-800 bg-black">
            <div id={scannerElemId} className="min-h-[240px] w-full" />
            {cameraError && (
              <div className="p-4 text-center text-xs text-amber-300">
                <p className="font-bold">Camera unavailable</p>
                <p className="mt-1 text-amber-200/80">{cameraError}</p>
                <p className="mt-2 text-zinc-400">You can type the barcode digits below instead.</p>
              </div>
            )}
          </div>

          {/* Manual Barcode Fallback */}
          <form onSubmit={handleManualSubmit} className="flex gap-2">
            <input
              type="text"
              inputMode="numeric"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Or type barcode digits (e.g. 811620022163)"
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
