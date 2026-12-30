import {
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnDestroy,
  OnInit,
  Output,
  ViewChild,
  computed,
  signal,
} from '@angular/core';
import {
  DocumentCorners,
  ScanFilterMode,
  ScanQualityReport,
  canvasToJpegFile,
  evaluateImageQuality,
  rotateCanvas90CW,
  warpAndEnhanceDocument,
} from '../../../core/utils/document-scanner.util';

type ScannerStep = 'camera' | 'crop' | 'preview';
type CornerKey = keyof DocumentCorners;

@Component({
  selector: 'app-document-scanner-modal',
  standalone: true,
  templateUrl: './document-scanner-modal.component.html',
  styleUrl: './document-scanner-modal.component.scss',
})
export class DocumentScannerModalComponent implements OnInit, OnDestroy {
  @Input() defaultOrientation: 'portrait' | 'landscape' = 'portrait';
  @Input() filePrefix = 'respaldo';

  @Output() scanned = new EventEmitter<File>();
  @Output() cancelled = new EventEmitter<void>();

  @ViewChild('videoEl') videoRef?: ElementRef<HTMLVideoElement>;
  @ViewChild('cropStageEl') cropStageRef?: ElementRef<HTMLDivElement>;

  readonly step = signal<ScannerStep>('camera');
  readonly orientation = signal<'portrait' | 'landscape'>('portrait');
  readonly cameraError = signal<string | null>(null);
  readonly cameraReady = signal(false);
  readonly torchSupported = signal(false);
  readonly torchOn = signal(false);
  readonly processing = signal(false);

  // Imagen cruda capturada (para recorte de 4 esquinas)
  readonly capturedUrl = signal<string | null>(null);
  private capturedImg: HTMLImageElement | null = null;

  // Esquinas normalizadas [0..1]
  readonly corners = signal<DocumentCorners>(this.defaultCorners());
  private activeDragCorner: CornerKey | null = null;

  // Resultado procesado
  readonly filterMode = signal<ScanFilterMode>('magic');
  readonly previewUrl = signal<string | null>(null);
  readonly qualityReport = signal<ScanQualityReport | null>(null);
  private resultCanvas: HTMLCanvasElement | null = null;

  private stream: MediaStream | null = null;
  private videoTrack: MediaStreamTrack | null = null;

  readonly polygonPoints = computed(() => {
    const c = this.corners();
    return `${c.tl.x * 100},${c.tl.y * 100} ${c.tr.x * 100},${c.tr.y * 100} ${c.br.x * 100},${c.br.y * 100} ${c.bl.x * 100},${c.bl.y * 100}`;
  });

  ngOnInit(): void {
    this.orientation.set(this.defaultOrientation);
    this.startCamera();
  }

  ngOnDestroy(): void {
    this.stopCamera();
    this.revokeUrls();
  }

  private defaultCorners(): DocumentCorners {
    return {
      tl: { x: 0.08, y: 0.08 },
      tr: { x: 0.92, y: 0.08 },
      br: { x: 0.92, y: 0.92 },
      bl: { x: 0.08, y: 0.92 },
    };
  }

