import {
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  ViewChild,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { Chart, ChartConfiguration, registerables } from 'chart.js';
import {
  Establecimiento,
  ReporteDashboardResponse,
  ReporteSegmento,
} from '../../../core/models/sidh.models';
import { CatalogosService } from '../../../core/services/catalogos.service';
import { EstablecimientosService } from '../../../core/services/establecimientos.service';
import {
  ReportePdfChartImage,
  ReportesPdfService,
} from '../../../core/services/reportes-pdf.service';
import { ReportesService } from '../../../core/services/reportes.service';
import { ToastService } from '../../../core/services/toast.service';
import { getTodayLaPazISO } from '../../../core/utils/date-bo.util';
import { getCategoriaLabel, getTipoEstablecimientoLabel } from '../../../core/validators/sidh.validators';

Chart.register(...registerables);

const PALETTE = [
  '#580910', // Guindo SIDH
  '#1e3a5f', // Azul institucional
  '#059669', // Esmeralda
  '#d97706', // Ámbar
  '#7c3aed', // Violeta
  '#0284c7', // Celeste
  '#dc2626', // Rojo
  '#0d9488', // Teal
  '#ea580c', // Naranja
  '#475569', // Slate
];

interface KpiCardView {
  label: string;
  value: string;
  accent?: 'primary' | 'ok' | 'warn';
}

@Component({
  selector: 'app-admin-reportes',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './admin-reportes.component.html',
  styleUrl: './admin-reportes.component.scss',
})
export class AdminReportesComponent implements OnInit, OnDestroy {
  private readonly reportesSrv = inject(ReportesService);
  private readonly pdfSrv = inject(ReportesPdfService);
  private readonly establecimientosSrv = inject(EstablecimientosService);
  readonly catalogos = inject(CatalogosService);
  private readonly toast = inject(ToastService);

  readonly getCatLabel = getCategoriaLabel;
  readonly getTipoLabel = getTipoEstablecimientoLabel;

  @ViewChild('movimientosCanvas') movimientosCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('origenCanvas') origenCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('departamentosCanvas') departamentosCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('nacionalidadesCanvas') nacionalidadesCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('tiposEstCanvas') tiposEstCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('afluenciaLineaCanvas') afluenciaLineaCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('tendenciaMensualCanvas') tendenciaMensualCanvas?: ElementRef<HTMLCanvasElement>;

  readonly establecimientos = signal<Establecimiento[]>([]);
  readonly loading = signal(false);
  readonly exportingPdf = signal(false);
  readonly data = signal<ReporteDashboardResponse | null>(null);

  // Filtros
  fechaInicio = this.getDefaultStartISO();
  fechaFin = getTodayLaPazISO();
  idEstablecimiento: number | null = null;
  idTipoEstablecimiento: number | null = null;
  idCategoria: number | null = null;

  private charts: Chart[] = [];

  readonly kpiCards = computed<KpiCardView[]>(() => {
    const kpis = this.data()?.kpis;
    if (!kpis || typeof kpis !== 'object') return [];

    const mapLabels: Record<string, { label: string; accent?: 'primary' | 'ok' | 'warn' }> = {
      total_ingresos: { label: 'Total Ingresos', accent: 'primary' },
      ingresos: { label: 'Total Ingresos', accent: 'primary' },
      total_salidas: { label: 'Total Salidas' },
      salidas: { label: 'Total Salidas' },
      total_permanencias: { label: 'Permanencias' },
      permanencias: { label: 'Permanencias' },
      total_nacionales: { label: 'Huéspedes Nacionales', accent: 'ok' },
      nacionales: { label: 'Huéspedes Nacionales', accent: 'ok' },
      total_extranjeros: { label: 'Huéspedes Extranjeros', accent: 'warn' },
      extranjeros: { label: 'Huéspedes Extranjeros', accent: 'warn' },
      total_partes_diarias: { label: 'Partes Diarias' },
      establecimientos_activos: { label: 'Establecimientos Activos', accent: 'ok' },
      tasa_ocupacion_promedio: { label: 'Ocupación Promedio' },
    };

    const cards: KpiCardView[] = [];
    for (const [key, rawVal] of Object.entries(kpis)) {
      if (rawVal === null || rawVal === undefined) continue;
      const meta = mapLabels[key];
      const label =
        meta?.label ??
        key
          .replace(/_/g, ' ')
          .replace(/\b\w/g, (l) => l.toUpperCase());
      const value =
        typeof rawVal === 'number' && key.includes('tasa')
          ? `${rawVal.toFixed(1)}%`
          : String(rawVal);
      cards.push({ label, value, accent: meta?.accent });
    }
    return cards.slice(0, 6);
  });

  ngOnInit(): void {
    this.catalogos.loadCategorias().subscribe();
    this.catalogos.loadTiposEstablecimiento().subscribe();
    this.establecimientosSrv.listar().subscribe({
      next: (list) => this.establecimientos.set(list),
    });
    this.cargarReportes();
  }

  ngOnDestroy(): void {
    this.destroyCharts();
  }

  private getDefaultStartISO(): string {
    const today = new Date();
    const past = new Date(today.getTime() - 29 * 86_400_000);
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(past);
  }

  aplicarRangoRapido(dias: number | 'mes' | 'todo'): void {
    const hoy = getTodayLaPazISO();
    if (dias === 'todo') {
      this.fechaInicio = '';
      this.fechaFin = '';
    } else if (dias === 'mes') {
      this.fechaInicio = `${hoy.slice(0, 7)}-01`;
      this.fechaFin = hoy;
    } else {
      const past = new Date(Date.now() - (dias - 1) * 86_400_000);
      this.fechaInicio = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(past);
      this.fechaFin = hoy;
    }
    this.cargarReportes();
  }

  limpiarFiltros(): void {
    this.fechaInicio = this.getDefaultStartISO();
    this.fechaFin = getTodayLaPazISO();
    this.idEstablecimiento = null;
    this.idTipoEstablecimiento = null;
    this.idCategoria = null;
    this.cargarReportes();
  }

  cargarReportes(): void {
    this.loading.set(true);
    this.reportesSrv
      .obtenerDashboard({
        fecha_inicio: this.fechaInicio || null,
        fecha_fin: this.fechaFin || null,
        id_establecimiento: this.idEstablecimiento,
        id_tipoestablecimiento: this.idTipoEstablecimiento,
        id_categoria: this.idCategoria,
      })
      .subscribe({
        next: (res) => {
          this.loading.set(false);
          this.data.set(res);
          // Esperar a que Angular renderice los <canvas> antes de instanciar Chart.js
          setTimeout(() => this.renderAllCharts(res), 30);
        },
        error: (err: HttpErrorResponse) => {
          this.loading.set(false);
          this.toast.fromHttpError(err, 'No se pudieron cargar los reportes estadísticos');
        },
      });
  }

  private destroyCharts(): void {
    this.charts.forEach((c) => c.destroy());
    this.charts = [];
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

  private formatShortMonth(periodo: string): string {
    const m = /^(\d{4})-(\d{2})$/.exec(periodo);
    if (!m) return periodo;
    const names = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    const idx = Number(m[2]) - 1;
    return `${names[idx] ?? m[2]} ${m[1]}`;
  }

  private formatShortDate(iso: string): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    return m ? `${m[3]}/${m[2]}` : iso;
  }

  /** Si solo hay 1 día con datos, agrega días previos en 0 para trazar una línea legible. */
  private padDailyLine(
    rows: Array<{ fecha: string; nacionales: number; extranjeros: number; total: number }>
  ) {
    if (rows.length !== 1) return rows;
    const base = new Date(`${rows[0].fecha}T12:00:00`);
    if (Number.isNaN(base.getTime())) return rows;
    const padded = [];
    for (let d = 4; d >= 1; d--) {
      const prev = new Date(base.getTime() - d * 86_400_000);
      const iso = prev.toISOString().slice(0, 10);
      padded.push({ fecha: iso, nacionales: 0, extranjeros: 0, total: 0 });
    }
    padded.push(rows[0]);
    return padded;
  }

  /** Si solo hay 1 mes con datos, agrega los 2 meses previos en 0 para mostrar la tendencia. */
  private padMonthlyLine(
    rows: Array<{
      periodo: string;
      ingresos: number;
      salidas: number;
      permanencias: number;
      nacionales: number;
      extranjeros: number;
    }>
  ) {
    if (rows.length !== 1) return rows;
    const m = /^(\d{4})-(\d{2})$/.exec(rows[0].periodo);
    if (!m) return rows;
    let y = Number(m[1]);
    let mo = Number(m[2]);
    const prevMonths: string[] = [];
    for (let k = 0; k < 2; k++) {
      mo -= 1;
      if (mo === 0) {
        mo = 12;
        y -= 1;
      }
      prevMonths.unshift(`${y}-${String(mo).padStart(2, '0')}`);
    }
    return [
      ...prevMonths.map((periodo) => ({
        periodo,
        ingresos: 0,
        salidas: 0,
        permanencias: 0,
        nacionales: 0,
        extranjeros: 0,
      })),
      rows[0],
    ];
  }

  private mountChart(canvas: ElementRef<HTMLCanvasElement> | undefined, config: ChartConfiguration): void {
    const el = canvas?.nativeElement;
    if (!el) return;
    this.charts.push(new Chart(el, config));
  }

  private renderAllCharts(res: ReporteDashboardResponse): void {
    this.destroyCharts();

    // 1. Barras: Movimientos por fecha
    const movs = res.barras_movimientos_por_fecha ?? [];
    if (movs.length > 0) {
      this.mountChart(this.movimientosCanvas, {
        type: 'bar',
        data: {
          labels: movs.map((m) => m.fecha),
          datasets: [
            { label: 'Ingresos', data: movs.map((m) => m.ingresos), backgroundColor: '#580910', borderRadius: 4 },
            { label: 'Permanencias', data: movs.map((m) => m.permanencias), backgroundColor: '#1e3a5f', borderRadius: 4 },
            { label: 'Salidas', data: movs.map((m) => m.salidas), backgroundColor: '#059669', borderRadius: 4 },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'top' } },
          scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
        },
      });
    }

    // 2. Dona: Origen de huéspedes (Nacionales vs Extranjeros)
    const origen = res.torta_origen_huespedes ?? [];
    if (origen.length > 0) {
      this.mountChart(this.origenCanvas, {
        type: 'doughnut',
        data: {
          labels: origen.map((s) => this.segLabel(s)),
          datasets: [
            {
              data: origen.map((s) => this.segValue(s)),
              backgroundColor: ['#580910', '#1e3a5f', '#d97706', '#059669'],
              borderWidth: 2,
              borderColor: '#ffffff',
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom' } },
        },
      });
    }

    // 3. Torta: Departamentos de Bolivia
    const deptos = res.torta_departamentos_bolivia ?? [];
    if (deptos.length > 0) {
      this.mountChart(this.departamentosCanvas, {
        type: 'pie',
        data: {
          labels: deptos.map((s) => this.segLabel(s)),
          datasets: [
            {
              data: deptos.map((s) => this.segValue(s)),
              backgroundColor: PALETTE,
              borderWidth: 2,
              borderColor: '#ffffff',
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom' } },
        },
      });
    }

    // 4. Barras horizontales: Top Nacionalidades
    const nacs = res.barras_top_nacionalidades ?? [];
    if (nacs.length > 0) {
      this.mountChart(this.nacionalidadesCanvas, {
        type: 'bar',
        data: {
          labels: nacs.map((s) => this.segLabel(s)),
          datasets: [
            {
              label: 'Huéspedes',
              data: nacs.map((s) => this.segValue(s)),
              backgroundColor: '#1e3a5f',
              borderRadius: 4,
            },
          ],
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: { x: { beginAtZero: true, ticks: { precision: 0 } } },
        },
      });
    }

    // 5. Barras: Por Tipo de Establecimiento
    const tipos = res.barras_por_tipo_establecimiento ?? [];
    if (tipos.length > 0) {
      this.mountChart(this.tiposEstCanvas, {
        type: 'bar',
        data: {
          labels: tipos.map((s) => this.segLabel(s)),
          datasets: [
            {
              label: 'Ingresos',
              data: tipos.map((s) => this.segValue(s)),
              backgroundColor: PALETTE.slice(0, tipos.length),
              borderRadius: 5,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
        },
      });
    }

    // 6. Líneas: Afluencia Diaria (Nacionales, Extranjeros, Total)
    const lineaDiariaRaw = res.lineas_afluencia_diaria ?? [];
    if (lineaDiariaRaw.length > 0) {
      const lineaDiaria = this.padDailyLine(lineaDiariaRaw);
      this.mountChart(this.afluenciaLineaCanvas, {
        type: 'line',
        data: {
          labels: lineaDiaria.map((d) => this.formatShortDate(d.fecha)),
          datasets: [
            {
              label: 'Total',
              data: lineaDiaria.map((d) => d.total),
              borderColor: '#580910',
              backgroundColor: 'rgba(88, 9, 16, 0.12)',
              fill: true,
              tension: 0.32,
              pointRadius: 4,
              borderWidth: 2.2,
            },
            {
              label: 'Nacionales',
              data: lineaDiaria.map((d) => d.nacionales),
              borderColor: '#1e3a5f',
              backgroundColor: 'rgba(30, 58, 95, 0.08)',
              fill: false,
              tension: 0.32,
              pointRadius: 3.5,
              borderWidth: 2,
            },
            {
              label: 'Extranjeros',
              data: lineaDiaria.map((d) => d.extranjeros),
              borderColor: '#d97706',
              backgroundColor: 'rgba(217, 119, 6, 0.08)',
              fill: false,
              tension: 0.32,
              pointRadius: 3.5,
              borderWidth: 2,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'top' } },
          scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
        },
      });
    }

    // 7. Líneas: Tendencia Mensual (Ingresos, Permanencias, Salidas)
    const lineaMensualRaw = res.lineas_tendencia_mensual ?? [];
    if (lineaMensualRaw.length > 0) {
      const lineaMensual = this.padMonthlyLine(lineaMensualRaw);
      this.mountChart(this.tendenciaMensualCanvas, {
        type: 'line',
        data: {
          labels: lineaMensual.map((m) => this.formatShortMonth(m.periodo)),
          datasets: [
            {
              label: 'Ingresos',
              data: lineaMensual.map((m) => m.ingresos),
              borderColor: '#580910',
              backgroundColor: 'rgba(88, 9, 16, 0.1)',
              fill: true,
              tension: 0.3,
              pointRadius: 4,
              borderWidth: 2.2,
            },
            {
              label: 'Permanencias',
              data: lineaMensual.map((m) => m.permanencias),
              borderColor: '#1e3a5f',
              fill: false,
              tension: 0.3,
              pointRadius: 3.5,
              borderWidth: 2,
            },
            {
              label: 'Salidas',
              data: lineaMensual.map((m) => m.salidas),
              borderColor: '#059669',
              fill: false,
              tension: 0.3,
              pointRadius: 3.5,
              borderWidth: 2,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'top' } },
          scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
        },
      });
    }
  }

  async exportarPdf(): Promise<void> {
    const d = this.data();
    if (!d) return;

    this.exportingPdf.set(true);
    try {
      const charts: ReportePdfChartImage[] = [];
      const capture = (
        ref: ElementRef<HTMLCanvasElement> | undefined,
        title: string,
        wide = false
      ) => {
        const src = ref?.nativeElement;
        if (!src || src.width === 0 || src.height === 0) return;
        // Pintar sobre fondo blanco sólido para que el PNG salga nítido en PDF
        const tmp = document.createElement('canvas');
        tmp.width = src.width;
        tmp.height = src.height;
        const ctx = tmp.getContext('2d')!;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, tmp.width, tmp.height);
        ctx.drawImage(src, 0, 0);
        charts.push({ title, dataUrl: tmp.toDataURL('image/png', 1.0), wide });
      };

      capture(this.movimientosCanvas, 'Movimientos por Fecha', true);
      capture(this.afluenciaLineaCanvas, 'Afluencia Diaria (Líneas)');
      capture(this.tendenciaMensualCanvas, 'Tendencia Mensual (Líneas)');
      capture(this.origenCanvas, 'Origen de Huéspedes (Nacionales vs. Extranjeros)');
      capture(this.departamentosCanvas, 'Procedencia Nacional por Departamento');
      capture(this.nacionalidadesCanvas, 'Top Nacionalidades');
      capture(this.tiposEstCanvas, 'Ingresos por Tipo de Establecimiento');

      const estNombre = this.idEstablecimiento
        ? this.establecimientos().find((e) => e.id === this.idEstablecimiento)?.nombre ?? 'Establecimiento'
        : 'Todos los establecimientos';
      const rango =
        this.fechaInicio || this.fechaFin
          ? `${this.fechaInicio || 'Inicio'} a ${this.fechaFin || 'Hoy'}`
          : 'Todo el historial';

      await this.pdfSrv.abrirPdf({
        filtrosResumen: `Período: ${rango} · ${estNombre}`,
        kpis: this.kpiCards().map((k) => ({ label: k.label, value: k.value })),
        charts,
        data: d,
      });
    } finally {
      this.exportingPdf.set(false);
    }
  }
}
