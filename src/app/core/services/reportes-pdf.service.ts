import { Injectable } from '@angular/core';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ReporteDashboardResponse, ReporteSegmento } from '../models/sidh.models';

export interface ReportePdfChartImage {
  title: string;
  dataUrl: string;
  wide?: boolean;
}

export interface ReportePdfContext {
  filtrosResumen: string;
  kpis: Array<{ label: string; value: string }>;
  charts: ReportePdfChartImage[];
  data: ReporteDashboardResponse;
}

/**
 * Genera el informe estadístico departamental en PDF (encabezado institucional, KPIs,
 * gráficos vectoriales/PNG de alta nitidez y tablas analíticas) y lo abre en nueva ventana.
 */
@Injectable({ providedIn: 'root' })
export class ReportesPdfService {
  async abrirPdf(ctx: ReportePdfContext): Promise<void> {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });
    const pageW = doc.internal.pageSize.getWidth(); // 215.9 mm
    const pageH = doc.internal.pageSize.getHeight(); // 279.4 mm
    const margin = 12;
    const contentW = pageW - margin * 2;
    const primary: [number, number, number] = [88, 9, 16];
    const navy: [number, number, number] = [30, 58, 95];

    const [escudo, logo] = await Promise.all([
      this.loadImage('images/escudos/ESCUDO-LETRAS-NEGRAS.png'),
      this.loadImage('images/logos/culturas-circular-240.png'),
    ]);

    if (escudo) doc.addImage(escudo, 'PNG', margin, 8, 16, 20);
    if (logo) doc.addImage(logo, 'PNG', pageW - margin - 18, 9, 18, 18);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text('GOBIERNO AUTÓNOMO DEPARTAMENTAL DE ORURO', pageW / 2, 12.5, { align: 'center' });
    doc.setFontSize(13.5);
    doc.setTextColor(...primary);
    doc.text('REPORTE ESTADÍSTICO DE HOSPEDAJE', pageW / 2, 19, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(ctx.filtrosResumen, pageW / 2, 24.5, { align: 'center' });

    doc.setDrawColor(...primary);
    doc.setLineWidth(0.5);
    doc.line(margin, 29, pageW - margin, 29);

    let cursorY = 34;

    // 1. KPIs en tabla resumen
    if (ctx.kpis.length > 0) {
      autoTable(doc, {
        startY: cursorY,
        margin: { left: margin, right: margin },
        head: [ctx.kpis.map((k) => k.label)],
        body: [ctx.kpis.map((k) => k.value)],
        styles: { fontSize: 8.5, halign: 'center', cellPadding: 2.5 },
        headStyles: { fillColor: navy, textColor: 255, fontSize: 7.5 },
        bodyStyles: { fontStyle: 'bold', textColor: primary, fontSize: 10 },
      });
      cursorY =
        ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ??
          cursorY + 18) + 6;
    }

    // 2. Gráficos renderizados (1 ancho completo o pares de 2 columnas)
    let pendingHalf: ReportePdfChartImage | null = null;
    const flushHalfPair = (left: ReportePdfChartImage, right?: ReportePdfChartImage) => {
      const cardH = 62;
      if (cursorY + cardH > pageH - 16) {
        doc.addPage();
        cursorY = 14;
      }
      const halfW = (contentW - 5) / 2;
      this.drawChartCard(doc, left, margin, cursorY, right ? halfW : contentW, cardH, navy);
      if (right) {
        this.drawChartCard(doc, right, margin + halfW + 5, cursorY, halfW, cardH, navy);
      }
      cursorY += cardH + 5;
    };

    for (const ch of ctx.charts) {
      if (ch.wide) {
        if (pendingHalf) {
          flushHalfPair(pendingHalf);
          pendingHalf = null;
        }
        const cardH = 66;
        if (cursorY + cardH > pageH - 16) {
          doc.addPage();
          cursorY = 14;
        }
        this.drawChartCard(doc, ch, margin, cursorY, contentW, cardH, navy);
        cursorY += cardH + 5;
      } else if (!pendingHalf) {
        pendingHalf = ch;
      } else {
        flushHalfPair(pendingHalf, ch);
        pendingHalf = null;
      }
    }
    if (pendingHalf) {
      flushHalfPair(pendingHalf);
    }

    // 3. Tablas de datos analíticos (Tendencia Mensual + Top Nacionalidades + Movimientos)
    const tendencia = ctx.data.lineas_tendencia_mensual ?? [];
    if (tendencia.length > 0) {
      if (cursorY + 35 > pageH - 16) {
        doc.addPage();
        cursorY = 14;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(...primary);
      doc.text('Tendencia Mensual Consolidada', margin, cursorY);

      autoTable(doc, {
        startY: cursorY + 2.5,
        margin: { left: margin, right: margin },
        head: [['Período', 'Ingresos', 'Permanencias', 'Salidas', 'Nacionales', 'Extranjeros']],
        body: tendencia.map((t) => [
          t.periodo,
          String(t.ingresos),
          String(t.permanencias),
          String(t.salidas),
          String(t.nacionales),
          String(t.extranjeros),
        ]),
        styles: { fontSize: 7.8, halign: 'center', cellPadding: 2 },
        headStyles: { fillColor: primary, textColor: 255 },
        alternateRowStyles: { fillColor: [248, 250, 252] },
      });
      cursorY =
        ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ??
          cursorY + 25) + 6;
    }

    const nacs = ctx.data.barras_top_nacionalidades ?? [];
    if (nacs.length > 0) {
      if (cursorY + 35 > pageH - 16) {
        doc.addPage();
        cursorY = 14;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(...primary);
      doc.text('Detalle por Nacionalidad', margin, cursorY);

      autoTable(doc, {
        startY: cursorY + 2.5,
        margin: { left: margin, right: margin },
        head: [['Nacionalidad', 'Huéspedes']],
        body: nacs.map((s) => [this.segLabel(s), String(this.segValue(s))]),
        styles: { fontSize: 7.8, cellPadding: 2 },
        headStyles: { fillColor: navy, textColor: 255 },
        columnStyles: { 1: { halign: 'center', fontStyle: 'bold' } },
        alternateRowStyles: { fillColor: [248, 250, 252] },
      });
    }

    // Pie de página en todas las hojas
    const totalPages = doc.getNumberOfPages();
    const emitido = new Intl.DateTimeFormat('es-BO', {
      timeZone: 'America/La_Paz',
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date());

    for (let i = 1; i <= totalPages; i++) {
      doc.setPage(i);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      doc.text(`SIDH Oruro · Emitido el ${emitido}`, margin, pageH - 7);
      doc.text(`Página ${i} de ${totalPages}`, pageW - margin, pageH - 7, { align: 'right' });
    }

    const blobUrl = URL.createObjectURL(doc.output('blob'));
    const opened = window.open(blobUrl, '_blank', 'noopener,noreferrer');
    if (!opened) {
      doc.save('Reporte_Estadistico_SIDH_Oruro.pdf');
      URL.revokeObjectURL(blobUrl);
    } else {
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    }
  }

  private drawChartCard(
    doc: jsPDF,
    chart: ReportePdfChartImage,
    x: number,
    y: number,
    w: number,
    h: number,
    titleColor: [number, number, number]
  ): void {
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(255, 255, 255);
    doc.setLineWidth(0.25);
    doc.roundedRect(x, y, w, h, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(...titleColor);
    doc.text(chart.title, x + 3, y + 5.2);

    doc.addImage(chart.dataUrl, 'PNG', x + 2.5, y + 7.5, w - 5, h - 10, undefined, 'FAST');
  }

  private segLabel(s: ReporteSegmento): string {
    const obj = s as Record<string, unknown>;
    const direct =
      obj['etiqueta'] ??
      obj['label'] ??
      obj['nacionalidad'] ??
      obj['tipo_establecimiento'] ??
      obj['tipo'] ??
      obj['departamento'] ??
      obj['estado_civil'] ??
      obj['pais'] ??
      obj['nombre'] ??
      obj['categoria'] ??
      obj['codificacion'];
    if (typeof direct === 'string' && direct.trim()) return direct.trim();
    const fallbackStr = Object.entries(obj).find(
      ([k, v]) => typeof v === 'string' && v.trim() !== '' && !k.toLowerCase().includes('id')
    )?.[1];
    return typeof fallbackStr === 'string' ? fallbackStr.trim() : 'Sin dato';
  }

  private segValue(s: ReporteSegmento): number {
    const obj = s as Record<string, unknown>;
    const direct =
      obj['cantidad'] ??
      obj['total_ingresos'] ??
      obj['ingresos'] ??
      obj['huespedes'] ??
      obj['total'] ??
      obj['valor'] ??
      obj['count'];
    if (typeof direct === 'number' && !Number.isNaN(direct)) return direct;
    const fallbackNum = Object.entries(obj).find(
      ([k, v]) =>
        typeof v === 'number' &&
        !Number.isNaN(v) &&
        !k.toLowerCase().startsWith('id') &&
        !k.toLowerCase().includes('porcentaje')
    )?.[1];
    return typeof fallbackNum === 'number' ? fallbackNum : 0;
  }

  private async loadImage(url: string): Promise<string | null> {
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const blob = await res.blob();
      return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('read error'));
        reader.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  }
}
