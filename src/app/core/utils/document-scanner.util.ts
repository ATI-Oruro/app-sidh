/**
 * Utilidad de escaneo documental 100% cliente (TypeScript + Canvas 2D estándar).
 * - Corrección de perspectiva (homografía proyectiva 2D con interpolación bilineal).
 * - Normalización adaptativa de iluminación (elimina sombras desiguales como CamScanner usando imagen integral O(1)).
 * - Modos: 'magic' (color limpio sin sombras), 'bw' (alto contraste para lápiz tenue), 'original'.
 * - Rotación 90° y evaluación automática de nitidez (varianza del Laplaciano).
 */

export interface Point2D {
  x: number;
  y: number;
}

export interface DocumentCorners {
  tl: Point2D;
  tr: Point2D;
  br: Point2D;
  bl: Point2D;
}

export type ScanFilterMode = 'magic' | 'bw' | 'original';

export interface ScanQualityReport {
  isSharp: boolean;
  isTooDark: boolean;
  sharpnessScore: number;
  avgBrightness: number;
  status: 'ok' | 'warn';
  message: string;
}

function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= pivot;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j <= n; j++) {
        M[r][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

function computeInverseHomography(
  dstW: number,
  dstH: number,
  corners: DocumentCorners
): number[] | null {
  const dstPts: Point2D[] = [
    { x: 0, y: 0 },
    { x: dstW, y: 0 },
    { x: dstW, y: dstH },
    { x: 0, y: dstH },
  ];
  const srcPts: Point2D[] = [corners.tl, corners.tr, corners.br, corners.bl];

  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const { x, y } = dstPts[i];
    const { x: u, y: v } = srcPts[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }

  const h = solveLinearSystem(A, b);
  return h ? [...h, 1] : null;
}

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Endereza la perspectiva del documento a partir de las 4 esquinas normalizadas [0..1]
 * y aplica el modo de mejora documental elegido ('magic' | 'bw' | 'original').
 */
export function warpAndEnhanceDocument(
  source: HTMLImageElement | HTMLCanvasElement,
  normCorners: DocumentCorners,
  mode: ScanFilterMode = 'magic',
  maxDimension = 1800
): HTMLCanvasElement {
  const srcW = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight : source.height;

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = srcW;
  srcCanvas.height = srcH;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true })!;
  srcCtx.drawImage(source, 0, 0, srcW, srcH);
  const srcData = srcCtx.getImageData(0, 0, srcW, srcH).data;

  const corners: DocumentCorners = {
    tl: { x: normCorners.tl.x * srcW, y: normCorners.tl.y * srcH },
    tr: { x: normCorners.tr.x * srcW, y: normCorners.tr.y * srcH },
    br: { x: normCorners.br.x * srcW, y: normCorners.br.y * srcH },
    bl: { x: normCorners.bl.x * srcW, y: normCorners.bl.y * srcH },
  };

  let outW = Math.round(Math.max(dist(corners.tl, corners.tr), dist(corners.bl, corners.br)));
  let outH = Math.round(Math.max(dist(corners.tl, corners.bl), dist(corners.tr, corners.br)));
  outW = Math.max(320, outW);
  outH = Math.max(320, outH);

  const maxSide = Math.max(outW, outH);
  if (maxSide > maxDimension) {
    const scale = maxDimension / maxSide;
    outW = Math.round(outW * scale);
    outH = Math.round(outH * scale);
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true })!;
  const outImg = outCtx.createImageData(outW, outH);
  const dstData = outImg.data;

  const H = computeInverseHomography(outW, outH, corners);
  if (!H) {
    outCtx.drawImage(srcCanvas, 0, 0, outW, outH);
    return outCanvas;
  }

  const [h0, h1, h2, h3, h4, h5, h6, h7] = H;
  const maxX = srcW - 2;
  const maxY = srcH - 2;

  for (let y = 0; y < outH; y++) {
    const rowOffset = y * outW * 4;
    for (let x = 0; x < outW; x++) {
      const denom = h6 * x + h7 * y + 1;
      const sx = (h0 * x + h1 * y + h2) / denom;
      const sy = (h3 * x + h4 * y + h5) / denom;

      const idx = rowOffset + x * 4;
      if (sx < 0 || sy < 0 || sx > maxX || sy > maxY) {
        dstData[idx] = 255;
        dstData[idx + 1] = 255;
        dstData[idx + 2] = 255;
        dstData[idx + 3] = 255;
        continue;
      }

      const x0 = sx | 0;
      const y0 = sy | 0;
      const fx = sx - x0;
      const fy = sy - y0;
      const invFx = 1 - fx;
      const invFy = 1 - fy;

      const w00 = invFx * invFy;
      const w10 = fx * invFy;
      const w01 = invFx * fy;
      const w11 = fx * fy;

      const p00 = (y0 * srcW + x0) * 4;
      const p10 = p00 + 4;
      const p01 = p00 + srcW * 4;
      const p11 = p01 + 4;

      dstData[idx] = srcData[p00] * w00 + srcData[p10] * w10 + srcData[p01] * w01 + srcData[p11] * w11;
      dstData[idx + 1] =
        srcData[p00 + 1] * w00 + srcData[p10 + 1] * w10 + srcData[p01 + 1] * w01 + srcData[p11 + 1] * w11;
      dstData[idx + 2] =
        srcData[p00 + 2] * w00 + srcData[p10 + 2] * w10 + srcData[p01 + 2] * w01 + srcData[p11 + 2] * w11;
      dstData[idx + 3] = 255;
    }
  }

  if (mode === 'magic') {
    applyAdaptiveDocumentScan(outImg, false);
  } else if (mode === 'bw') {
    applyAdaptiveDocumentScan(outImg, true);
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

/**
 * Rota un canvas 90 grados en sentido horario.
 */
export function rotateCanvas90CW(src: HTMLCanvasElement): HTMLCanvasElement {
  const dst = document.createElement('canvas');
  dst.width = src.height;
  dst.height = src.width;
  const ctx = dst.getContext('2d')!;
  ctx.translate(dst.width, 0);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(src, 0, 0);
  return dst;
}

/**
 * Algoritmo de escaneo estilo CamScanner (Normalización adaptativa de iluminación):
 * 1. Construye una imagen integral (Summed-Area Table) para calcular el fondo de iluminación local
 *    alrededor de cada píxel en tiempo O(1), eliminando sombras laterales y papel gris/amarillento.
 * 2. Divide cada canal por el fondo local (blanquea el papel, oscurece lápiz/tinta y preserva sellos a color).
 * 3. Aplica curva de realce de texto + unsharp mask 3×3 para nitidez en letra manuscrita.
 */
function applyAdaptiveDocumentScan(img: ImageData, grayscale: boolean): void {
  const w = img.width;
  const h = img.height;
  const data = img.data;
  const total = w * h;

  // 1. Calcular luminancia e imagen integral (Summed-Area Table) de tamaño (w+1) × (h+1)
  const stride = w + 1;
  const satR = new Float64Array(stride * (h + 1));
  const satG = new Float64Array(stride * (h + 1));
  const satB = new Float64Array(stride * (h + 1));

  for (let y = 0; y < h; y++) {
    let rowSumR = 0;
    let rowSumG = 0;
    let rowSumB = 0;
    const rowOff = (y + 1) * stride;
    const prevOff = y * stride;
    const pxRow = y * w * 4;

    for (let x = 0; x < w; x++) {
      const i = pxRow + x * 4;
      rowSumR += data[i];
      rowSumG += data[i + 1];
      rowSumB += data[i + 2];
      const idx = rowOff + x + 1;
      satR[idx] = satR[prevOff + x + 1] + rowSumR;
      satG[idx] = satG[prevOff + x + 1] + rowSumG;
      satB[idx] = satB[prevOff + x + 1] + rowSumB;
    }
  }

  // Radio grande (~4% del lado mayor, min 24px, max 72px) para capturar sombras sin borrar trazos
  const radius = Math.min(72, Math.max(24, Math.round(Math.max(w, h) * 0.04)));

  // 2. División por fondo local + curva de contraste para texto manuscrito
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    const r0 = y0 * stride;
    const r1 = (y1 + 1) * stride;

    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);

      const c00 = r0 + x0;
      const c10 = r0 + x1 + 1;
      const c01 = r1 + x0;
      const c11 = r1 + x1 + 1;

      const bgR = Math.max(25, (satR[c11] - satR[c10] - satR[c01] + satR[c00]) / area);
      const bgG = Math.max(25, (satG[c11] - satG[c10] - satG[c01] + satG[c00]) / area);
      const bgB = Math.max(25, (satB[c11] - satB[c10] - satB[c01] + satB[c00]) / area);

      const i = (y * w + x) * 4;
      // Relación respecto al fondo local (1.0 = papel limpio, <0.85 = tinta/lápiz/sello)
      let nr = data[i] / bgR;
      let ng = data[i + 1] / bgG;
      let nb = data[i + 2] / bgB;

      // Blanquear suavemente valores cercanos al fondo (>= 0.94 -> 1.0) y profundizar trazos
      const boost = (v: number): number => {
        if (v >= 0.95) return 255;
        // Estira [0.35..0.95] -> [0..255] con gamma 1.45 para oscurecer lápiz y tinta tenue
        const t = Math.max(0, Math.min(1, (v - 0.32) / 0.63));
        return Math.round(Math.pow(t, 1.45) * 255);
      };

      if (grayscale) {
        const lumRatio = 0.299 * nr + 0.587 * ng + 0.114 * nb;
        const gVal = boost(lumRatio);
        data[i] = gVal;
        data[i + 1] = gVal;
        data[i + 2] = gVal;
      } else {
        data[i] = boost(nr);
        data[i + 1] = boost(ng);
        data[i + 2] = boost(nb);
      }
    }
  }

  // 3. Unsharp mask 3×3 para nitidez final de letras y números
  if (total > 0) {
    const copy = new Uint8ClampedArray(data);
    const amount = 0.65;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = (y * w + x) * 4;
        const top = idx - w * 4;
        const bot = idx + w * 4;
        for (let c = 0; c < 3; c++) {
          const blur =
            (copy[top + c] + copy[bot + c] + copy[idx - 4 + c] + copy[idx + 4 + c]) * 0.25;
          const sharp = copy[idx + c] + (copy[idx + c] - blur) * amount;
          data[idx + c] = sharp < 0 ? 0 : sharp > 255 ? 255 : sharp;
        }
      }
    }
  }
}