  async startCamera(): Promise<void> {
    this.stopCamera();
    this.cameraError.set(null);
    this.cameraReady.set(false);
    this.torchSupported.set(false);
    this.torchOn.set(false);

    if (!navigator.mediaDevices?.getUserMedia) {
      this.cameraError.set(
        'Este navegador no permite abrir la cámara en vivo (requiere HTTPS). Puedes cargar una foto desde tu galería o cámara del sistema.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });

      this.stream = stream;
      const track = stream.getVideoTracks()[0] ?? null;
      this.videoTrack = track;

      if (track) {
        const caps = track.getCapabilities?.() as Record<string, unknown> | undefined;
        if (caps && 'torch' in caps) {
          this.torchSupported.set(true);
        }
        // Intentar enfoque continuo cuando el sensor lo soporta
        if (caps && Array.isArray(caps['focusMode']) && caps['focusMode'].includes('continuous')) {
          try {
            await track.applyConstraints({
              advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
            });
          } catch {
            // No soportado por el navegador/driver
          }
        }
      }

      // Asignar stream al elemento video una vez renderizado
      setTimeout(() => {
        const video = this.videoRef?.nativeElement;
        if (video && this.stream) {
          video.srcObject = this.stream;
          video
            .play()
            .then(() => this.cameraReady.set(true))
            .catch(() => this.cameraReady.set(true));
        }
      }, 30);
    } catch {
      this.cameraError.set(
        'No se pudo acceder a la cámara. Verifica los permisos o selecciona una foto desde tu dispositivo.'
      );
    }
  }

  private stopCamera(): void {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.videoTrack = null;
    this.torchOn.set(false);
  }

  async toggleTorch(): Promise<void> {
    if (!this.videoTrack || !this.torchSupported()) return;
    const next = !this.torchOn();
    try {
      await this.videoTrack.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      this.torchOn.set(next);
    } catch {
      this.torchSupported.set(false);
    }
  }

  capturePhoto(): void {
    const video = this.videoRef?.nativeElement;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        this.loadCapturedBlob(blob);
      },
      'image/jpeg',
      0.95
    );
  }

  onFallbackFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (file.type === 'application/pdf') {
      // PDF pasa directo sin pasar por el recortador de imagen
      this.stopCamera();
      this.scanned.emit(file);
      return;
    }
    this.loadCapturedBlob(file);
  }

  private loadCapturedBlob(blob: Blob): void {
    this.stopCamera();
    this.revokeCapturedUrl();

    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      this.capturedImg = img;
      this.capturedUrl.set(url);
      this.corners.set(this.defaultCorners());
      this.step.set('crop');
    };
    img.src = url;
  }

  // --- Arrastre táctil / mouse de las 4 esquinas ---
  startCornerDrag(corner: CornerKey, event: PointerEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.activeDragCorner = corner;
    (event.target as HTMLElement)?.setPointerCapture?.(event.pointerId);
  }

  onStagePointerMove(event: PointerEvent): void {
    if (!this.activeDragCorner) return;
    const stage = this.cropStageRef?.nativeElement;
    if (!stage) return;

    const rect = stage.getBoundingClientRect();
    const nx = Math.min(0.98, Math.max(0.02, (event.clientX - rect.left) / rect.width));
    const ny = Math.min(0.98, Math.max(0.02, (event.clientY - rect.top) / rect.height));

    const key = this.activeDragCorner;
    this.corners.update((prev) => ({
      ...prev,
      [key]: { x: nx, y: ny },
    }));
  }

  endCornerDrag(): void {
    this.activeDragCorner = null;
  }

  resetCorners(): void {
    this.corners.set(this.defaultCorners());
  }

  processDocument(): void {
    if (!this.capturedImg) return;
    this.processing.set(true);

    // Permitir repintar el spinner antes del cálculo en Canvas
    setTimeout(() => {
      try {
        const outCanvas = warpAndEnhanceDocument(
          this.capturedImg!,
          this.corners(),
          this.filterMode(),
          1800
        );
        this.updatePreviewCanvas(outCanvas);
      } catch {
        this.processing.set(false);
      }
    }, 30);
  }

  private updatePreviewCanvas(outCanvas: HTMLCanvasElement): void {
    this.resultCanvas = outCanvas;
    this.qualityReport.set(evaluateImageQuality(outCanvas));

    outCanvas.toBlob(
      (blob) => {
        this.revokePreviewUrl();
        if (blob) {
          this.previewUrl.set(URL.createObjectURL(blob));
        }
        this.processing.set(false);
        this.step.set('preview');
      },
      'image/jpeg',
      0.9
    );
  }

  setFilterMode(mode: ScanFilterMode): void {
    if (this.filterMode() === mode) return;
    this.filterMode.set(mode);
    this.processDocument();
  }

  rotatePreview(): void {
    if (!this.resultCanvas || this.processing()) return;
    this.processing.set(true);
    setTimeout(() => {
      const rotated = rotateCanvas90CW(this.resultCanvas!);
      this.updatePreviewCanvas(rotated);
    }, 15);
  }

  backToCrop(): void {
    this.step.set('crop');
  }

  retakePhoto(): void {
    this.revokeUrls();
    this.capturedImg = null;
    this.resultCanvas = null;
    this.qualityReport.set(null);
    this.step.set('camera');
    this.startCamera();
  }

  async confirmScannedDocument(): Promise<void> {
    if (!this.resultCanvas) return;
    this.processing.set(true);
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      const file = await canvasToJpegFile(
        this.resultCanvas,
        `${this.filePrefix}_${stamp}.jpg`,
        0.9
      );
      this.stopCamera();
      this.scanned.emit(file);
    } finally {
      this.processing.set(false);
    }
  }

  close(): void {
    this.stopCamera();
    this.cancelled.emit();
  }

  private revokeCapturedUrl(): void {
    const u = this.capturedUrl();
    if (u) {
      URL.revokeObjectURL(u);
      this.capturedUrl.set(null);
    }
  }

  private revokePreviewUrl(): void {
    const u = this.previewUrl();
    if (u) {
      URL.revokeObjectURL(u);
      this.previewUrl.set(null);
    }
  }

  private revokeUrls(): void {
    this.revokeCapturedUrl();
    this.revokePreviewUrl();
  }
}
