import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  AdminCreateRequest,
  AdminEstadoUpdate,
  AdminUsuario,
} from '../models/sidh.models';

@Injectable({ providedIn: 'root' })
export class AdminsService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/admins`;

  listar(): Observable<AdminUsuario[]> {
    return this.http.get<AdminUsuario[]>(this.baseUrl);
  }

  crear(dto: AdminCreateRequest): Observable<AdminUsuario> {
    const payload: AdminCreateRequest = {
      correo: dto.correo.trim().toLowerCase(),
      password: dto.password,
    };
    return this.http.post<AdminUsuario>(this.baseUrl, payload);
  }

  cambiarEstado(
    adminId: number,
    estado: AdminEstadoUpdate['estado']
  ): Observable<AdminUsuario> {
    const payload: AdminEstadoUpdate = { estado };
    return this.http.patch<AdminUsuario>(`${this.baseUrl}/${adminId}/estado`, payload);
  }
}
