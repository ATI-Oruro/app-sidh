import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  ReporteDashboardResponse,
  ReportesFiltros,
} from '../models/sidh.models';

@Injectable({ providedIn: 'root' })
export class ReportesService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/reportes`;

  obtenerDashboard(filtros?: ReportesFiltros): Observable<ReporteDashboardResponse> {
    return this.http.get<ReporteDashboardResponse>(`${this.baseUrl}/dashboard`, {
      params: this.buildParams(filtros),
    });
  }

  obtenerMovimientos(filtros?: ReportesFiltros): Observable<unknown> {
    return this.http.get(`${this.baseUrl}/movimientos`, {
      params: this.buildParams(filtros),
    });
  }

  obtenerAfluenciaOrigen(filtros?: ReportesFiltros): Observable<unknown> {
    return this.http.get(`${this.baseUrl}/afluencia-origen`, {
      params: this.buildParams(filtros),
    });
  }

  obtenerLineas(filtros?: ReportesFiltros): Observable<unknown> {
    return this.http.get(`${this.baseUrl}/lineas`, {
      params: this.buildParams(filtros),
    });
  }

  private buildParams(filtros?: ReportesFiltros): HttpParams {
    let params = new HttpParams();
    if (!filtros) return params;
    if (filtros.fecha_inicio) params = params.set('fecha_inicio', filtros.fecha_inicio);
    if (filtros.fecha_fin) params = params.set('fecha_fin', filtros.fecha_fin);
    if (filtros.id_establecimiento) {
      params = params.set('id_establecimiento', String(filtros.id_establecimiento));
    }
    if (filtros.id_tipoestablecimiento) {
      params = params.set('id_tipoestablecimiento', String(filtros.id_tipoestablecimiento));
    }
    if (filtros.id_categoria) {
      params = params.set('id_categoria', String(filtros.id_categoria));
    }
    return params;
  }
}