/**
 * Evalúa la calidad de la imagen escaneada (enfoque/nitidez vía varianza del Laplaciano + brillo).
 */
export function evaluateImageQuality(canvas: HTMLCanvasElement): ScanQualityReport {
  const maxSample = 480;
  const scale = Math.min(1, maxSample / Math.max(canvas.width, canvas.height));
  const w = Math.max(32, Math.round(canvas.width * scale));
  const h = Math.max(32, Math.round(canvas.height * scale));

  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(canvas, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;

  const gray = new Float32Array(w * h);
  let sumBright = 0;
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    gray[p] = lum;
    sumBright += lum;
  }
  const avgBrightness = sumBright / (w * h);

  let sumLap = 0;
  let sumLapSq = 0;
  let count = 0;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const lap =
        gray[idx - w] + gray[idx + w] + gray[idx - 1] + gray[idx + 1] - 4 * gray[idx];
      sumLap += lap;
      sumLapSq += lap * lap;
      count++;
    }
  }

  const mean = sumLap / Math.max(1, count);
  const variance = sumLapSq / Math.max(1, count) - mean * mean;

  const isTooDark = avgBrightness < 68;
  const isSharp = variance >= 65;

  if (isTooDark) {
    return {
      isSharp,
      isTooDark,
      sharpnessScore: Math.round(variance),
      avgBrightness: Math.round(avgBrightness),
      status: 'warn',
      message: 'Imagen con poca luz. Te recomendamos activar el flash o acercarte a una fuente de luz.',
    };
  }
  if (!isSharp) {
    return {
      isSharp,
      isTooDark,
      sharpnessScore: Math.round(variance),
      avgBrightness: Math.round(avgBrightness),
      status: 'warn',
      message: 'La captura parece borrosa. Mantén firme el teléfono o repite la foto más cerca de la hoja.',
    };
  }
  return {
    isSharp: true,
    isTooDark: false,
    sharpnessScore: Math.round(variance),
    avgBrightness: Math.round(avgBrightness),
    status: 'ok',
    message: 'Imagen nítida y legible, lista para subir.',
  };
}

export function canvasToJpegFile(
  canvas: HTMLCanvasElement,
  filename: string,
  quality = 0.9
): Promise<File> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('No se pudo generar la imagen JPEG'));
          return;
        }
        resolve(new File([blob], filename, { type: 'image/jpeg' }));
      },
      'image/jpeg',
      quality
    );
  });
}
