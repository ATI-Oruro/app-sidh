import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { AdminUsuario } from '../../../core/models/sidh.models';
import { AdminsService } from '../../../core/services/admins.service';
import { AuthService } from '../../../core/services/auth.service';
import { ToastService } from '../../../core/services/toast.service';
import {
  matchFieldsValidator,
  pisiPasswordValidator,
} from '../../../core/validators/sidh.validators';
import { PasswordStrengthComponent } from '../../../shared/components/password-strength/password-strength.component';
import { StatusBadgeComponent } from '../../../shared/components/status-badge/status-badge.component';
import { FechaBoPipe } from '../../../shared/pipes/fecha-bo.pipe';

@Component({
  selector: 'app-admin-usuarios',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    StatusBadgeComponent,
    PasswordStrengthComponent,
    FechaBoPipe,
  ],
  template: `
    <div class="page-header">
      <div>
        <h1 class="page-title">Administradores</h1>
        <p class="page-subtitle">Gestión de cuentas con acceso administrativo al sistema.</p>
      </div>
      <button type="button" class="btn btn-primary btn-sm" (click)="openModal()">
        + Nuevo Administrador
      </button>
    </div>

    <section class="data-panel">
      <div class="data-toolbar">
        <strong style="font-size: 0.9rem;">
          Administradores registrados ({{ admins().length }})
        </strong>
        <button type="button" class="btn btn-secondary btn-sm" (click)="cargar()" [disabled]="loading()">
          Actualizar
        </button>
      </div>

      @if (loading()) {
        <div class="empty-msg">Cargando administradores...</div>
      } @else if (admins().length === 0) {
        <div class="empty-msg">No se encontraron administradores registrados.</div>
      } @else {
        <div class="table-wrap">
          <table class="sidh-table">
            <thead>
              <tr>
                <th>Correo electrónico</th>
                <th>Estado</th>
                <th>Último acceso</th>
                <th>Registrado el</th>
                <th style="text-align: right;">Acciones</th>
              </tr>
            </thead>
            <tbody>
              @for (adm of admins(); track adm.id) {
                <tr>
                  <td>
                    <div class="flex-wrap" style="gap: 0.4rem;">
                      <strong>{{ adm.correo }}</strong>
                      @if (isCurrentUser(adm)) {
                        <span class="self-tag">Tu cuenta</span>
                      }
                    </div>
                  </td>
                  <td><app-status-badge [status]="adm.estado" /></td>
                  <td class="text-muted">{{ adm.ultimo_acceso ? (adm.ultimo_acceso | fechaBo) : 'Sin ingresos' }}</td>
                  <td class="text-muted">{{ adm.creado_en | fechaBo }}</td>
                  <td style="text-align: right;">
                    @if (isCurrentUser(adm)) {
                      <span class="text-muted" style="font-size: 0.78rem;">Sesión actual</span>
                    } @else if (adm.estado === 'ACTIVO') {
                      <button
                        type="button"
                        class="btn btn-danger btn-sm"
                        [disabled]="togglingId() === adm.id"
                        (click)="cambiarEstado(adm, 'SUSPENDIDO')"
                      >
                        {{ togglingId() === adm.id ? 'Procesando...' : 'Suspender' }}
                      </button>
                    } @else {
                      <button
                        type="button"
                        class="btn btn-success btn-sm"
                        [disabled]="togglingId() === adm.id"
                        (click)="cambiarEstado(adm, 'ACTIVO')"
                      >
                        {{ togglingId() === adm.id ? 'Procesando...' : 'Activar' }}
                      </button>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>

    <!-- MODAL CREAR NUEVO ADMINISTRADOR -->
    @if (modalOpen()) {
      <div class="modal-backdrop" role="dialog" aria-modal="true" (click)="closeModal()">
        <div class="modal-card" (click)="$event.stopPropagation()">
          <header class="modal-head">
            <h3>Nuevo Administrador</h3>
            <button type="button" class="btn btn-ghost btn-sm" (click)="closeModal()" aria-label="Cerrar">✕</button>
          </header>

          <form [formGroup]="form" (ngSubmit)="crearAdmin()" novalidate>
            <div class="form-group">
              <label class="form-label" for="adm-correo">Correo electrónico <span class="req">*</span></label>
              <input
                id="adm-correo"
                type="email"
                class="form-control"
                formControlName="correo"
                placeholder="nombre@oruro.gob.bo"
                autocomplete="off"
              />
              @if (form.controls.correo.touched && form.controls.correo.invalid) {
                <span class="form-error">Ingrese un correo electrónico válido.</span>
              }
            </div>

            <div class="form-group">
              <label class="form-label" for="adm-pass">Contraseña <span class="req">*</span></label>
              <input
                id="adm-pass"
                [type]="showPass() ? 'text' : 'password'"
                class="form-control"
                formControlName="password"
                placeholder="Mínimo 10 caracteres seguros"
                autocomplete="new-password"
              />
              <app-password-strength [password]="form.controls.password.value" />
            </div>

            <div class="form-group">
              <label class="form-label" for="adm-pass2">Confirmar contraseña <span class="req">*</span></label>
              <input
                id="adm-pass2"
                [type]="showPass() ? 'text' : 'password'"
                class="form-control"
                formControlName="confirmar_password"
                placeholder="Repita la contraseña"
                autocomplete="new-password"
              />
              @if (form.controls.confirmar_password.touched && form.errors?.['fieldsMismatch']) {
                <span class="form-error">Las contraseñas no coinciden.</span>
              }
            </div>

            <label class="show-pass-row mb-2">
              <input type="checkbox" [checked]="showPass()" (change)="showPass.set(!showPass())" />
              <span>Mostrar contraseñas</span>
            </label>

            <div class="modal-actions">
              <button type="button" class="btn btn-secondary" (click)="closeModal()" [disabled]="saving()">
                Cancelar
              </button>
              <button type="submit" class="btn btn-primary" [disabled]="saving()">
                {{ saving() ? 'Creando...' : 'Crear Administrador' }}
              </button>
            </div>
          </form>
        </div>
      </div>
    }
  `,
  styles: [
    `
      .empty-msg { padding: 2rem 1rem; text-align: center; color: var(--sidh-text-muted); font-size: 0.88rem; }
      .self-tag {
        font-size: 0.7rem;
        font-weight: 700;
        padding: 0.14rem 0.45rem;
        border-radius: 99px;
        background: var(--sidh-primary-soft);
        color: var(--sidh-primary);
      }
      .modal-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(15, 23, 42, 0.55);
        backdrop-filter: blur(3px);
        z-index: 9000;
        display: grid;
        place-items: center;
        padding: 1rem;
      }
      .modal-card {
        width: min(460px, 100%);
        background: var(--sidh-surface);
        border-radius: var(--radius-lg);
        padding: 1.35rem;
        box-shadow: var(--shadow-lg);
      }
      .modal-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 1rem;
        h3 { margin: 0; font-size: 1.05rem; color: var(--sidh-primary); }
      }
      .show-pass-row {
        display: inline-flex;
        align-items: center;
        gap: 0.45rem;
        font-size: 0.82rem;
        color: var(--sidh-text-secondary);
        cursor: pointer;
      }
      .modal-actions {
        display: flex;
        justify-content: flex-end;
        gap: 0.55rem;
        margin-top: 0.5rem;
      }
    `,
  ],
})
export class AdminUsuariosComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly adminsSrv = inject(AdminsService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);

  readonly admins = signal<AdminUsuario[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly togglingId = signal<number | null>(null);
  readonly modalOpen = signal(false);
  readonly showPass = signal(false);

  readonly currentUserId = computed(() => this.auth.user()?.id ?? null);

  readonly form = this.fb.nonNullable.group(
    {
      correo: ['', [Validators.required, Validators.email]],
      password: ['', [Validators.required, pisiPasswordValidator()]],
      confirmar_password: ['', [Validators.required]],
    },
    { validators: matchFieldsValidator('password', 'confirmar_password') }
  );

  ngOnInit(): void {
    this.cargar();
  }

  cargar(): void {
    this.loading.set(true);
    this.adminsSrv.listar().subscribe({
      next: (list) => {
        this.loading.set(false);
        this.admins.set(list);
      },
      error: (err: HttpErrorResponse) => {
        this.loading.set(false);
        this.toast.fromHttpError(err, 'No se pudo cargar la lista de administradores');
      },
    });
  }

  isCurrentUser(adm: AdminUsuario): boolean {
    return this.currentUserId() !== null && adm.id === this.currentUserId();
  }

  openModal(): void {
    this.form.reset();
    this.showPass.set(false);
    this.modalOpen.set(true);
  }

  closeModal(): void {
    this.modalOpen.set(false);
  }

  crearAdmin(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const v = this.form.getRawValue();
    this.saving.set(true);
    this.adminsSrv.crear({ correo: v.correo, password: v.password }).subscribe({
      next: (created) => {
        this.saving.set(false);
        this.modalOpen.set(false);
        this.admins.update((prev) => [created, ...prev]);
        this.toast.success('Administrador creado', `Se habilitó la cuenta ${created.correo}.`);
      },
      error: (err: HttpErrorResponse) => {
        this.saving.set(false);
        this.toast.fromHttpError(err, 'No se pudo crear el administrador');
      },
    });
  }

  cambiarEstado(adm: AdminUsuario, nuevoEstado: 'ACTIVO' | 'SUSPENDIDO'): void {
    if (this.isCurrentUser(adm)) return;
    this.togglingId.set(adm.id);
    this.adminsSrv.cambiarEstado(adm.id, nuevoEstado).subscribe({
      next: (updated) => {
        this.togglingId.set(null);
        this.admins.update((list) => list.map((item) => (item.id === updated.id ? updated : item)));
        this.toast.success(
          nuevoEstado === 'ACTIVO' ? 'Administrador activado' : 'Administrador suspendido',
          `La cuenta ${updated.correo} ahora está ${updated.estado}.`
        );
      },
      error: (err: HttpErrorResponse) => {
        this.togglingId.set(null);
        this.toast.fromHttpError(err, 'No se pudo actualizar el estado');
      },
    });
  }
}
